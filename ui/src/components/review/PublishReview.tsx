import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { CheckIcon, Cross2Icon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  Heading,
  Popover,
  ScrollArea,
  Spinner,
  Text,
} from '@radix-ui/themes';

import PermissionCheck from '@/components/PermissionCheck';
import ReviewErrors from '@/components/review/ReviewErrors';
import { getReviewGroupKey } from '@/components/review/utils';
import { Divider } from '@/features/code-editor/component-data/FormElement';
import { isConflictUxEnabled } from '@/features/conflict/conflictUtils';

import ChangeList from './changes/ChangeList';
import ConflictBanner from './ConflictBanner';

import type { ErrorResponse } from '@/services/pendingChangesApi';
import type {
  UnpublishedChange,
  UnpublishedChangeGroups,
} from '@/types/Review';
import type { Workspace } from '@/types/Workspaces';

import styles from './PublishReview.module.css';

export const DEFAULT_TITLE = 'Unpublished changes';

interface PublishReviewProps {
  title?: string;
  changes: UnpublishedChange[];
  errors?: ErrorResponse | undefined;
  open?: boolean;
  workspace?: Workspace | null;
  onPublishClick: () => void;
  onDiscardClick: (selectedChange: UnpublishedChange) => void;
  onViewClick?: (change: UnpublishedChange) => void;
  onReviewAllChanges?: (changes: UnpublishedChange[]) => void;
  onResolveConflict?: (change?: UnpublishedChange) => void;
  onOpenChangeCallback: (open: boolean) => void;
  isViewChangeAvailable?: (change: UnpublishedChange) => boolean;
  isPublishing: boolean;
  isDiscarding: boolean;
  isUpdating: boolean; // indicates if the preview is being updated
  isFetching?: boolean;
  conflictCount?: number;
  pageStatusMap?: Record<
    string,
    { status: boolean; isNew?: boolean; hasUnsavedStatusChange?: boolean }
  >;
}

const PublishReview: React.FC<PublishReviewProps> = ({
  title = DEFAULT_TITLE,
  changes,
  errors,
  open: controlledOpen,
  workspace = null,
  onPublishClick,
  onDiscardClick,
  onViewClick,
  onReviewAllChanges,
  onResolveConflict,
  onOpenChangeCallback,
  isViewChangeAvailable,
  isPublishing = false,
  isDiscarding = false,
  isUpdating = false,
  isFetching = false,
  conflictCount = 0,
  pageStatusMap,
}) => {
  const conflictUxEnabled = isConflictUxEnabled();
  // State to manage the open/close state of the popover
  const [internalOpen, setInternalOpen] = useState<boolean>(false);
  const isOpen = controlledOpen ?? internalOpen;

  // Single source to determine if something is happening
  const isBusy = isUpdating || isPublishing || isDiscarding || isFetching;

  // Publishing covers the whole workspace, so one conflicted change makes the
  // server refuse the whole request: the conflicts must be resolved first.
  const hasUnresolvedConflicts = conflictUxEnabled && conflictCount > 0;

  const firstConflictedChange = useMemo(
    () => changes.find((change) => change.hasConflict),
    [changes],
  );

  // The changes the side-by-side review page can show, in list order.
  const reviewableChanges = useMemo(() => {
    if (!conflictUxEnabled) {
      return [];
    }
    return changes.filter(
      (change) =>
        !change.hasConflict &&
        (isViewChangeAvailable ? isViewChangeAvailable(change) : true),
    );
  }, [changes, conflictUxEnabled, isViewChangeAvailable]);

  // Publishing covers the whole workspace: snapshot the pending pointers and
  // show the "Published" flash once they have all left the change list.
  const [hasPublished, setHasPublished] = useState<boolean>(false);
  const [pendingPublishPointers, setPendingPublishPointers] = useState<
    string[]
  >([]);

  useEffect(() => {
    if (isPublishing || !pendingPublishPointers.length) {
      return;
    }

    // The server refused: nothing was published, so forget the snapshot.
    // Otherwise discarding the refused changes later would flash "Published".
    if (errors?.errors?.length) {
      setPendingPublishPointers([]);
      return;
    }

    const currentPointers = new Set(changes.map((change) => change.pointer));
    if (
      pendingPublishPointers.every((pointer) => !currentPointers.has(pointer))
    ) {
      setHasPublished(true);
      setPendingPublishPointers([]);
    }
  }, [changes, errors?.errors?.length, isPublishing, pendingPublishPointers]);

  // Clear the flash when new pending changes arrive.
  useEffect(() => {
    if (changes.length > 0 && pendingPublishPointers.length === 0) {
      setHasPublished(false);
    }
  }, [changes.length, pendingPublishPointers.length]);

  // The trigger button text changes based on the pending changes
  const triggerButtonText = useMemo(() => {
    if (!changes?.length) return 'No changes';
    if (changes.length === 1) return 'Review 1 change';
    return `Review ${changes.length} changes`;
  }, [changes]);

  // Publish button caption depends on the publish state.
  const publishButtonText = useMemo(() => {
    if (isPublishing) return 'Publishing';
    if (isBusy) return 'Please wait';
    if (hasPublished) return 'Published';
    if (!changes?.length) return 'No changes available';
    return 'Publish now';
  }, [isPublishing, isBusy, hasPublished, changes]);

  const groups: UnpublishedChangeGroups = useMemo(() => {
    if (!changes?.length) return {};
    return changes.reduce((acc, change) => {
      const key = getReviewGroupKey(change.entity_type ?? 'unknown');
      if (!acc[key]) {
        acc[key] = [];
      }
      acc[key].push(change);
      return acc;
    }, {} as UnpublishedChangeGroups);
  }, [changes]);

  // Publish the whole workspace
  const handlePublishClick = () => {
    if (!changes?.length) {
      return;
    }
    setPendingPublishPointers(changes.map((change) => change.pointer));
    onPublishClick();
  };

  const onOpenChangeHandler = (open: boolean): void => {
    setHasPublished(false);
    if (controlledOpen === undefined) {
      setInternalOpen(open);
    }
    onOpenChangeCallback(open);
  };

  // Without workspace data the panel falls back to plain publishing.
  const canPublish = !workspace || workspace.access.publish;

  const handleResolveConflict = (change?: UnpublishedChange) => {
    onOpenChangeHandler(false);
    onResolveConflict?.(change ?? firstConflictedChange);
  };

  // Review every reviewable change in turn on the side-by-side page.
  const handleReviewAllChanges = () => {
    if (!reviewableChanges.length) {
      return;
    }
    setHasPublished(false);
    onOpenChangeHandler(false);
    onReviewAllChanges?.(reviewableChanges);
  };

  return (
    <Popover.Root open={isOpen} onOpenChange={onOpenChangeHandler}>
      <Popover.Trigger>
        <Button
          variant="solid"
          disabled={!changes?.length || isBusy}
          data-testid="canvas-publish-review"
          className={clsx(styles.triggerButton, {
            [styles.disableClick]: isBusy,
            [styles.noChanges]: !changes?.length,
          })}
        >
          {triggerButtonText}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        asChild
        data-testid="canvas-publish-reviews-content"
        width="100vw"
        maxWidth="360px"
      >
        <Box p="0" m="0">
          <Flex p="4" align="center" justify="between" width="100%">
            <Heading as="h3" size="3" weight="medium">
              {workspace?.label ?? title}
            </Heading>
            <Box>
              <Popover.Close className={styles.close} aria-label="Close">
                <Cross2Icon />
              </Popover.Close>
            </Box>
          </Flex>
          <Divider />
          <Box className={isBusy ? styles.disabled : ''}>
            <ScrollArea
              style={{ maxHeight: '380px', width: '100%' }}
              type="scroll"
            >
              <ReviewErrors errorState={errors} />
              <Box px="4" pt="4">
                <Text size="1">
                  {changes.length
                    ? `${changes.length} unpublished ${
                        changes.length === 1 ? 'change' : 'changes'
                      }`
                    : 'All changes published!'}
                </Text>
              </Box>
              {conflictUxEnabled && conflictCount > 0 && (
                <Box px="4" pt="4">
                  <ConflictBanner
                    conflictCount={conflictCount}
                    onResolveClick={() => handleResolveConflict()}
                    disabled={isBusy}
                  />
                </Box>
              )}
              <Box px="4" pt="4">
                {changes?.length > 0 && (
                  <ChangeList
                    groups={groups}
                    isBusy={isBusy}
                    onDiscardClick={onDiscardClick}
                    onViewClick={onViewClick}
                    isViewChangeAvailable={isViewChangeAvailable}
                    onResolveConflict={handleResolveConflict}
                    pageStatusMap={pageStatusMap}
                  />
                )}
              </Box>
            </ScrollArea>
          </Box>
          <Divider />
          <Flex p="4" justify="end" align="center" gap="4" width="100%">
            {conflictUxEnabled && onReviewAllChanges && (
              <Button
                size="1"
                variant="ghost"
                disabled={isBusy || !reviewableChanges.length}
                onClick={handleReviewAllChanges}
              >
                Review all changes
              </Button>
            )}
            <PermissionCheck hasPermission="publishChanges">
              <Button
                className={clsx({
                  [styles.buttonBlue]: isPublishing || hasPublished,
                })}
                disabled={
                  isBusy ||
                  !changes?.length ||
                  !canPublish ||
                  hasUnresolvedConflicts
                }
                size="1"
                variant="solid"
                onClick={handlePublishClick}
              >
                {publishButtonText}
                <Spinner loading={isPublishing}>
                  {(isPublishing || hasPublished) && <CheckIcon />}
                </Spinner>
              </Button>
            </PermissionCheck>
          </Flex>
        </Box>
      </Popover.Content>
    </Popover.Root>
  );
};

export default PublishReview;
