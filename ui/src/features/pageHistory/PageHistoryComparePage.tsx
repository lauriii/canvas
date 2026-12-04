import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Cross2Icon } from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Flex,
  IconButton,
  Spinner,
  Text,
} from '@radix-ui/themes';
import { skipToken } from '@reduxjs/toolkit/query';

import { formatRevisionDate } from '@/features/pageHistory/formatRevisionDate';
import RestoreRevisionDialog from '@/features/pageHistory/RestoreRevisionDialog';
import { useRestorePageRevision } from '@/features/pageHistory/useRestorePageRevision';
import { PageVersionComparisonView } from '@/features/versionComparison/PageVersionComparisonView';
import {
  useGetPageRevisionPreviewQuery,
  useGetPageRevisionsQuery,
} from '@/services/content';

import type { PageRevisionPreviewResponse } from '@/services/content';

import styles from '@/features/versionComparison/VersionComparisonPage.module.css';

const EMPTY_HTML = '<main></main>';

const isNotFound = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'status' in error &&
  error.status === 404;

const byline = ({ author, created }: PageRevisionPreviewResponse) =>
  `${author ?? 'Deleted user'} · ${formatRevisionDate(created)}`;

/**
 * An earlier version of a page side by side with what is live, to restore.
 */
const PageHistoryComparePage = () => {
  const { entityId = '', revisionId: revisionParam } = useParams();
  const navigate = useNavigate();
  const { restoreRevision, isRestoring } = useRestorePageRevision();
  const restoreButtonRef = useRef<HTMLButtonElement>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const revisionId = Number(revisionParam);
  const isValidRevision = Number.isInteger(revisionId) && revisionId > 0;
  // The history says which revision is live, whether there are unpublished
  // changes, and whether they may be replaced. All may have changed since the
  // history was last shown.
  const {
    data: history,
    isError: isHistoryError,
    isFetching: isHistoryFetching,
    refetch: refetchHistory,
  } = useGetPageRevisionsQuery(entityId ? { entityId } : skipToken, {
    refetchOnMountOrArgChange: true,
  });
  // The compared revision is read on its own, as it may be older than the
  // revisions the history lists at first.
  const earlier = useGetPageRevisionPreviewQuery(
    entityId && isValidRevision ? { entityId, revisionId } : skipToken,
    { refetchOnMountOrArgChange: true },
  );
  const liveRevisionId = history?.liveRevisionId ?? null;
  const current = useGetPageRevisionPreviewQuery(
    entityId && liveRevisionId !== null
      ? { entityId, revisionId: liveRevisionId }
      : skipToken,
    { refetchOnMountOrArgChange: true },
  );
  // Not what was loaded for another revision, while this one loads.
  const revision = earlier.currentData;
  const live = current.currentData;
  const backToEditor = () => navigate(`/editor/canvas_page/${entityId}`);

  let earlierError: string | undefined;
  if (!isValidRevision || (earlier.isError && isNotFound(earlier.error))) {
    earlierError = 'This version of the page could not be found.';
  } else if (earlier.isError) {
    earlierError = 'This version of the page could not be loaded.';
  }
  const currentError =
    isHistoryError || (history && liveRevisionId === null) || current.isError
      ? 'The current version of the page could not be loaded.'
      : undefined;

  // Restoring what the page shows now only drops its unpublished changes, so
  // it is only offered when there are some.
  const canRestore =
    revision !== undefined &&
    history?.canRestore === true &&
    !(revision.live && !history.draft);

  return (
    <div className={styles.page} data-testid="page-history-compare-page">
      <div className={styles.header}>
        <Flex align="center" gap="1" minWidth="0">
          <button
            type="button"
            className={styles.breadcrumbLink}
            onClick={backToEditor}
          >
            Canvas
          </button>
          <Text size="1" color="gray">
            /
          </Text>
          <Text size="1" className={styles.breadcrumbLabel}>
            History
          </Text>
          {revision && (
            <>
              <Text size="1" color="gray">
                /
              </Text>
              <Text size="1" className={styles.breadcrumbLabel}>
                {revision.title}
              </Text>
              <Badge color="gray" variant="soft" radius="small">
                Page
              </Badge>
            </>
          )}
        </Flex>
        <IconButton
          variant="ghost"
          color="gray"
          highContrast
          aria-label="Close"
          onClick={backToEditor}
        >
          <Cross2Icon />
        </IconButton>
      </div>
      <div className={styles.content}>
        <PageVersionComparisonView
          entityId={entityId}
          entityType="canvas_page"
          publishedVersion={{
            html: revision?.html || EMPTY_HTML,
            loading: !revision && !earlierError,
            error: earlierError,
            updated: revision && formatRevisionDate(revision.created),
          }}
          newVersion={{
            html: live?.html || EMPTY_HTML,
            loading: !live && !currentError,
            error: currentError,
            updated: live && formatRevisionDate(live.created),
          }}
          publishedVersionTitle="Earlier version"
          newVersionTitle={
            live?.published === false ? 'Current version' : 'Live now'
          }
          showPreviewActions={false}
        />
      </div>
      <div className={styles.footer}>
        <Flex direction="column">
          <Text size="2" color="gray">
            {revision && byline(revision)}
          </Text>
          {history?.draft && (
            <Text size="1" color="amber">
              The page also has unpublished changes on top of the live version,
              not shown here.
            </Text>
          )}
        </Flex>
        {canRestore && (
          <Button
            ref={restoreButtonRef}
            // Not disabled while restoring, so the focus it gets back from the
            // dialog is not lost.
            aria-disabled={isRestoring}
            onClick={() => {
              if (isRestoring) {
                return;
              }
              setIsConfirming(true);
              void refetchHistory();
            }}
          >
            Restore this version
            <Spinner loading={isRestoring} />
          </Button>
        )}
        <RestoreRevisionDialog
          revision={
            isConfirming && revision
              ? { id: revision.revision, created: revision.created }
              : null
          }
          draft={history?.draft ?? null}
          checking={isHistoryFetching}
          returnFocusRef={restoreButtonRef}
          restoring={isRestoring}
          onCancel={() => setIsConfirming(false)}
          onRestore={async (chosen) => {
            // Restoring opens the restored draft in the editor. The dialog
            // stays open until then.
            await restoreRevision(entityId, chosen);
            setIsConfirming(false);
          }}
        />
      </div>
    </div>
  );
};

export default PageHistoryComparePage;
