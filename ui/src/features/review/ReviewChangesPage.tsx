import { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';

import { useAppDispatch } from '@/app/hooks';
import {
  findReviewIndex,
  getReviewQueue,
  getReviewRouteFromEntry,
  getReviewRouteStatePointers,
  withPublishPanelOpen,
} from '@/features/review/reviewChanges';
import {
  ReviewChangesView,
  ReviewLoadingState,
} from '@/features/review/ReviewChangesView';
import { unsetActivePanel } from '@/features/ui/primaryPanelSlice';
import { PageVersionComparison } from '@/features/versionComparison/PageVersionComparison';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { contentApi } from '@/services/content';
import {
  useDiscardPendingChangeMutation,
  useGetAllPendingChangesQuery,
} from '@/services/pendingChangesApi';

import type { PendingChanges } from '@/services/pendingChangesApi';

/**
 * Compares the published and the new version of each changed Page.
 *
 * Publishing covers the whole workspace, so it stays in the publish panel.
 * This page only compares, and can discard one Page's changes.
 */
const ReviewChangesPage = () => {
  const { entityType, entityId } = useParams<{
    entityType?: string;
    entityId?: string;
  }>();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { data: pendingChanges, isFetching } = useGetAllPendingChangesQuery(
    undefined,
    { refetchOnMountOrArgChange: true },
  );
  const [discardChange, { isLoading: isDiscarding }] =
    useDiscardPendingChangeMutation();
  const routeState = useMemo(
    () => getReviewRouteStatePointers(location.state),
    [location.state],
  );
  const [pendingChangesSnapshot, setPendingChangesSnapshot] =
    useState<PendingChanges>();

  useEffect(() => {
    dispatch(unsetActivePanel());
  }, [dispatch]);

  useEffect(() => {
    // Keep the open comparison stable. New pending changes appear only after
    // leaving and reopening the review page.
    if (
      pendingChangesSnapshot !== undefined ||
      isFetching ||
      pendingChanges === undefined
    ) {
      return;
    }
    setPendingChangesSnapshot(pendingChanges);
  }, [isFetching, pendingChanges, pendingChangesSnapshot]);

  const reviewQueue = useMemo(
    () => getReviewQueue(pendingChangesSnapshot, routeState.reviewPointers),
    [pendingChangesSnapshot, routeState.reviewPointers],
  );

  const returnTo = routeState.returnTo;
  const navigateBack = (fallback = '/editor') => navigate(returnTo ?? fallback);
  // Leaving through "Done" reopens the publish panel, where publishing is.
  const finishReview = (fallback = '/editor') =>
    navigate(withPublishPanelOpen(returnTo ?? fallback));
  const navigateToReviewEntry = (entry: (typeof reviewQueue)[number]) => {
    navigate(getReviewRouteFromEntry(entry), {
      state: {
        reviewPointers: reviewQueue.map(({ pointer }) => pointer),
        returnTo,
      },
    });
  };

  if (pendingChangesSnapshot === undefined) {
    return <ReviewLoadingState onBack={() => navigateBack()} />;
  }

  const currentIndex = findReviewIndex(reviewQueue, entityType, entityId);
  if (currentIndex < 0) {
    return reviewQueue.length > 0 ? (
      <Navigate
        to={getReviewRouteFromEntry(reviewQueue[0])}
        replace
        state={{
          reviewPointers: reviewQueue.map(({ pointer }) => pointer),
          returnTo,
        }}
      />
    ) : (
      <Navigate to={withPublishPanelOpen(returnTo ?? '/editor')} replace />
    );
  }

  const { pointer: activePointer, change: activeChange } =
    reviewQueue[currentIndex];
  const activeDraftVersionKey = `${activeChange.data_hash}:${activeChange.updated}`;
  const previousEntry = reviewQueue[currentIndex - 1];
  const nextEntry = reviewQueue[currentIndex + 1];
  const activeEditorPath = `/editor/${activeChange.entity_type}/${activeChange.entity_id}`;

  const handleDiscard = async () => {
    try {
      await discardChange({ ...activeChange, pointer: activePointer }).unwrap();
    } catch {
      // Error state is handled in pendingChangesApi.discardPendingChange.
      return;
    }
    dispatch(componentAndLayoutApi.util.invalidateTags([{ type: 'Layout' }]));
    dispatch(contentApi.util.invalidateTags([{ type: 'Content', id: 'LIST' }]));
    // Drop the discarded Page from the queue, so Previous cannot reach it.
    const remainingPointers = reviewQueue
      .map(({ pointer }) => pointer)
      .filter((pointer) => pointer !== activePointer);
    const target = nextEntry ?? previousEntry;
    if (!target) {
      finishReview(activeEditorPath);
      return;
    }
    navigate(getReviewRouteFromEntry(target), {
      state: { reviewPointers: remainingPointers, returnTo },
    });
  };

  return (
    <ReviewChangesView
      label={activeChange.label}
      comparison={
        <PageVersionComparison
          key={`${activePointer}:${activeDraftVersionKey}`}
          entityId={String(activeChange.entity_id)}
          entityType={activeChange.entity_type}
          autoSaveUpdated={activeChange.updated}
          draftVersionKey={activeDraftVersionKey}
          publishedVersionTitle="Published version"
          newVersionTitle="New version"
          onNewEditClick={() => navigate(activeEditorPath)}
        />
      }
      onBack={() => navigateBack(activeEditorPath)}
      reviewIndex={currentIndex}
      reviewTotal={reviewQueue.length}
      isDiscarding={isDiscarding}
      onDiscard={handleDiscard}
      onPrevious={
        previousEntry ? () => navigateToReviewEntry(previousEntry) : undefined
      }
      onNext={nextEntry ? () => navigateToReviewEntry(nextEntry) : undefined}
      onDone={() => finishReview(activeEditorPath)}
    />
  );
};

export default ReviewChangesPage;
