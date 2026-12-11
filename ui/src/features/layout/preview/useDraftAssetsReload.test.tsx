import { Provider } from 'react-redux';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  getDraftAssetsSignature,
  useDraftAssetsReload,
} from '@/features/layout/preview/useDraftAssetsReload';
import { AUTO_SAVES_CHANNEL_NAME } from '@/services/autoSavesBroadcast';
import { pendingChangesApi } from '@/services/pendingChangesApi';

import type { ReactNode } from 'react';
import type {
  PendingChange,
  PendingChanges,
} from '@/services/pendingChangesApi';

const pendingChanges = vi.hoisted(() => ({
  current: undefined as PendingChanges | undefined,
}));

vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({ data: pendingChanges.current }),
}));

const change = (
  entity_type: string,
  entity_id: string,
  data_hash: string,
): PendingChange => ({
  owner: { name: 'Editor', avatar: null, uri: '', id: 1 },
  entity_type,
  entity_id,
  data_hash,
  langcode: 'en',
  label: entity_id,
  updated: 1,
});

const globalCss = (hash: string) => ({
  'asset_library:global': change('asset_library', 'global', hash),
});
const card = (hash: string) => ({
  'js_component:card': change('js_component', 'card', hash),
});
const page = (hash: string) => ({
  'canvas_page:1:en': change('canvas_page', '1', hash),
});

describe('getDraftAssetsSignature', () => {
  it('changes when a code component or asset library draft changes', () => {
    const before = getDraftAssetsSignature({
      ...globalCss('a'),
      ...card('a'),
      ...page('a'),
    });
    expect(
      getDraftAssetsSignature({
        ...globalCss('b'),
        ...card('a'),
        ...page('a'),
      }),
    ).not.toBe(before);
    // Published or discarded.
    expect(
      getDraftAssetsSignature({ ...globalCss('a'), ...page('a') }),
    ).not.toBe(before);
    // The page draft and the order of the changes don't matter.
    expect(
      getDraftAssetsSignature({
        ...page('b'),
        ...card('a'),
        ...globalCss('a'),
      }),
    ).toBe(before);
  });
});

describe('useDraftAssetsReload', () => {
  let store: ReturnType<typeof makeStore>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );

  beforeEach(() => {
    store = makeStore();
    pendingChanges.current = undefined;
  });

  it('reloads the preview when the drafts it loads change', () => {
    const { rerender } = renderHook(() => useDraftAssetsReload(), { wrapper });
    pendingChanges.current = { ...globalCss('a'), ...page('a') };
    rerender();
    // The first pending changes are what the shown preview was rendered with.
    expect(store.getState().preview.reloads).toBe(0);

    pendingChanges.current = { ...globalCss('a'), ...page('b') };
    rerender();
    expect(store.getState().preview.reloads).toBe(0);

    pendingChanges.current = { ...globalCss('b'), ...page('b') };
    rerender();
    expect(store.getState().preview.reloads).toBe(1);

    // Discarded or published.
    pendingChanges.current = page('b');
    rerender();
    expect(store.getState().preview.reloads).toBe(2);
  });

  it('fetches the pending changes when another tab changes auto-saves', async () => {
    const dispatch = vi.spyOn(store, 'dispatch');
    const { unmount } = renderHook(() => useDraftAssetsReload(), { wrapper });
    const otherTab = new BroadcastChannel(AUTO_SAVES_CHANNEL_NAME);

    otherTab.postMessage('changed');
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        pendingChangesApi.util.invalidateTags([
          { type: 'PendingChanges', id: 'LIST' },
        ]),
      ),
    );
    otherTab.close();
    unmount();
  });
});
