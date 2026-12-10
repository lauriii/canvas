/**
 * @file
 * Loads the global asset library: global CSS and the class name index.
 *
 * Its auto-save entry is preferred over the published library. It needs no
 * code component, so Build's Global CSS section and the code editor load it
 * the same way, from the same query cache entries.
 *
 * @see useGetCodeEditorData()
 * @see features/build/sections/globalCss.tsx
 */

import { useCallback, useMemo } from 'react';

import {
  useGetAssetLibraryQuery,
  useGetAutoSaveQuery,
} from '@/services/assetLibrary';

import type { AssetLibrary } from '@/types/CodeComponent';

/**
 * The id of the global asset library.
 */
export const GLOBAL_ASSET_LIBRARY_ID = 'global';

interface GlobalCss {
  // The auto-saved library, or else the published one.
  data: AssetLibrary | undefined;
  isLoading: boolean;
  isSuccess: boolean;
  error: unknown;
  // Loads it again, e.g. after an error.
  refetch: () => void;
}

const useGetGlobalCss = (
  { skip }: { skip?: boolean } = { skip: false },
): GlobalCss => {
  // Get the auto-saved data of the global asset library if it exists.
  const {
    currentData: autoSave,
    error: autoSaveError,
    isFetching: isFetchingAutoSave,
    isSuccess: isAutoSaveSuccess,
    refetch: refetchAutoSave,
  } = useGetAutoSaveQuery(GLOBAL_ASSET_LIBRARY_ID, { skip });
  const autoSaveData =
    autoSave && 'data' in autoSave ? autoSave.data : autoSave;

  // Get the published data, but skip it if auto-saved data exists.
  const {
    currentData: published,
    error: publishedError,
    isFetching: isFetchingPublished,
    isSuccess: isPublishedSuccess,
    refetch: refetchPublished,
  } = useGetAssetLibraryQuery(GLOBAL_ASSET_LIBRARY_ID, {
    skip: skip || isFetchingAutoSave || (isAutoSaveSuccess && !!autoSaveData),
  });

  const data = (autoSaveData || published) as AssetLibrary | undefined;
  const refetch = useCallback(() => {
    [refetchAutoSave, refetchPublished].forEach((refetchQuery) => {
      try {
        void refetchQuery();
      } catch {
        // A skipped query, e.g. the published library while there is an
        // auto-save, has nothing to load again.
      }
    });
  }, [refetchAutoSave, refetchPublished]);
  return useMemo(
    () => ({
      data,
      isLoading: isFetchingAutoSave || isFetchingPublished,
      isSuccess: isAutoSaveSuccess || isPublishedSuccess,
      error: autoSaveError || publishedError,
      refetch,
    }),
    [
      data,
      isFetchingAutoSave,
      isFetchingPublished,
      isAutoSaveSuccess,
      isPublishedSuccess,
      autoSaveError,
      publishedError,
      refetch,
    ],
  );
};

export default useGetGlobalCss;
