import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  initialState as codeEditorInitialState,
  setGlobalAssetLibraryProperty,
} from '@/features/code-editor/codeEditorSlice';
import useGetGlobalCss from '@/features/code-editor/hooks/useGetGlobalCss';
import useGlobalCssEditor from '@/features/code-editor/hooks/useGlobalCssEditor';
import { useUpdateAutoSaveMutation } from '@/services/assetLibrary';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

vi.mock('@/services/assetLibrary', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAutoSaveQuery: vi.fn(),
  useUpdateAutoSaveMutation: vi.fn(),
}));

const updateAutoSave = vi.fn();
const buildTailwindCss = vi.fn(async (candidates: string[]) => ({
  css: `/* compiled for ${candidates.length} */`,
}));

vi.mock(
  '@/features/code-editor/hooks/useGetGlobalCss',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    default: vi.fn(),
  }),
);

vi.mock('@/features/code-editor/hooks/useCompileCss', () => ({
  default: () => ({
    buildTailwindCssFromClassNameCandidates: buildTailwindCss,
  }),
}));

describe('useGlobalCssEditor', () => {
  let store: AppStore;

  beforeEach(() => {
    vi.useFakeTimers();
    updateAutoSave.mockReset();
    (useUpdateAutoSaveMutation as ReturnType<typeof vi.fn>).mockReturnValue([
      updateAutoSave,
      { isLoading: false },
    ]);
    (useGetGlobalCss as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        ...codeEditorInitialState.globalAssetLibrary,
        css: { original: '@import "tailwindcss";', compiled: '/* old */' },
        js: {
          original: '// @classNameCandidates {"card":["p-4"]}\n',
          compiled: '',
        },
      },
      error: undefined,
    });
    store = makeStore({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads global CSS without a code component, compiles it from every component class name, and saves only changes', async () => {
    const { unmount } = renderHook(() => useGlobalCssEditor(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(buildTailwindCss).toHaveBeenLastCalledWith(
      ['p-4'],
      '@import "tailwindcss";',
    );
    expect(store.getState().codeEditor.globalAssetLibrary.css.compiled).toBe(
      '/* compiled for 1 */',
    );
    // Compiling what was loaded is not a change.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(updateAutoSave).not.toHaveBeenCalled();

    act(() => {
      store.dispatch(
        setGlobalAssetLibraryProperty(['css', 'original', 'a { color: red; }']),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(store.getState().codeEditor.globalAssetLibrary.css.compiled).toBe(
      '/* compiled for 1 */',
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(updateAutoSave).toHaveBeenLastCalledWith({
      id: 'global',
      data: expect.objectContaining({
        css: {
          original: 'a { color: red; }',
          compiled: '/* compiled for 1 */',
        },
      }),
    });

    unmount();
    // The code editor's state is reset when the section closes.
    expect(store.getState().codeEditor).toEqual(codeEditorInitialState);
  });

  it('sets nothing from a compilation that finishes after the section closes', async () => {
    const { unmount } = renderHook(() => useGlobalCssEditor(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    let finishCompiling = () => {};
    buildTailwindCss.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCompiling = () => resolve({ css: '/* late */' });
        }),
    );
    act(() => {
      store.dispatch(
        setGlobalAssetLibraryProperty(['css', 'original', 'a { color: red; }']),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(store.getState().codeEditor.status.isCompiling).toBe(true);

    unmount();
    await act(async () => {
      finishCompiling();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(store.getState().codeEditor).toEqual(codeEditorInitialState);
  });
});
