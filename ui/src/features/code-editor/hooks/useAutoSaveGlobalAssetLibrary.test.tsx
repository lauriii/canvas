import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  initialState as codeEditorInitialState,
  setGlobalAssetLibraryProperty,
  setStatus,
} from '@/features/code-editor/codeEditorSlice';
import useAutoSaveGlobalAssetLibrary from '@/features/code-editor/hooks/useAutoSaveGlobalAssetLibrary';
import {
  assetLibraryApi,
  useUpdateAutoSaveMutation,
} from '@/services/assetLibrary';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

vi.mock('@/services/assetLibrary', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAutoSaveQuery: vi.fn(),
  useUpdateAutoSaveMutation: vi.fn(),
}));

const updateAutoSave = vi.fn();

const cachedAutoSave = (store: AppStore) =>
  assetLibraryApi.endpoints.getAutoSave.select('global')(store.getState()).data
    ?.data;

describe('useAutoSaveGlobalAssetLibrary', () => {
  let store: AppStore;
  const render = (enabled = true) =>
    renderHook(() => useAutoSaveGlobalAssetLibrary(enabled), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
  const editCss = (css: string) =>
    act(() => {
      store.dispatch(setGlobalAssetLibraryProperty(['css', 'original', css]));
    });

  beforeEach(() => {
    vi.useFakeTimers();
    updateAutoSave.mockReset();
    (useUpdateAutoSaveMutation as ReturnType<typeof vi.fn>).mockReturnValue([
      updateAutoSave,
      { isLoading: false },
    ]);
    store = makeStore({});
    // The library's auto-save, as the loader left it: no draft yet.
    store.dispatch(
      assetLibraryApi.util.upsertQueryData('getAutoSave', 'global', {
        data: null as never,
        autoSaves: undefined as never,
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes each change to the auto-save cache at once, and saves it a second after the last one', () => {
    render();
    editCss('a { color: red; }');
    expect(cachedAutoSave(store)).toMatchObject({
      id: 'global',
      css: { original: 'a { color: red; }' },
    });
    act(() => vi.advanceTimersByTime(500));
    editCss('a { color: blue; }');
    expect(cachedAutoSave(store)?.css.original).toBe('a { color: blue; }');
    act(() => vi.advanceTimersByTime(999));
    expect(updateAutoSave).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(updateAutoSave).toHaveBeenCalledExactlyOnceWith({
      id: 'global',
      data: {
        css: { original: 'a { color: blue; }', compiled: '' },
        js: codeEditorInitialState.globalAssetLibrary.js,
      },
    });
  });

  it('saves a waiting change right away when the view closes', () => {
    const { unmount } = render();
    editCss('a { color: red; }');
    unmount();
    expect(updateAutoSave).toHaveBeenCalledOnce();
    expect(updateAutoSave.mock.calls[0][0].data.css.original).toBe(
      'a { color: red; }',
    );
    act(() => vi.advanceTimersByTime(2000));
    expect(updateAutoSave).toHaveBeenCalledOnce();
  });

  it('saves nothing that is not a change, or while disabled', () => {
    const { unmount } = render(false);
    editCss('a { color: red; }');
    act(() => vi.advanceTimersByTime(2000));
    unmount();
    // Loading the library is not a change.
    act(() => {
      store.dispatch(setStatus({ needsAutoSave: false }));
    });
    render();
    act(() => vi.advanceTimersByTime(2000));
    expect(updateAutoSave).not.toHaveBeenCalled();
    expect(cachedAutoSave(store)).toBeNull();
  });
});
