import { useNavigate } from 'react-router';
import { compileCss, compilePartialCss } from 'tailwindcss-in-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  addProp,
  addSlot,
  initialState as codeEditorInitialState,
  removeProp,
  removeSlot,
  setBrandKitFonts,
  setCodeComponentProperty,
  updateProp,
  updateSlot,
} from '@/features/code-editor/codeEditorSlice';
import useCodeEditor from '@/features/code-editor/hooks/useCodeEditor';
import {
  useGetAssetLibraryQuery,
  useGetAutoSaveQuery as useGetAutoSaveQueryAssetLibrary,
  useUpdateAutoSaveMutation as useUpdateAutoSaveMutationAssetLibrary,
} from '@/services/assetLibrary';
import {
  useGetAutoSaveQuery as useGetAutoSaveQueryBrandKit,
  useGetBrandKitQuery,
  useUpdateAutoSaveMutation as useUpdateAutoSaveMutationBrandKit,
} from '@/services/brandKit';
import {
  useGetAutoSaveQuery as useGetAutoSaveQueryCodeComponent,
  useGetCodeComponentQuery,
  useGetCodeComponentsQuery,
  useUpdateAutoSaveMutation as useUpdateAutoSaveMutationCodeComponent,
} from '@/services/componentAndLayout';

import type { AppStore } from '@/app/store';

const FONT_ASSET_BASE_URI = 'public://canvas/assets/';
const FONT_ASSET_BASE_URL = '/sites/default/files/canvas/assets/';

vi.mock('@/services/componentAndLayout', async () => {
  const originalModule = await vi.importActual('@/services/componentAndLayout');
  return {
    ...originalModule,
    useGetCodeComponentsQuery: vi.fn(),
    useGetCodeComponentQuery: vi.fn(),
    useGetAutoSaveQuery: vi.fn(),
    useUpdateAutoSaveMutation: vi.fn(),
  };
});

vi.mock('@/services/assetLibrary', async () => {
  const originalModule = await vi.importActual('@/services/assetLibrary');
  return {
    ...originalModule,
    useGetAssetLibraryQuery: vi.fn(),
    useGetAutoSaveQuery: vi.fn(),
    useUpdateAutoSaveMutation: vi.fn(),
  };
});

vi.mock('@/services/brandKit', async () => {
  const originalModule = await vi.importActual('@/services/brandKit');
  return {
    ...originalModule,
    useGetBrandKitQuery: vi.fn(),
    useGetAutoSaveQuery: vi.fn(),
    useUpdateAutoSaveMutation: vi.fn(),
  };
});

vi.mock('@/utils/drupal-globals', async () => {
  const originalModule = await vi.importActual('@/utils/drupal-globals');
  return {
    ...originalModule,
    getCanvasPermissions: vi.fn().mockReturnValue({ brandKit: true }),
    getCanvasSettings: vi.fn().mockReturnValue({ devMode: true }),
  };
});

vi.mock('@/features/code-editor/hooks/useCompileJavaScript', () => ({
  default: () => ({
    isJavaScriptCompilerReady: true,
    compileJavaScript: vi.fn().mockReturnValue({ code: '// compiled JS' }),
  }),
}));

vi.mock('@/features/code-editor/hooks/useCompileCss', () => {
  return {
    default: () => ({
      extractClassNameCandidates: vi
        .fn()
        .mockReturnValue(['font-bold', 'text-2xl']),
      transformCss: vi.fn().mockReturnValue('/* compiled CSS */'),
      buildTailwindCssFromClassNameCandidates: vi
        .fn()
        .mockImplementation(async () => {
          await compileCss(['test'], '@theme {}');
          return { css: '/* compiled TW CSS */' };
        }),
      buildComponentCss: vi.fn().mockImplementation(async () => {
        await compilePartialCss('.test { @apply mb-1; }', '@theme {}');
        return { css: '/* compiled CSS */' };
      }),
    }),
  };
});

describe('useCodeEditor hook', () => {
  let store: AppStore;

  beforeEach(() => {
    vi.useFakeTimers();
    store = makeStore({});

    (useGetCodeComponentsQuery as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: [],
      error: null,
      isFetching: false,
      isSuccess: true,
    });

    (useGetCodeComponentQuery as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: {
        ...codeEditorInitialState.codeComponent,
        machineName: 'test_component',
        name: 'Test Component',
        sourceCodeCss: '/* source CSS */',
        sourceCodeJs: '// source JS',
        compiledCss: '/* compiled CSS */',
        compiledJs: '// compiled JS',
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (
      useGetAutoSaveQueryCodeComponent as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      currentData: null,
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (
      useUpdateAutoSaveMutationCodeComponent as ReturnType<typeof vi.fn>
    ).mockReturnValue([
      vi.fn(),
      { isLoading: false, isError: false, isSuccess: true },
    ]);
    (
      useGetAssetLibraryQuery as unknown as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      currentData: {
        ...codeEditorInitialState.globalAssetLibrary,
        css: {
          ...codeEditorInitialState.globalAssetLibrary.css,
          original: '/* source CSS global */',
          compiled: '/* compiled CSS global */',
        },
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (
      useGetAutoSaveQueryAssetLibrary as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      currentData: null,
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (
      useUpdateAutoSaveMutationAssetLibrary as ReturnType<typeof vi.fn>
    ).mockReturnValue([
      vi.fn(),
      { isLoading: false, isError: false, isSuccess: true },
    ]);
    (
      useGetBrandKitQuery as unknown as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      currentData: codeEditorInitialState.brandKit,
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (useGetAutoSaveQueryBrandKit as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: null,
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    (
      useUpdateAutoSaveMutationBrandKit as ReturnType<typeof vi.fn>
    ).mockReturnValue([
      vi.fn(),
      { isLoading: false, isError: false, isSuccess: true },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('initializes code editor data', async () => {
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    expect(store.getState().codeEditor).toMatchObject({
      codeComponent: {
        sourceCodeCss: '/* source CSS */',
        sourceCodeJs: '// source JS',
        compiledCss: '', // Needs to be re-compiled.
        compiledJs: '', // Needs to be re-compiled.
      },
      globalAssetLibrary: {
        css: {
          original: '/* source CSS global */',
          compiled: '', // Needs to be re-compiled.
        },
      },
      status: {
        needsAutoSave: false,
      },
    });
  });

  it('initializes global CSS from its auto-save, without loading the published library', async () => {
    (
      useGetAutoSaveQueryAssetLibrary as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      currentData: {
        data: {
          ...codeEditorInitialState.globalAssetLibrary,
          css: { original: '/* draft CSS global */', compiled: '' },
        },
        autoSaves: {},
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    expect(store.getState().codeEditor.globalAssetLibrary.css.original).toBe(
      '/* draft CSS global */',
    );
    expect(useGetAssetLibraryQuery).toHaveBeenLastCalledWith('global', {
      skip: true,
    });
  });

  it('compiles once on mount', async () => {
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(compileCss).toHaveBeenCalledTimes(1);
    expect(store.getState().codeEditor).toMatchObject({
      codeComponent: {
        compiledCss: '/* compiled CSS */',
        compiledJs: '// compiled JS',
      },
      globalAssetLibrary: {
        css: { compiled: '/* compiled TW CSS */' },
        js: {
          original:
            '// @classNameCandidates {"test_component":["font-bold","text-2xl"]}\n',
        },
      },
    });
  });

  it('initializes and compiles once for new code editor routes', async () => {
    let navigate: ReturnType<typeof useNavigate>;

    await act(async () => {
      renderHook(
        () => {
          navigate = useNavigate();
          return useCodeEditor();
        },
        {
          wrapper: ({ children }) => (
            <AppWrapper
              store={store}
              location="/code-editor/component/test_component"
              path="/code-editor/component/:codeComponentId"
            >
              {children}
            </AppWrapper>
          ),
        },
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    // We started on /code-editor/component/test_component.
    expect(store.getState().codeEditor.codeComponent.machineName).toBe(
      'test_component',
    );
    expect(compileCss).toHaveBeenCalledTimes(1);

    (compileCss as ReturnType<typeof vi.fn>).mockClear();
    // Before navigating away, adjust our mock query to return a different code
    // component.
    (useGetCodeComponentQuery as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: {
        ...codeEditorInitialState.codeComponent,
        machineName: 'test_component_2',
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });

    // Navigate away to /code-editor/component/test_component_2.
    await act(async () => {
      navigate('/code-editor/component/test_component_2');
    });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(store.getState().codeEditor.codeComponent.machineName).toBe(
      'test_component_2',
    );
    expect(compileCss).toHaveBeenCalledTimes(1);
  });

  it('debounces compilation', async () => {
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    await act(async () => {
      vi.runAllTimers();
    });
    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', '// source JS v2']),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', '// source JS v3']),
      );
    });
    expect(compileCss).toHaveBeenCalledTimes(2);
    expect(store.getState().codeEditor.codeComponent.sourceCodeJs).toBe(
      '// source JS v3',
    );
  });

  it('first compilation bypasses auto-save', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    // No compiled JS to start with.
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe('');
    // Run timer to trigger compilation.
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    // We now have compiled JS.
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe(
      '// compiled JS',
    );
    // No need to auto-save on first compilation.
    expect(
      store.getState().codeEditor.status.needsAutoSaveOnFirstCompilation,
    ).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(updateAutoSaveMutation).not.toHaveBeenCalled();
    // Change the source JS to trigger a new compilation.
    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', '// source JS v2']),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
  });

  it('first compilation auto-saves if compiled JS was previously empty', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    (useGetCodeComponentQuery as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: {
        ...codeEditorInitialState.codeComponent,
        machineName: 'test_component',
        sourceCodeJs: '// source JS',
        compiledJs: '',
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });

    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    await act(async () => {
      vi.runAllTimers();
    });
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe(
      '// compiled JS',
    );
    expect(
      store.getState().codeEditor.status.needsAutoSaveOnFirstCompilation,
    ).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
    // Change the source JS to trigger a new compilation.
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();
    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', '// source JS v2']),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
  });
  it('first compilation auto-saves if compiled JS was previously an error fallback', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    (useGetCodeComponentQuery as ReturnType<typeof vi.fn>).mockReturnValue({
      currentData: {
        ...codeEditorInitialState.codeComponent,
        machineName: 'test_component',
        sourceCodeJs: '// source JS',
        compiledJs: '// @error', // @see useCompileJavaScript.ts
      },
      error: null,
      isFetching: false,
      isSuccess: true,
    });

    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    await act(async () => {
      vi.runAllTimers();
    });
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe(
      '// compiled JS',
    );
    expect(
      store.getState().codeEditor.status.needsAutoSaveOnFirstCompilation,
    ).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
    // Change the source JS to trigger a new compilation.
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();
    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', '// source JS v2']),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
  });

  it('auto-saves the translatable strings of the saved source code', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });
    await act(async () => {
      vi.runAllTimers();
    });
    const hook = "import { useTranslation } from 'drupal-canvas/react';\n";
    // Only the component's own strings: not those of the helpers and other
    // components it imports.
    const valid = `${hook}import Badge from '@/components/badge';\nimport { useLabel } from '@/lib/labels';\nconst { t } = useTranslation();\nt('Hello');`;
    const invalid = `${hook}const { t } = useTranslation();\nt('');`;
    const lastData = () =>
      (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mock.lastCall?.[0]
        .data;

    await act(async () => {
      store.dispatch(setCodeComponentProperty(['sourceCodeJs', valid]));
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(lastData()).toMatchObject({
      sourceCodeJs: valid,
      translatableStrings: [{ source: 'Hello' }],
    });

    // Strings that cannot be determined are not sent, so Drupal does not keep
    // the strings of the previous source code.
    await act(async () => {
      store.dispatch(setCodeComponentProperty(['sourceCodeJs', invalid]));
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(lastData()).toMatchObject({ sourceCodeJs: invalid });
    expect(lastData()).not.toHaveProperty('translatableStrings');
  });

  it('auto-saves on props change', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });

    // No compiled JS to start with
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe('');
    expect(updateAutoSaveMutation).not.toHaveBeenCalled();

    // Create initial props
    await act(async () => {
      store.dispatch(addProp());
    });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Get the ID of the newly created prop.
    const propId = store.getState().codeEditor.codeComponent.props[0].id;

    // Check that auto-save was not called after adding a prop.
    expect(updateAutoSaveMutation).not.toHaveBeenCalled();
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();

    // Update prop you just added.
    await act(async () => {
      store.dispatch(
        updateProp({
          id: propId,
          updates: { name: 'updatedPropName' },
        }),
      );
    });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Verify auto-save was called after prop update.
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();

    // Remove prop.
    await act(async () => {
      store.dispatch(removeProp({ propId: '1' }));
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Verify auto-save was called after prop is removed.
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
  });

  it('auto-saves on slots change', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationCodeComponent();
    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });

    // No compiled JS to start with
    expect(store.getState().codeEditor.codeComponent.compiledJs).toBe('');
    expect(updateAutoSaveMutation).not.toHaveBeenCalled();

    // Add a slot.
    await act(async () => {
      store.dispatch(addSlot());
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Get the ID of the newly created slot.
    const slotId = store.getState().codeEditor.codeComponent.slots[0].id;

    // Verify auto-save wasn't called after adding a slot.
    expect(updateAutoSaveMutation).not.toHaveBeenCalledOnce();
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();

    // Update the slot.
    await act(async () => {
      store.dispatch(
        updateSlot({
          id: slotId,
          updates: { name: '<h1>hello</h1>' },
        }),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();

    // Remove slot.
    await act(async () => {
      store.dispatch(removeSlot({ slotId }));
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Verify auto-save was called after slot is removed.
    expect(updateAutoSaveMutation).toHaveBeenCalledOnce();
  });

  it('does not include brand kit fonts in asset-library auto-save payloads', async () => {
    const [updateAutoSaveMutation] = useUpdateAutoSaveMutationAssetLibrary();

    await act(async () => {
      renderHook(() => useCodeEditor(), {
        wrapper: ({ children }) => (
          <AppWrapper
            store={store}
            location="/code-editor/component/test_component"
            path="/code-editor/component/:codeComponentId"
          >
            {children}
          </AppWrapper>
        ),
      });
    });

    (updateAutoSaveMutation as ReturnType<typeof vi.fn>).mockClear();

    await act(async () => {
      store.dispatch(
        setBrandKitFonts([
          [
            {
              id: 'font-1',
              family: 'Mona Sans',
              uri: `${FONT_ASSET_BASE_URI}mona-sans.woff2`,
              url: `${FONT_ASSET_BASE_URL}mona-sans.woff2`,
              format: 'woff2',
              variantType: 'static',
              weight: '400',
              style: 'normal',
              axes: null,
            },
          ],
        ]),
      );
    });

    await act(async () => {
      vi.advanceTimersByTime(2500);
    });

    expect(updateAutoSaveMutation).not.toHaveBeenCalled();
  });
});
