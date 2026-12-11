import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

import { makeStore } from '@/app/store';
import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import {
  initialState as codeEditorInitialState,
  initializeCodeEditor,
} from '@/features/code-editor/codeEditorSlice';
import { assetLibraryApi } from '@/services/assetLibrary';

import type { AppStore } from '@/app/store';
import type { AssetLibrary } from '@/types/CodeComponent';
import type { UnpublishedChange } from '@/types/Review';

const mocks = vi.hoisted(() => ({
  publishReviewProps: undefined as any,
  params: {} as Record<string, string>,
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('react-router', () => ({
  useParams: () => mocks.params,
  useLocation: () => ({ pathname: '/code-editor', search: '', hash: '' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@/components/review/PublishReview', () => ({
  default: (props: any) => {
    mocks.publishReviewProps = props;
    return null;
  },
}));

const makeAssetLibrary = (css: string): AssetLibrary => ({
  id: 'global',
  label: 'Global',
  css: { original: css, compiled: css },
  js: { original: '', compiled: '' },
});

const globalAssetLibraryChange = {
  pointer: 'asset_library:global',
  entity_type: 'asset_library',
  entity_id: 'global',
  data_hash: 'data-hash',
  langcode: 'en',
  label: 'Global',
  updated: 0,
  owner: { name: 'editor', avatar: null, uri: '/user/1', id: 1 },
} as UnpublishedChange;

describe('UnpublishedChanges discarding the global asset library', () => {
  let store: AppStore;

  beforeEach(async () => {
    mocks.publishReviewProps = undefined;
    store = makeStore({
      configuration: { baseUrl: 'http://canvas.test/' },
    } as Parameters<typeof makeStore>[0]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes('session/token')) {
          return new Response('token', { status: 200 });
        }
        return new Response('{}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    // The code editor loaded the global asset library before the draft was
    // discarded, so both caches and the editor state hold the draft.
    const draft = makeAssetLibrary('.draft {}');
    await store.dispatch(
      assetLibraryApi.util.upsertQueryData('getAutoSave', 'global', {
        data: draft,
        autoSaves: {},
      }),
    );
    await store.dispatch(
      assetLibraryApi.util.upsertQueryData(
        'getAssetLibrary',
        'global',
        makeAssetLibrary('.published {}'),
      ),
    );
    store.dispatch(
      initializeCodeEditor({
        codeComponent: {
          ...codeEditorInitialState.codeComponent,
          machineName: 'hero',
          name: 'Hero',
        },
        globalAssetLibrary: draft,
        brandKit: codeEditorInitialState.brandKit,
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const discard = async () => {
    render(
      <Provider store={store}>
        <UnpublishedChanges />
      </Provider>,
    );
    await act(async () => {
      await mocks.publishReviewProps.onDiscardClick(globalAssetLibraryChange);
    });
  };

  const isCached = (endpoint: 'getAssetLibrary' | 'getAutoSave') =>
    assetLibraryApi.endpoints[endpoint].select('global')(store.getState())
      .status !== 'uninitialized';

  it('clears the cached asset library and re-initializes the open code editor', async () => {
    mocks.params = { codeComponentId: 'hero' };

    await discard();

    expect(isCached('getAutoSave')).toBe(false);
    expect(isCached('getAssetLibrary')).toBe(false);
    const { codeEditor } = store.getState();
    expect(codeEditor.codeComponent.machineName).toBe('');
    expect(codeEditor.globalAssetLibrary.css.original).toBe('');
  });

  it('keeps the code editor state when the code editor is not open', async () => {
    mocks.params = { entityType: 'canvas_page', entityId: '1' };

    await discard();

    expect(isCached('getAutoSave')).toBe(false);
    expect(isCached('getAssetLibrary')).toBe(false);
    const { codeEditor } = store.getState();
    expect(codeEditor.codeComponent.machineName).toBe('hero');
    expect(codeEditor.globalAssetLibrary.css.original).toBe('.draft {}');
  });
});
