import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  initialState as codeEditorInitialState,
  initializeCodeEditor,
  resetCodeEditor,
  setGlobalAssetLibraryProperty,
} from '@/features/code-editor/codeEditorSlice';
import useAutoSave from '@/features/code-editor/hooks/useAutoSave';

import type { ReactNode } from 'react';
import type { AppStore } from '@/app/store';

describe('useAutoSave global asset library', () => {
  let store: AppStore;
  let fetchMock: ReturnType<typeof vi.fn>;

  const globalAutoSaveRequests = () =>
    fetchMock.mock.calls.filter(([input]) =>
      (input instanceof Request ? input.url : String(input)).includes(
        'auto-save/asset_library/global',
      ),
    );

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    store = makeStore({
      configuration: { baseUrl: 'http://canvas.test/' },
    } as Parameters<typeof makeStore>[0]);
    store.dispatch(
      initializeCodeEditor({
        codeComponent: {
          ...codeEditorInitialState.codeComponent,
          machineName: 'hero',
          name: 'Hero',
        },
        globalAssetLibrary: codeEditorInitialState.globalAssetLibrary,
        brandKit: codeEditorInitialState.brandKit,
      }),
    );
    renderHook(() => useAutoSave('hero'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    act(() => {
      store.dispatch(
        setGlobalAssetLibraryProperty(['css', 'original', '.edit {}']),
      );
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('auto-saves a global asset library change', async () => {
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(globalAutoSaveRequests()).toHaveLength(1);
  });

  it('cancels a scheduled global asset library auto-save when the code editor is reset', async () => {
    act(() => {
      store.dispatch(resetCodeEditor());
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(globalAutoSaveRequests()).toHaveLength(0);
  });
});
