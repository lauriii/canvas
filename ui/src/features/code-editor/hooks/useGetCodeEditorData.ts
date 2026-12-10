/**
 * @file
 * Loads the code component, global asset library and brand kit data.
 *
 * If there is an auto-save entry for any of them, it will be preferred over the
 * canonical entity source. The global asset library is loaded with
 * useGetGlobalCss(), which needs no code component.
 */

import { useEffect, useState } from 'react';
import { useErrorBoundary } from 'react-error-boundary';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  selectForceRefresh,
  setForceRefresh,
} from '@/features/code-editor/codeEditorSlice';
import useGetGlobalCss from '@/features/code-editor/hooks/useGetGlobalCss';
import {
  useGetAutoSaveQuery as useGetAutoSaveQueryBrandKit,
  useGetBrandKitQuery,
} from '@/services/brandKit';
import {
  useGetAutoSaveQuery as useGetAutoSaveQueryCodeComponent,
  useGetCodeComponentQuery,
} from '@/services/componentAndLayout';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type {
  AssetLibrary,
  BrandKit,
  CodeComponentSerialized,
} from '@/types/CodeComponent';

type CodeEditorData = {
  dataCodeComponent: CodeComponentSerialized | undefined;
  dataGlobalAssetLibrary: AssetLibrary | undefined;
  dataBrandKit: BrandKit | undefined;
  isLoading: boolean;
  isSuccess: boolean;
};

const useGetCodeEditorData = (
  currentComponentId: string,
  { skip }: { skip?: boolean } = { skip: false },
): CodeEditorData => {
  const { showBoundary } = useErrorBoundary();
  const forceRefresh = useAppSelector(selectForceRefresh);
  const dispatch = useAppDispatch();
  // Returned values are tracked in local states.
  const [dataCodeComponent, setDataCodeComponent] = useState<
    CodeEditorData['dataCodeComponent'] | undefined
  >(undefined);
  const [dataBrandKit, setDataBrandKit] = useState<
    CodeEditorData['dataBrandKit'] | undefined
  >(undefined);
  const [isLoading, setIsLoading] =
    useState<CodeEditorData['isLoading']>(false);
  const [isSuccess, setIsSuccess] =
    useState<CodeEditorData['isSuccess']>(false);

  // Get the auto-saved data of the code component if it exists.
  const {
    currentData: dataGetAutoSaveCodeComponent,
    error: errorGetAutoSaveCodeComponent,
    isFetching: isLoadingGetAutoSaveCodeComponent,
    isSuccess: isSuccessGetAutoSaveCodeComponent,
  } = useGetAutoSaveQueryCodeComponent(currentComponentId, {
    skip: skip && !forceRefresh,
  });

  // Get the code component data, but skip if auto-saved data exists.
  // When forceRefresh is true (e.g. after discarding), do not skip so we refetch
  // the canonical component and the editor can re-initialize.
  const {
    currentData: dataGetCodeComponent,
    error: errorGetCodeComponent,
    isFetching: isLoadingGetCodeComponent,
    isSuccess: isSuccessGetCodeComponent,
  } = useGetCodeComponentQuery(currentComponentId, {
    skip:
      (skip && !forceRefresh) ||
      isLoadingGetAutoSaveCodeComponent ||
      (isSuccessGetAutoSaveCodeComponent &&
        dataGetAutoSaveCodeComponent &&
        ('data' in dataGetAutoSaveCodeComponent
          ? !!dataGetAutoSaveCodeComponent.data
          : !!dataGetAutoSaveCodeComponent)),
  });

  // Set the code component data in a local state.
  useEffect(() => {
    const autoSaveData =
      dataGetAutoSaveCodeComponent && 'data' in dataGetAutoSaveCodeComponent
        ? dataGetAutoSaveCodeComponent.data
        : dataGetAutoSaveCodeComponent;
    setDataCodeComponent(autoSaveData || dataGetCodeComponent);
  }, [dataGetAutoSaveCodeComponent, dataGetCodeComponent]);

  // Get the global asset library data: its auto-save, if any, or else the
  // published library.
  const {
    data: dataGlobalAssetLibrary,
    error: errorGetGlobalCss,
    isLoading: isLoadingGetGlobalCss,
    isSuccess: isSuccessGetGlobalCss,
  } = useGetGlobalCss({ skip });

  const {
    currentData: dataGetAutoSaveBrandKit,
    error: errorGetAutoSaveBrandKit,
    isFetching: isLoadingGetAutoSaveBrandKit,
    isSuccess: isSuccessGetAutoSaveBrandKit,
  } = useGetAutoSaveQueryBrandKit(BRAND_KIT_ID, {
    skip: skip || !hasPermission('brandKit') || !getCanvasSettings()?.devMode,
  });

  const {
    currentData: dataGetBrandKit,
    error: errorGetBrandKit,
    isFetching: isLoadingGetBrandKit,
    isSuccess: isSuccessGetBrandKit,
  } = useGetBrandKitQuery(BRAND_KIT_ID, {
    skip:
      skip ||
      isLoadingGetAutoSaveBrandKit ||
      (isSuccessGetAutoSaveBrandKit &&
        dataGetAutoSaveBrandKit &&
        ('data' in dataGetAutoSaveBrandKit
          ? !!dataGetAutoSaveBrandKit.data
          : !!dataGetAutoSaveBrandKit)),
  });

  useEffect(() => {
    const autoSaveData =
      dataGetAutoSaveBrandKit && 'data' in dataGetAutoSaveBrandKit
        ? dataGetAutoSaveBrandKit.data
        : dataGetAutoSaveBrandKit;
    setDataBrandKit(autoSaveData || dataGetBrandKit);
  }, [dataGetAutoSaveBrandKit, dataGetBrandKit]);

  // Set the loading state in a local state.
  useEffect(() => {
    setIsLoading(
      isLoadingGetAutoSaveCodeComponent ||
        isLoadingGetCodeComponent ||
        isLoadingGetGlobalCss ||
        isLoadingGetAutoSaveBrandKit ||
        isLoadingGetBrandKit,
    );
  }, [
    isLoadingGetAutoSaveCodeComponent,
    isLoadingGetCodeComponent,
    isLoadingGetGlobalCss,
    isLoadingGetAutoSaveBrandKit,
    isLoadingGetBrandKit,
  ]);

  // Set the success state in a local state.
  useEffect(() => {
    setIsSuccess(
      (isSuccessGetAutoSaveCodeComponent || isSuccessGetCodeComponent) &&
        isSuccessGetGlobalCss &&
        (isSuccessGetAutoSaveBrandKit || isSuccessGetBrandKit),
    );
  }, [
    isSuccessGetAutoSaveCodeComponent,
    isSuccessGetCodeComponent,
    isSuccessGetGlobalCss,
    isSuccessGetAutoSaveBrandKit,
    isSuccessGetBrandKit,
  ]);

  // Show error boundary if there is an error.
  useEffect(() => {
    if (
      errorGetAutoSaveCodeComponent ||
      errorGetCodeComponent ||
      errorGetGlobalCss ||
      errorGetAutoSaveBrandKit ||
      errorGetBrandKit
    ) {
      showBoundary(
        errorGetCodeComponent || errorGetGlobalCss || errorGetBrandKit,
      );
    }
  }, [
    errorGetAutoSaveCodeComponent,
    errorGetCodeComponent,
    errorGetGlobalCss,
    errorGetAutoSaveBrandKit,
    errorGetBrandKit,
    showBoundary,
  ]);

  if (
    forceRefresh &&
    !isLoadingGetAutoSaveCodeComponent &&
    isSuccessGetAutoSaveCodeComponent
  ) {
    // We successfully fetched the auto-save data, turn off force refresh.
    dispatch(setForceRefresh(false));
  }

  return {
    dataCodeComponent,
    dataGlobalAssetLibrary,
    dataBrandKit,
    isLoading,
    isSuccess,
  };
};

export default useGetCodeEditorData;
