import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { format } from 'date-fns';
import {
  CheckIcon,
  ChevronDownIcon,
  Cross2Icon,
  DotsVerticalIcon,
  ExclamationTriangleIcon,
  InfoCircledIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Callout,
  DropdownMenu,
  Flex,
  Heading,
  IconButton,
  Popover,
  ScrollArea,
  Spinner,
  Text,
  TextField,
} from '@radix-ui/themes';

import Dialog from '@/components/Dialog';
import PermissionCheck from '@/components/PermissionCheck';
import ReviewErrors from '@/components/review/ReviewErrors';
import { getReviewGroupKey } from '@/components/review/utils';
import {
  formatScheduledDate,
  isWorkspaceWorkflowsEnabled,
} from '@/components/workspaces/utils';
import WorkspaceStatusBadge from '@/components/workspaces/WorkspaceStatusBadge';
import { Divider } from '@/features/code-editor/component-data/FormElement';
import { isConflictUxEnabled } from '@/features/conflict/conflictUtils';

import ChangeList from './changes/ChangeList';
import ConflictBanner from './ConflictBanner';

import type { ErrorResponse } from '@/services/pendingChangesApi';
import type {
  UnpublishedChange,
  UnpublishedChangeGroups,
} from '@/types/Review';
import type {
  Workspace,
  WorkspaceStatusTransition,
  WorkspaceTransition,
} from '@/types/Workspaces';

import styles from './PublishReview.module.css';

export const DEFAULT_TITLE = 'Unpublished changes';

export interface ReviewNotice {
  tone: 'info' | 'error';
  message: string;
}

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
  onTransitionStatus?: (transition: WorkspaceStatusTransition) => void;
  onSchedulePublish?: (publishAt: number) => Promise<boolean>;
  onCancelSchedule?: () => void;
  isPublishing: boolean;
  isDiscarding: boolean;
  isUpdating: boolean; // indicates if the preview is being updated
  isFetching?: boolean;
  conflictCount?: number;
  isTransitioning?: boolean;
  isScheduling?: boolean;
  reviewNotice?: ReviewNotice;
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
  onTransitionStatus,
  onSchedulePublish,
  onCancelSchedule,
  isPublishing = false,
  isDiscarding = false,
  isUpdating = false,
  isFetching = false,
  conflictCount = 0,
  isTransitioning = false,
  isScheduling = false,
  reviewNotice,
  pageStatusMap,
}) => {
  const conflictUxEnabled = isConflictUxEnabled();
  // Review transitions and scheduling need the canvas_workflows module.
  const workflowsEnabled = isWorkspaceWorkflowsEnabled();
  // State to manage the open/close state of the popover
  const [internalOpen, setInternalOpen] = useState<boolean>(false);
  const isOpen = controlledOpen ?? internalOpen;

  // Single source to determine if something is happening
  const isBusy =
    isUpdating ||
    isPublishing ||
    isDiscarding ||
    isFetching ||
    isTransitioning ||
    isScheduling;

  // Publishing covers the whole workspace, so one conflicted change makes the
  // server refuse the whole request: the conflicts must be resolved first.
  const hasUnresolvedConflicts = conflictUxEnabled && conflictCount > 0;

  const firstConflictedChange = useMemo(
    () => changes.find((change) => change.hasConflict),
    [changes],
  );

  // The changes the side-by-side review page can show, in list order.
  const reviewableChanges = useMemo(
    () =>
      changes.filter(
        (change) =>
          !change.hasConflict &&
          (isViewChangeAvailable ? isViewChangeAvailable(change) : true),
      ),
    [changes, isViewChangeAvailable],
  );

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

  // Schedule publish dialog state.
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [scheduleValue, setScheduleValue] = useState('');
  const [isScheduleInPast, setIsScheduleInPast] = useState(false);

  // The trigger button text changes based on the pending changes
  const triggerButtonText = useMemo(() => {
    if (!changes?.length) return 'No changes';
    if (changes.length === 1) return 'Review 1 change';
    return `Review ${changes.length} changes`;
  }, [changes]);

  // Publish button caption depends on the review state.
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
    // Keep the popover open while the schedule dialog is showing.
    if (!open && scheduleDialogOpen) {
      return;
    }
    setHasPublished(false);
    if (controlledOpen === undefined) {
      setInternalOpen(open);
    }
    onOpenChangeCallback(open);
  };

  // The input's `min` is only a hint, and the server refuses a past time.
  const handleScheduleChange = (value: string) => {
    setScheduleValue(value);
    setIsScheduleInPast(!!value && new Date(value).getTime() <= Date.now());
  };

  const handleScheduleConfirm = async () => {
    if (!scheduleValue) {
      return;
    }
    // The time can pass while the dialog is open.
    if (isScheduleInPast || new Date(scheduleValue).getTime() <= Date.now()) {
      setIsScheduleInPast(true);
      return;
    }
    // Converts the local-time datetime-local value to Unix seconds.
    const schedulePublishAt = Math.floor(
      new Date(scheduleValue).getTime() / 1000,
    );
    // Keep the dialog open when the server refuses, so the notice is seen.
    const scheduled = await onSchedulePublish?.(schedulePublishAt);
    if (scheduled === false) {
      return;
    }
    setScheduleDialogOpen(false);
    handleScheduleChange('');
  };

  const renderReviewNotice = () =>
    reviewNotice && (
      <Callout.Root
        color={reviewNotice.tone === 'error' ? 'red' : 'blue'}
        size="1"
        role={reviewNotice.tone === 'error' ? 'alert' : undefined}
      >
        <Callout.Icon>
          {reviewNotice.tone === 'error' ? (
            <ExclamationTriangleIcon />
          ) : (
            <InfoCircledIcon />
          )}
        </Callout.Icon>
        <Callout.Text>{reviewNotice.message}</Callout.Text>
      </Callout.Root>
    );

  const isScheduled = workflowsEnabled && !!workspace?.scheduledPublishAt;
  const needsReview = workflowsEnabled && !!workspace?.requireReview;
  const availableTransitions = workflowsEnabled
    ? (workspace?.availableTransitions ?? [])
    : [];
  // Without workspace data the panel falls back to plain publishing.
  const canPublish = !workspace || workspace.access.publish;

  const handleResolveConflict = (change?: UnpublishedChange) => {
    onOpenChangeHandler(false);
    onResolveConflict?.(change ?? firstConflictedChange);
  };

  const handleViewClick = (change: UnpublishedChange) => {
    onOpenChangeHandler(false);
    onViewClick?.(change);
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

  // Review transitions need their own permissions, not the publish one, so
  // they are offered wherever the server returns them.
  const renderTransitionButtons = (
    transitions: WorkspaceTransition[],
    disabled: boolean,
  ) =>
    transitions.map((transition) => (
      <Button
        key={transition.id}
        size="1"
        variant="soft"
        color="gray"
        disabled={disabled}
        onClick={() => onTransitionStatus?.(transition.id)}
      >
        {transition.label}
      </Button>
    ));

  const renderActions = () => {
    if (isScheduled && workspace) {
      return (
        <>
          {renderTransitionButtons(availableTransitions, isBusy)}
          <Button size="1" variant="solid" disabled>
            Scheduled
          </Button>
          {workspace.access.publish && onCancelSchedule && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <IconButton
                  size="1"
                  variant="soft"
                  disabled={isBusy}
                  aria-label="More publish options"
                >
                  <DotsVerticalIcon />
                </IconButton>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content>
                <DropdownMenu.Item onSelect={() => onCancelSchedule()}>
                  Cancel scheduled publish
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </>
      );
    }

    // Mid-review: the actions are the server-filtered transitions from the
    // current state; the first (lowest-weight) one is primary.
    if (workspace && needsReview && !workspace.statusIsApproved) {
      const [primary, ...secondary] = availableTransitions;
      if (!primary) {
        return (
          <Button size="1" variant="solid" disabled>
            {workspace.statusLabel}
          </Button>
        );
      }
      // An initial-state workspace with nothing in it has nothing to review.
      const noContentToReview = !!workspace.statusIsInitial && !changes?.length;
      return (
        <>
          {renderTransitionButtons(secondary, isBusy || noContentToReview)}
          <Button
            size="1"
            variant="solid"
            disabled={isBusy || noContentToReview}
            onClick={() => onTransitionStatus?.(primary.id)}
          >
            {primary.label}
            <Spinner loading={isTransitioning} />
          </Button>
        </>
      );
    }

    // Displays "Publish now", plus schedule/review options when the workflows
    // module is enabled. Non-publishing users see only review actions (such as
    // returning an approved workspace to draft).
    return (
      <PermissionCheck
        hasPermission="publishChanges"
        denied={renderTransitionButtons(availableTransitions, isBusy)}
      >
        <Button
          className={clsx({
            [styles.buttonBlue]: isPublishing || hasPublished,
          })}
          disabled={
            isBusy || !changes?.length || !canPublish || hasUnresolvedConflicts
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
        {workspace && workflowsEnabled && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <IconButton
                size="1"
                variant="soft"
                disabled={isBusy}
                aria-label="More publish options"
              >
                <ChevronDownIcon />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              <DropdownMenu.Item
                disabled={!canPublish}
                onSelect={() => setScheduleDialogOpen(true)}
              >
                Schedule publish
              </DropdownMenu.Item>
              {availableTransitions.map((transition) => (
                <DropdownMenu.Item
                  key={transition.id}
                  onSelect={() => onTransitionStatus?.(transition.id)}
                >
                  {transition.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
      </PermissionCheck>
    );
  };

  return (
    <>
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
              <Flex align="center" gap="2">
                <Heading as="h3" size="3" weight="medium">
                  {workspace?.label ?? title}
                </Heading>
                {workspace && <WorkspaceStatusBadge workspace={workspace} />}
              </Flex>
              <Box>
                <Popover.Close className={styles.close} aria-label="Close">
                  <Cross2Icon />
                </Popover.Close>
              </Box>
            </Flex>
            <Divider />
            {reviewNotice && !scheduleDialogOpen && (
              <Box px="4" py="3">
                {renderReviewNotice()}
              </Box>
            )}
            {isScheduled && workspace?.scheduledPublishAt && (
              <Box px="4" py="3">
                <Flex align="center" justify="between" gap="2">
                  <Text size="1">
                    Scheduled to publish{' '}
                    {formatScheduledDate(workspace.scheduledPublishAt)}
                  </Text>
                  {workspace.access.publish && onCancelSchedule && (
                    <Button
                      size="1"
                      variant="soft"
                      color="gray"
                      disabled={isBusy}
                      onClick={() => onCancelSchedule()}
                    >
                      Cancel
                    </Button>
                  )}
                </Flex>
              </Box>
            )}
            {workflowsEnabled && workspace?.scheduledPublishError && (
              <Box px="4" py="3">
                <Callout.Root color="red" size="1">
                  <Callout.Icon>
                    <ExclamationTriangleIcon />
                  </Callout.Icon>
                  <Callout.Text>{workspace.scheduledPublishError}</Callout.Text>
                </Callout.Root>
              </Box>
            )}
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
                      onViewClick={onViewClick ? handleViewClick : undefined}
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
              {onReviewAllChanges && (
                <Button
                  size="1"
                  variant="ghost"
                  disabled={isBusy || !reviewableChanges.length}
                  onClick={handleReviewAllChanges}
                >
                  Review all changes
                </Button>
              )}
              {renderActions()}
            </Flex>
          </Box>
        </Popover.Content>
      </Popover.Root>
      <Dialog
        open={scheduleDialogOpen}
        onOpenChange={(open) => {
          setScheduleDialogOpen(open);
          if (!open) {
            handleScheduleChange('');
          }
        }}
        title="Schedule publish"
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Schedule',
          onConfirm: handleScheduleConfirm,
          isConfirmDisabled: !scheduleValue || isScheduleInPast,
          isConfirmLoading: isScheduling,
        }}
      >
        <Flex direction="column" gap="2">
          <Text as="label" size="1" htmlFor="canvas-schedule-publish-at">
            Publish at
          </Text>
          <TextField.Root
            id="canvas-schedule-publish-at"
            data-testid="canvas-schedule-publish-input"
            type="datetime-local"
            min={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
            value={scheduleValue}
            onChange={(event) => handleScheduleChange(event.target.value)}
          />
          {isScheduleInPast && (
            <Text size="1" color="red" role="alert">
              Choose a time in the future.
            </Text>
          )}
          {renderReviewNotice()}
        </Flex>
      </Dialog>
    </>
  );
};

export default PublishReview;
