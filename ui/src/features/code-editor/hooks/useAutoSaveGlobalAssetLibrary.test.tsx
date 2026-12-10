import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  initialState as codeEditorInitialState,
  initializeGlobalAssetLibrary,
  setGlobalAssetLibraryProperty,
  setStatus,
} from '@/features/code-editor/codeEditorSlice';
import useAutoSaveGlobalAssetLibrary from '@/features/code-editor/hooks/useAutoSaveGlobalAssetLibrary';
import useGetGlobalCss from '@/features/code-editor/hooks/useGetGlobalCss';
import {
  assetLibraryApi,
  useUpdateAutoSaveMutation,
} from '@/services/assetLibrary';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type { AssetLibrary } from '@/types/CodeComponent';

vi.mock('@/services/assetLibrary', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAutoSaveQuery: vi.fn(),
  useUpdateAutoSaveMutation: vi.fn(),
}));

vi.mock(
  '@/features/code-editor/hooks/useGetGlobalCss',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    default: vi.fn(),
  }),
);

// Sets the library useGetGlobalCss() loads.
const mockLoaded = (data?: AssetLibrary) =>
  (useGetGlobalCss as ReturnType<typeof vi.fn>).mockReturnValue({
    data,
    isLoading: false,
  });

const updateAutoSave = vi.fn();
const buildTailwindCss = vi.fn(async (candidates: string[], css: string) => ({
  css: `/* ${css} compiled for ${candidates.length} */`,
}));

vi.mock('@/features/code-editor/hooks/useCompileCss', () => ({
  default: () => ({
    buildTailwindCssFromClassNameCandidates: buildTailwindCss,
  }),
}));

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
    mockLoaded(undefined);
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

  it('saves a waiting change right away when the view closes, with its CSS compiled again', async () => {
    const { unmount } = render();
    editCss('a { color: red; }');
    // Compiled before the change.
    act(() => {
      store.dispatch(
        setGlobalAssetLibraryProperty(['css', 'compiled', '/* old */']),
      );
    });
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(updateAutoSave).toHaveBeenCalledExactlyOnceWith({
      id: 'global',
      data: expect.objectContaining({
        css: {
          original: 'a { color: red; }',
          compiled: '/* a { color: red; } compiled for 0 */',
        },
      }),
    });
    // The view opened next starts from it.
    expect(cachedAutoSave(store)?.css.compiled).toBe(
      '/* a { color: red; } compiled for 0 */',
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(updateAutoSave).toHaveBeenCalledOnce();
  });

  it('sends a save only once the one before it has finished', async () => {
    let finishFirstSave = () => {};
    updateAutoSave.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirstSave = resolve;
        }),
    );
    const { result, unmount } = render();
    expect(result.current).toBe(false);
    editCss('a { color: red; }');
    // A change waiting for its save counts as saving.
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(1000));
    expect(updateAutoSave).toHaveBeenCalledOnce();
    expect(result.current).toBe(true);
    editCss('a { color: blue; }');
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(updateAutoSave).toHaveBeenCalledOnce();

    await act(async () => {
      finishFirstSave();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(updateAutoSave).toHaveBeenCalledTimes(2);
    expect(updateAutoSave.mock.calls[1][0].data.css.original).toBe(
      'a { color: blue; }',
    );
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

  it('follows the loaded library when it changes elsewhere, as when its draft is discarded, unless a change is waiting', () => {
    const library = (css: string): AssetLibrary => ({
      ...codeEditorInitialState.globalAssetLibrary,
      id: 'global',
      css: { original: css, compiled: `/* ${css} */` },
    });
    mockLoaded(library('draft'));
    store.dispatch(initializeGlobalAssetLibrary(library('draft')));
    // As after the view's own changes, which are saved.
    store.dispatch(setStatus({ needsAutoSave: true }));
    const { rerender } = render();

    // The draft is discarded, so the published library is loaded.
    mockLoaded(library('published'));
    rerender();
    expect(store.getState().codeEditor.globalAssetLibrary.css).toEqual({
      original: 'published',
      compiled: '/* published */',
    });
    // Compiling it again is not a change either.
    act(() => {
      store.dispatch(
        setGlobalAssetLibraryProperty(['css', 'compiled', '/* recompiled */']),
      );
    });
    act(() => vi.advanceTimersByTime(2000));
    expect(updateAutoSave).not.toHaveBeenCalled();

    // A change not saved yet is kept.
    editCss('mine');
    mockLoaded(library('other'));
    rerender();
    expect(store.getState().codeEditor.globalAssetLibrary.css.original).toBe(
      'mine',
    );
  });
});
