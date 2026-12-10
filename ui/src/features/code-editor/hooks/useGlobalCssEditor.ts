/**
 * @file
 * Edits global CSS without a code component, for Build's Global CSS section.
 *
 * Responsibilities:
 * - Load the global asset library, and initialize the code editor's state
 *   with it.
 * - Compile the global CSS with Tailwind CSS, from the class name index of
 *   all code components, as the code editor does.
 * - Auto-save it, as the code editor does.
 * - Reset the code editor's state when the section closes.
 *
 * @see useCodeEditor()
 * @see docs/react-codebase/code-editor.md
 */

import { useEffect, useRef, useState } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  initializeGlobalAssetLibrary,
  resetCodeEditor,
  selectGlobalAssetLibraryProperty,
  selectStatus,
  setGlobalAssetLibraryProperty,
  setStatus,
} from '@/features/code-editor/codeEditorSlice';
import useAutoSaveGlobalAssetLibrary from '@/features/code-editor/hooks/useAutoSaveGlobalAssetLibrary';
import useCompileCss from '@/features/code-editor/hooks/useCompileCss';
import useGetGlobalCss from '@/features/code-editor/hooks/useGetGlobalCss';
import { getClassNameCandidatesFromComment } from '@/features/code-editor/utils/classNameCandidates';

// How long to wait after the last change before compiling.
const COMPILE_DELAY = 1000;

/**
 * Compiles the global CSS in the code editor's state while `enabled`.
 *
 * The first compilation, of the loaded CSS, is not a change to save.
 */
const useCompileGlobalCss = (enabled: boolean) => {
  const dispatch = useAppDispatch();
  const { buildTailwindCssFromClassNameCandidates } = useCompileCss();
  const css = useAppSelector(
    selectGlobalAssetLibraryProperty(['css', 'original']),
  );
  const classNameIndex = useAppSelector(
    selectGlobalAssetLibraryProperty(['js', 'original']),
  );
  const { needsAutoSave } = useAppSelector(selectStatus);
  const needsAutoSaveRef = useRef(needsAutoSave);
  useEffect(() => {
    needsAutoSaveRef.current = needsAutoSave;
  }, [needsAutoSave]);
  const hasCompiledOnceRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    // A compilation still running when the CSS changes or the section closes
    // must not set its result: the code editor may already use the state.
    let isCancelled = false;
    const timeout = setTimeout(
      async () => {
        dispatch(setStatus({ isCompiling: true }));
        const { css: compiled, error } =
          await buildTailwindCssFromClassNameCandidates(
            getClassNameCandidatesFromComment(classNameIndex),
            css,
          );
        if (isCancelled) {
          return;
        }
        dispatch(
          setGlobalAssetLibraryProperty([
            'css',
            'compiled',
            compiled,
            {
              needsAutoSave:
                hasCompiledOnceRef.current || needsAutoSaveRef.current,
            },
          ]),
        );
        dispatch(setStatus({ compilationError: !!error, isCompiling: false }));
        hasCompiledOnceRef.current = true;
      },
      hasCompiledOnceRef.current ? COMPILE_DELAY : 0,
    );
    return () => {
      clearTimeout(timeout);
      isCancelled = true;
    };
  }, [
    enabled,
    css,
    classNameIndex,
    dispatch,
    buildTailwindCssFromClassNameCandidates,
  ]);
};

/**
 * Loads, compiles and auto-saves global CSS in the code editor's state.
 *
 * The CSS is edited with GlobalCssEditor, as in the code editor.
 *
 * @returns
 *   Whether the CSS is still loading, an error loading it, if any, and a
 *   function that loads it again.
 */
const useGlobalCssEditor = (): {
  isLoading: boolean;
  error: unknown;
  refetch: () => void;
} => {
  const dispatch = useAppDispatch();
  const { data, error, refetch } = useGetGlobalCss();
  const [isLoaded, setIsLoaded] = useState(false);

  // Initialize once: later changes to the loaded data are this section's own.
  useEffect(() => {
    if (!isLoaded && data) {
      dispatch(initializeGlobalAssetLibrary(data));
      setIsLoaded(true);
    }
  }, [isLoaded, data, dispatch]);

  useCompileGlobalCss(isLoaded);
  // Whether a change is waiting to be saved, or being saved, is in the
  // status, as the code editor has it: leaving waits for it.
  // @see useAutoSave()
  // @see selectIsProcessing()
  const isSaving = useAutoSaveGlobalAssetLibrary(isLoaded);
  useEffect(() => {
    dispatch(setStatus({ isSaving }));
  }, [isSaving, dispatch]);

  // Reset the code editor's state when the section closes.
  useEffect(
    () => () => {
      dispatch(resetCodeEditor());
    },
    [dispatch],
  );

  return { isLoading: !isLoaded, error, refetch };
};

export default useGlobalCssEditor;
