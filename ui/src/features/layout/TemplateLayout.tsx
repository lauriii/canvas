import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { useGetTemplateLayoutQuery } from '@/services/componentAndLayout';

import {
  selectIsInitialized,
  selectVariantSlots,
  setInitialized,
  setInitialLayoutModel,
} from './layoutModelSlice';

const TemplateLayout = () => {
  const dispatch = useAppDispatch();
  const { entityType, bundle, viewMode, previewEntityId } = useParams();

  const isInitialized = useAppSelector(selectIsInitialized);
  const storedVariantSlots = useAppSelector(selectVariantSlots);
  const {
    data: fetchedLayout,
    error,
    isError,
    isFetching,
    refetch,
  } = useGetTemplateLayoutQuery(
    entityType && bundle && viewMode && previewEntityId
      ? { entityType, bundle, viewMode, previewEntityId }
      : skipToken,
    // Setting `refetchOnMountOrArgChange` instead of a cache invalidation
    // prevents re-fetching due to the same query being used elsewhere in the app.
    { refetchOnMountOrArgChange: true },
  );

  const { showBoundary, resetBoundary } = useErrorBoundary();

  const {
    layout,
    model,
    translations,
    capabilities,
    exposedSlots,
    previewSlotOverrides,
    variantSlots,
    unmatchedVariantSlotFills,
  } = fetchedLayout || {};

  // Selecting another page template for this template fetches the layout
  // again. Its regions then hold the fills for that page template's slots:
  // load them. Compare the full slot definitions, not only their names: two
  // page templates can expose a slot with the same name on another component.
  useEffect(() => {
    if (
      isInitialized &&
      !isFetching &&
      fetchedLayout &&
      JSON.stringify(variantSlots ?? {}) !==
        JSON.stringify(storedVariantSlots ?? {})
    ) {
      dispatch(setInitialized(false));
    }
  }, [
    isInitialized,
    isFetching,
    fetchedLayout,
    variantSlots,
    storedVariantSlots,
    dispatch,
  ]);

  useEffect(() => {
    dispatch(setInitialized(false));
    if (entityType && bundle && viewMode && previewEntityId) {
      refetch();
    }
  }, [entityType, bundle, viewMode, previewEntityId, refetch, dispatch]);

  useEffect(() => {
    if (isError && error && !isFetching) {
      showBoundary(error);
      return;
    }
    // Reset the boundary so this component is re-rendered. Without this, the
    // error boundary will re-render while the layout is (re)fetching and as a
    // result it will require two clicks of the reset button in the alert to
    // allow the page to render.
    resetBoundary();

    if (layout && model && !isInitialized && !isFetching) {
      dispatch(
        setInitialLayoutModel({
          layout,
          model,
          translations: translations || {},
          capabilities,
          // The template editor's working set of exposed slots, as emitted by
          // the template layout GET (a pending draft's included). Omit
          // slotOverrides so this stays out of per-content mode.
          exposedSlots,
          previewSlotOverrides,
          // The page template's slots this template fills, each a region.
          variantSlots,
          unmatchedVariantSlotFills,
          // We don't need to update the preview here - it is done in the layout
          // api's onQueryStarted method - @see componentAndLayout.ts
          updatePreview: false,
        }),
      );
    }
  }, [
    layout,
    model,
    translations,
    capabilities,
    exposedSlots,
    previewSlotOverrides,
    variantSlots,
    unmatchedVariantSlotFills,
    isInitialized,
    error,
    showBoundary,
    dispatch,
    resetBoundary,
    isError,
    isFetching,
  ]);

  return null;
};

export default TemplateLayout;
