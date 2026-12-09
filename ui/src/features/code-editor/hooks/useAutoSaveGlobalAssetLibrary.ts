/**
 * @file
 * Auto-saves the global asset library: global CSS and the class name index.
 *
 * The code editor and Build's Global CSS section both edit the library in the
 * code editor's state, and both save it with this hook, to the library's one
 * auto-save entry. Leaving one for the other must not lose or undo a change:
 *
 * - Each change is written at once to the query cache entry of the library's
 *   auto-save, which useGetGlobalCss() reads. The view opened next starts
 *   from the latest change, even before it is saved.
 * - The hook keeps that cache entry while it is in use. Saving does not
 *   refetch it, so a save that completes cannot replace a later change with
 *   the older one it sent.
 * - Changes are saved a second after the last one. A change still waiting
 *   when the view closes is saved right away, with its CSS compiled again
 *   first: the view's own compilation of it may not have run yet.
 * - Saves are sent one at a time, in the order they were made, from every
 *   view, so the server cannot keep an older one.
 *
 * @see useGetGlobalCss()
 * @see useAutoSave()
 */

import { useEffect, useRef, useState } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectGlobalAssetLibrary,
  selectStatus,
} from '@/features/code-editor/codeEditorSlice';
import useCompileCss from '@/features/code-editor/hooks/useCompileCss';
import { GLOBAL_ASSET_LIBRARY_ID } from '@/features/code-editor/hooks/useGetGlobalCss';
import { getClassNameCandidatesFromComment } from '@/features/code-editor/utils/classNameCandidates';
import {
  assetLibraryApi,
  useGetAutoSaveQuery,
  useUpdateAutoSaveMutation,
} from '@/services/assetLibrary';

import type { AssetLibrary } from '@/types/CodeComponent';

// How long to wait after the last change before saving.
const AUTO_SAVE_DELAY = 1000;

// The saves not finished yet, from every view, and the last of them.
let unfinishedSaves = 0;
let lastSave: Promise<unknown> = Promise.resolve();

/**
 * Runs a save once every earlier save has finished, or at once if none is
 * running.
 */
const queueSave = (save: () => unknown): Promise<unknown> => {
  const run = () =>
    new Promise((resolve) => resolve(save()))
      .catch(() => {
        // Errors are reported by the mutation.
      })
      .finally(() => {
        unfinishedSaves--;
      });
  unfinishedSaves++;
  lastSave = unfinishedSaves === 1 ? run() : lastSave.then(run);
  return lastSave;
};

/**
 * Auto-saves the global asset library in the code editor's state.
 *
 * @param enabled
 *   Whether the library in the state is loaded, so that changes to it are
 *   the user's.
 *
 * @returns
 *   Whether a save is in progress.
 */
const useAutoSaveGlobalAssetLibrary = (enabled: boolean): boolean => {
  const dispatch = useAppDispatch();
  const [updateAutoSave] = useUpdateAutoSaveMutation();
  const { buildTailwindCssFromClassNameCandidates } = useCompileCss();
  const buildTailwindCssRef = useRef(buildTailwindCssFromClassNameCandidates);
  useEffect(() => {
    buildTailwindCssRef.current = buildTailwindCssFromClassNameCandidates;
  }, [buildTailwindCssFromClassNameCandidates]);
  // How many of this view's saves have not finished.
  const [savesInProgress, setSavesInProgress] = useState(0);
  // Keeps the cache entry that changes are written to while it is in use.
  useGetAutoSaveQuery(GLOBAL_ASSET_LIBRARY_ID, { skip: !enabled });

  const library = useAppSelector((state) =>
    selectGlobalAssetLibrary<AssetLibrary>(state),
  );
  const libraryRef = useRef(library);
  useEffect(() => {
    libraryRef.current = library;
  }, [library]);
  // The saved values: global CSS, and the class name index of code
  // components, from which the global CSS is compiled.
  const cssOriginal = library.css?.original ?? '';
  const cssCompiled = library.css?.compiled ?? '';
  const jsOriginal = library.js?.original ?? '';
  const jsCompiled = library.js?.compiled ?? '';
  const { needsAutoSave } = useAppSelector(selectStatus);
  const needsAutoSaveRef = useRef(needsAutoSave);
  useEffect(() => {
    needsAutoSaveRef.current = needsAutoSave;
  }, [needsAutoSave]);
  // The values that are not saved yet, and the timer that will save them.
  const pendingRef = useRef<Pick<AssetLibrary, 'css' | 'js'> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled || !needsAutoSaveRef.current) {
      return;
    }
    const data = {
      css: { original: cssOriginal, compiled: cssCompiled },
      js: { original: jsOriginal, compiled: jsCompiled },
    };
    dispatch(
      assetLibraryApi.util.updateQueryData(
        'getAutoSave',
        GLOBAL_ASSET_LIBRARY_ID,
        (draft) => {
          draft.data = { ...draft.data, ...libraryRef.current, ...data };
        },
      ),
    );
    pendingRef.current = data;
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null;
      pendingRef.current = null;
      setSavesInProgress((count) => count + 1);
      void queueSave(() =>
        updateAutoSave({ id: GLOBAL_ASSET_LIBRARY_ID, data }),
      ).finally(() => setSavesInProgress((count) => count - 1));
    }, AUTO_SAVE_DELAY);
  }, [
    cssOriginal,
    cssCompiled,
    jsOriginal,
    jsCompiled,
    enabled,
    dispatch,
    updateAutoSave,
  ]);

  // Save a waiting change when the view closes. Its compiled CSS may be from
  // before the change, because the view compiles a while after a change:
  // compile it again first, or the draft would keep the old CSS.
  useEffect(
    () => () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      const pending = pendingRef.current;
      if (!pending) {
        return;
      }
      pendingRef.current = null;
      const buildTailwindCss = buildTailwindCssRef.current;
      void queueSave(async () => {
        const { css: compiled } = await buildTailwindCss(
          getClassNameCandidatesFromComment(pending.js.original),
          pending.css.original,
        );
        const data = { ...pending, css: { ...pending.css, compiled } };
        dispatch(
          assetLibraryApi.util.updateQueryData(
            'getAutoSave',
            GLOBAL_ASSET_LIBRARY_ID,
            (draft) => {
              // Unless the view opened next has changed it since.
              if (
                draft.data?.css?.original === data.css.original &&
                draft.data?.js?.original === data.js.original
              ) {
                draft.data.css.compiled = compiled;
              }
            },
          ),
        );
        return updateAutoSave({ id: GLOBAL_ASSET_LIBRARY_ID, data });
      });
    },
    [dispatch, updateAutoSave],
  );

  return savesInProgress > 0;
};

export default useAutoSaveGlobalAssetLibrary;
