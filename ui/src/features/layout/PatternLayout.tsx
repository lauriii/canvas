import { useEffect } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useLocation, useNavigate, useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector } from '@/app/hooks';
import { noCodeComponentFromServer } from '@/features/no-code-component/noCodeComponent';
import { useGetPatternLayoutQuery } from '@/services/componentAndLayout';

import { selectIsInitialized, selectNoCodeComponent } from './layoutModelSlice';
import { useEditorLayoutLoader } from './useEditorLayoutLoader';

const PatternLayout = () => {
  const { patternId } = useParams();
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();

  const isInitialized = useAppSelector(selectIsInitialized);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const {
    data: fetchedLayout,
    currentData,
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

  const { layout, model, translations, component } = fetchedLayout || {};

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

    // Converting the open pattern to a component makes the fetched layout
    // synced. The editor then starts over as a component editor, without the
    // undo history of the pattern.
    const isConverted =
      isInitialized && !noCodeComponent && !!component?.synced;
    if (
      layout &&
      model &&
      (!isInitialized || isConverted) &&
      !isFetching &&
      isRequested(fulfilledTimeStamp)
    ) {
      initializeLayoutModel({
        layout,
        model,
        translations: translations || {},
        // A synced pattern's props and slots, edited alongside its tree.
        // Unsynced patterns have none.
        noCodeComponent: noCodeComponentFromServer(component),
        // We don't need to update the preview here - it is done in the layout
        // api's onQueryStarted method - @see componentAndLayout.ts
        updatePreview: false,
      });
    }
  }, [
    layout,
    model,
    translations,
    component,
    isInitialized,
    noCodeComponent,
    fulfilledTimeStamp,
    isRequested,
    initializeLayoutModel,
    error,
    showBoundary,
    resetBoundary,
    isError,
    isFetching,
  ]);

  // A synced pattern is edited at /component/<id> and an unsynced one at
  // /pattern/<id>. Links to the other path, such as older links or the open
  // pattern once it is converted, move to the right one. `currentData` is read
  // because `data` keeps the previous pattern's response while another loads.
  useEffect(() => {
    if (!currentData || isFetching || !isRequested(fulfilledTimeStamp)) {
      return;
    }
    const prefix = currentData.component?.synced ? '/component/' : '/pattern/';
    if (pathname.startsWith(prefix)) {
      return;
    }
    navigate(
      {
        pathname: pathname.replace(/^\/(pattern|component)\//, prefix),
        search,
        hash,
      },
      { replace: true, state },
    );
  }, [
    currentData,
    isFetching,
    fulfilledTimeStamp,
    isRequested,
    pathname,
    search,
    hash,
    state,
    navigate,
  ]);

  return null;
};

export default PatternLayout;
