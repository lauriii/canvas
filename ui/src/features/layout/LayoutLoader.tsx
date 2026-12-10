import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useLocation, useNavigate, useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { clearSelection, forgetReturnTo } from '@/features/ui/uiSlice';
import { EDIT_HOME_PATH, isReturnNavigation } from '@/hooks/useReturnTo';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';

import {
  selectIsInitialized,
  setInitialized,
  setInitialLayoutModel,
} from './layoutModelSlice';

const LayoutLoader = () => {
  const dispatch = useAppDispatch();
  const isInitialized = useAppSelector(selectIsInitialized);
  const { entityId, entityType } = useParams();
  const navigate = useNavigate();
  const { state: navigationState } = useLocation();

  const {
    data: fetchedLayout,
    error,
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
  const { dispatchClearUndoRedoHistory } = useUndoRedo();

  useEffect(() => {
    dispatch(setInitialized(false));
    dispatch(clearSelection());
    if (entityId && entityType) {
      refetch();
    }
  }, [refetch, entityType, entityId, dispatch]);

  useEffect(() => {
    if (isError && error && !isFetching) {
      // Returning from Build to a page that was deleted meanwhile, or that
      // the current user may no longer edit: go to the Edit home instead of
      // showing an error.
      if (
        isReturnNavigation(navigationState) &&
        'status' in error &&
        (error.status === 404 || error.status === 403)
      ) {
        dispatch(forgetReturnTo());
        navigate(EDIT_HOME_PATH, { replace: true });
        return;
      }
      showBoundary(error);
      return;
    }
    // Reset the boundary so this component is re-rendered. Without this, the
    // error boundary will re-render while the layout is (re)fetching and as a
    // result it will require two clicks of the reset button in the alert to
    // allow the page to render.
    resetBoundary();

    if (fetchedLayout && !isInitialized && !isFetching) {
      dispatchClearUndoRedoHistory();
      dispatch(
        setInitialLayoutModel({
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
        }),
      );
    }
  }, [
    fetchedLayout,
    isInitialized,
    error,
    showBoundary,
    dispatch,
    resetBoundary,
    isError,
    isFetching,
    dispatchClearUndoRedoHistory,
    navigationState,
    navigate,
  ]);

  return null;
};

export default LayoutLoader;
