import { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Callout,
  Flex,
  Skeleton,
  Text,
} from '@radix-ui/themes';

import { formatRevisionDate } from '@/features/pageHistory/formatRevisionDate';
import {
  useGetPageRevisionsQuery,
  useLazyGetPageRevisionsQuery,
} from '@/services/content';

import type { PageRevision, PageRevisionsResponse } from '@/services/content';

import styles from '@/features/pageHistory/PageHistory.module.css';

interface PageHistoryProps {
  entityId: string;
  onCompare: (revision: PageRevision) => void;
  // Asks to restore a version; the caller confirms first.
  onRestore: (revision: PageRevision) => void;
}

/**
 * The revisions of the loaded pages, without repeats, newest first.
 *
 * Each page marks its own live revision, so only the newest one marked stays
 * live: a later page only marks one when no newer revision is live.
 */
const combineRevisions = (pages: PageRevisionsResponse[]): PageRevision[] => {
  const combined: PageRevision[] = [];
  const seen = new Set<number>();
  let liveSeen = false;
  pages
    .flatMap(({ revisions }) => revisions)
    .forEach((revision) => {
      if (seen.has(revision.id)) {
        return;
      }
      seen.add(revision.id);
      combined.push(
        revision.live && liveSeen ? { ...revision, live: false } : revision,
      );
      liveSeen = liveSeen || revision.live;
    });
  return combined;
};

/**
 * A page's versions, newest first, to compare with what is live or restore.
 */
const PageHistory = ({ entityId, onCompare, onRestore }: PageHistoryProps) => {
  const { data, isLoading, isError } = useGetPageRevisionsQuery(
    { entityId },
    { refetchOnMountOrArgChange: true },
  );
  const [loadOlder, { isFetching: isLoadingMore }] =
    useLazyGetPageRevisionsQuery();
  // Older revisions, loaded on request. They follow the newest ones they were
  // loaded after: once those change, as after publishing, they may not.
  const [older, setOlder] = useState<{
    after: PageRevisionsResponse | undefined;
    pages: PageRevisionsResponse[];
  }>({ after: undefined, pages: [] });
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);

  if (isLoading) {
    return <LoadingVersions />;
  }
  if (isError || !data) {
    return (
      <Box p="4">
        <Callout.Root color="red" size="1">
          <Callout.Text>
            The history of this page could not be loaded.
          </Callout.Text>
        </Callout.Root>
      </Box>
    );
  }

  const olderPages = older.after === data ? older.pages : [];
  const pages = [data, ...olderPages];
  const lastPage = pages[pages.length - 1];
  const revisions = combineRevisions(pages);

  const loadMore = async () => {
    const before = lastPage.revisions[lastPage.revisions.length - 1]?.id;
    if (before === undefined) {
      return;
    }
    setLoadMoreFailed(false);
    try {
      const page = await loadOlder({ entityId, before }).unwrap();
      setOlder({ after: data, pages: [...olderPages, page] });
    } catch {
      setLoadMoreFailed(true);
    }
  };

  return (
    <>
      <ul className={styles.list} aria-label="Versions">
        {data.draft && (
          <li className={styles.item}>
            <Flex align="center" gap="2" wrap="wrap">
              <Text size="2" weight="medium">
                Unpublished changes
              </Text>
              <Badge color="amber" variant="soft" size="1">
                Not live
              </Badge>
            </Flex>
            <Text as="p" size="1" color="gray">
              {data.draft.author ?? 'Deleted user'} ·{' '}
              {formatRevisionDate(data.draft.updated)}
            </Text>
            <Text as="p" size="1" color="gray" className={styles.message}>
              On top of the live version. Review changes to publish them.
            </Text>
          </li>
        )}
        {revisions.map((revision) => (
          <li key={revision.id} className={styles.item}>
            <Flex align="center" gap="2" wrap="wrap">
              <Text size="2" weight="medium">
                {formatRevisionDate(revision.created)}
              </Text>
              <RevisionBadge revision={revision} />
            </Flex>
            <Text as="p" size="1" color="gray">
              {revision.author ?? 'Deleted user'} · {revision.title}
            </Text>
            {revision.message && (
              <Text as="p" size="1" className={styles.message}>
                {revision.message}
              </Text>
            )}
            {!revision.live && (
              <Flex gap="3" mt="2">
                <Button
                  size="1"
                  variant="ghost"
                  onClick={() => onCompare(revision)}
                >
                  Compare with live
                </Button>
                {data.canRestore && (
                  <Button
                    size="1"
                    variant="ghost"
                    onClick={() => onRestore(revision)}
                  >
                    Restore
                  </Button>
                )}
              </Flex>
            )}
          </li>
        ))}
      </ul>
      {(lastPage.hasMore || loadMoreFailed) && (
        <Flex direction="column" align="center" gap="2" p="3">
          {loadMoreFailed && (
            <Text size="1" color="red" role="alert">
              Older versions could not be loaded.
            </Text>
          )}
          <Button
            size="1"
            variant="soft"
            color="gray"
            loading={isLoadingMore}
            aria-busy={isLoadingMore}
            onClick={loadMore}
          >
            Load more
          </Button>
        </Flex>
      )}
    </>
  );
};

/**
 * Says whether a revision is what the page shows now, and if it was published.
 */
const RevisionBadge = ({ revision }: { revision: PageRevision }) => {
  if (revision.live) {
    // What the page shows now is only live, to visitors, if it is published.
    return revision.published ? (
      <Badge color="green" variant="soft" size="1">
        Live
      </Badge>
    ) : (
      <Badge color="gray" variant="soft" size="1">
        Current
      </Badge>
    );
  }
  return revision.published ? null : (
    <Badge color="gray" variant="soft" size="1">
      Unpublished
    </Badge>
  );
};

/**
 * Rows shaped like the versions, while they load.
 */
const LoadingVersions = () => (
  <ul className={styles.list} aria-label="Loading versions" aria-busy="true">
    {[60, 50, 55].map((width) => (
      <li key={width} className={styles.item}>
        <Flex direction="column" gap="2">
          <Skeleton height="14px" width={`${width}%`} />
          <Skeleton height="10px" width="35%" />
          <Skeleton height="10px" width="45%" />
        </Flex>
      </li>
    ))}
  </ul>
);

export default PageHistory;
