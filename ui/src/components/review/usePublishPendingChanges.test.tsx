import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { addOrUpdateAutoSavesHash } from '@/components/review/PublishReview.slice';
import { usePublishPendingChanges } from '@/components/review/usePublishPendingChanges';
import { assetLibraryApi } from '@/services/assetLibrary';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type { AssetLibrary } from '@/types/CodeComponent';
import type { UnpublishedChange } from '@/types/Review';

const CODE_COMPONENT_KEY =
  'canvas/api/v0/config/auto-save/js_component/test_component';
const ASSET_LIBRARY_KEY = 'canvas/api/v0/config/auto-save/asset_library/global';

const makeAssetLibrary = (css: string): AssetLibrary => ({
  id: 'global',
  label: 'Global',
  css: { original: css, compiled: css },
  js: { original: '', compiled: '' },
});

const makeChange = (
  entity_type: string,
  entity_id: string,
): UnpublishedChange =>
  ({
    pointer: `${entity_type}:${entity_id}`,
    entity_type,
    entity_id,
    data_hash: 'data-hash',
    langcode: 'en',
    label: entity_id,
    updated: 0,
    owner: { name: 'editor', avatar: null, uri: '/user/1', id: 1 },
  }) as UnpublishedChange;

describe('usePublishPendingChanges', () => {
  let store: AppStore;
  let requests: string[];

  beforeEach(() => {
    store = makeStore({
      configuration: { baseUrl: 'http://canvas.test/' },
    } as Parameters<typeof makeStore>[0]);
    requests = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        requests.push(url);
        if (url.includes('session/token')) {
          return new Response('token', { status: 200 });
        }
        const body = url.includes('auto-saves/publish')
          ? { message: 'Successfully published.' }
          : url.endsWith('config/asset_library/global')
            ? makeAssetLibrary('.published {}')
            : {
                data: null,
                autoSaves: {
                  [url]: { autoSaveStartingPoint: 'new', hash: null },
                },
              };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
    store.dispatch(
      addOrUpdateAutoSavesHash({
        [CODE_COMPONENT_KEY]: {
          stale: { autoSaveStartingPoint: 'old', hash: 'old' },
        },
        [ASSET_LIBRARY_KEY]: {
          stale: { autoSaveStartingPoint: 'old', hash: 'old' },
        },
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const publish = async (changes: UnpublishedChange[]) => {
    const { result } = renderHook(() => usePublishPendingChanges(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    await act(async () => {
      await result.current[0](changes);
    });
  };

  it('replaces the stale auto-save data of published config entities', async () => {
    await publish([
      makeChange('js_component', 'test_component'),
      makeChange('asset_library', 'global'),
    ]);

    await waitFor(() => {
      const { autoSavesHash } = store.getState().publishReview;
      expect(Object.keys(autoSavesHash[CODE_COMPONENT_KEY])).not.toContain(
        'stale',
      );
      expect(Object.keys(autoSavesHash[ASSET_LIBRARY_KEY])).not.toContain(
        'stale',
      );
    });
  });

  it('refetches the canonical asset library cached before publishing', async () => {
    // The code editor loaded the canonical global asset library before the
    // auto-save that is now published, so the cache holds a stale copy.
    await store.dispatch(
      assetLibraryApi.util.upsertQueryData(
        'getAssetLibrary',
        'global',
        makeAssetLibrary('.stale {}'),
      ),
    );

    await publish([makeChange('asset_library', 'global')]);

    // The code editor falls back to the canonical asset library when the
    // auto-save is empty, so it must not get the stale copy from the cache.
    requests = [];
    const { data } = await store.dispatch(
      assetLibraryApi.endpoints.getAssetLibrary.initiate('global', {
        subscribe: false,
      }),
    );
    expect(
      requests.filter((url) => url.endsWith('config/asset_library/global')),
    ).toHaveLength(1);
    expect(data?.css.original).toBe('.published {}');
  });

  it('does not fetch auto-save data for other published entity types', async () => {
    await publish([makeChange('node', '1')]);

    expect(requests.some((url) => url.includes('auto-saves/publish'))).toBe(
      true,
    );
    expect(requests.some((url) => url.includes('config/auto-save'))).toBe(
      false,
    );
    const { autoSavesHash } = store.getState().publishReview;
    expect(Object.keys(autoSavesHash[CODE_COMPONENT_KEY])).toContain('stale');
  });
});
