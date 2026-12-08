import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector } from '@/app/hooks';
import { useGetPatternLayoutQuery } from '@/services/componentAndLayout';

import { selectIsInitialized } from './layoutModelSlice';
import { useEditorLayoutLoader } from './useEditorLayoutLoader';

const PatternLayout = () => {
  const { patternId } = useParams();

  const isInitialized = useAppSelector(selectIsInitialized);
  const {
    data: fetchedLayout,
    error,
    fulfilledTimeStamp,
    isError,
    isFetching,
    refetch,
  } = useGetPatternLayoutQuery(
    patternId ?? skipToken,
    // Setting `refetchOnMountOrArgChange` instead of a cache invalidation
    // prevents re-fetching due to the same query being used elsewhere in the app.
    { refetchOnMountOrArgChange: true },
  );

  const { showBoundary, resetBoundary } = useErrorBoundary();
  const { isRequested, initializeLayoutModel } = useEditorLayoutLoader(
    patternId,
    refetch,
  );

  const { layout, model, translations } = fetchedLayout || {};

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

    if (
      layout &&
      model &&
      !isInitialized &&
      !isFetching &&
      isRequested(fulfilledTimeStamp)
    ) {
      initializeLayoutModel({
        layout,
        model,
        translations: translations || {},
        // We don't need to update the preview here - it is done in the layout
        // api's onQueryStarted method - @see componentAndLayout.ts
        updatePreview: false,
      });
    }
  }, [
    layout,
    model,
    translations,
    isInitialized,
    fulfilledTimeStamp,
    isRequested,
    initializeLayoutModel,
    error,
    showBoundary,
    resetBoundary,
    isError,
    isFetching,
  ]);

  return null;
};

export default PatternLayout;
