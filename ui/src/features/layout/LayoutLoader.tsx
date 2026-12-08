import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector, useAppStore } from '@/app/hooks';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';

import { selectIsInitialized, selectLayout } from './layoutModelSlice';
import { hasUpdatedComponentVersions } from './layoutUtils';
import { useEditorLayoutLoader } from './useEditorLayoutLoader';

const LayoutLoader = () => {
  const store = useAppStore();
  const isInitialized = useAppSelector(selectIsInitialized);
  const { entityId, entityType } = useParams();

  const {
    data: fetchedLayout,
    error,
    fulfilledTimeStamp,
    isError,
    isFetching,
    refetch,
  } = useGetPageLayoutQuery(
    entityId && entityType ? { entityId, entityType } : skipToken,
    // Setting `refetchOnMountOrArgChange` instead of a cache invalidation
    // prevents re-fetching due to the same query being used elsewhere in the app.
    { refetchOnMountOrArgChange: true },
  );

  const { showBoundary, resetBoundary } = useErrorBoundary();
  const { isRequested, initializeLayoutModel } = useEditorLayoutLoader(
    entityId && entityType ? `${entityType}/${entityId}` : undefined,
    refetch,
  );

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

    // A layout fetched again, as after publishing, replaces the edited one if
    // the server updated its instances to new component versions. Otherwise,
    // instances keep the props of their previous version until a reload.
    if (
      fetchedLayout &&
      !isFetching &&
      isRequested(fulfilledTimeStamp) &&
      (!isInitialized ||
        hasUpdatedComponentVersions(
          selectLayout(store.getState()),
          fetchedLayout.layout,
        ))
    ) {
      initializeLayoutModel({
        layout: fetchedLayout.layout,
        model: fetchedLayout.model,
        translations: fetchedLayout.translations || {},
        // Per-content editing: exposed slot definitions, per-slot override
        // state, and each slot's template default content (as data for the
        // override fork) from the Layout API GET (undefined for page
        // editing).
        exposedSlots: fetchedLayout.exposedSlots,
        slotOverrides: fetchedLayout.slotOverrides,
        slotDefaults: fetchedLayout.slotDefaults,
        contentTemplate: fetchedLayout.contentTemplate,
        editFormUrl: fetchedLayout.editFormUrl,
        emptySlotMarkerType: fetchedLayout.emptySlotMarkerType,
        // We don't need to update the preview here - it is done in the layout
        // api's onQueryStarted method - @see componentAndLayout.ts
        updatePreview: false,
      });
    }
  }, [
    fetchedLayout,
    fulfilledTimeStamp,
    isInitialized,
    error,
    showBoundary,
    resetBoundary,
    isError,
    isFetching,
    isRequested,
    initializeLayoutModel,
    store,
  ]);

  return null;
};

export default LayoutLoader;
