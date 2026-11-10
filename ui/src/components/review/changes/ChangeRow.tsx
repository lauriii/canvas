import { useMemo } from 'react';
import {
  ClockIcon,
  DotsVerticalIcon,
  ExclamationTriangleIcon,
} from '@radix-ui/react-icons';
import {
  Avatar,
  Badge,
  Box,
  DropdownMenu,
  Flex,
  IconButton,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import { isConflictUxEnabled } from '@/features/conflict/conflictUtils';

import { getAvatarInitialColor, getChangeLabel, getTimeAgo } from '../utils';
import ChangeIcon from './ChangeIcon';

import type { UnpublishedChange } from '@/types/Review';

import styles from './ChangeRow.module.css';

interface ChangeRowProps {
  change: UnpublishedChange;
  isBusy: boolean;
  onDiscardClick: (change: UnpublishedChange) => void;
  onViewClick?: (change: UnpublishedChange) => void;
  isViewChangeAvailable?: (change: UnpublishedChange) => boolean;
  onResolveConflict?: (change: UnpublishedChange) => void;
  pageStatusMap?: Record<
    string,
    { status: boolean; isNew?: boolean; hasUnsavedStatusChange?: boolean }
  >;
}

const ChangeRow = ({
  change,
  isBusy = false,
  onDiscardClick,
  onViewClick,
  isViewChangeAvailable,
  onResolveConflict,
  pageStatusMap,
}: ChangeRowProps) => {
  const changeLabel = getChangeLabel(change);
  const initial = change.owner.name.trim().charAt(0).toUpperCase();
  const avatarColor = getAvatarInitialColor(change.owner.id);
  const date = new Date(change.updated * 1000);
  const conflictUxEnabled = isConflictUxEnabled();
  const hasConflict = conflictUxEnabled && !!change.hasConflict;
  const canViewChange =
    conflictUxEnabled &&
    !!onViewClick &&
    !hasConflict &&
    (isViewChangeAvailable ? isViewChangeAvailable(change) : true);
  const color = hasConflict ? 'red' : undefined;
  const weight = 'regular';

  // Check if this page is unpublished
  const { isUnpublished, willBeUnpublished } = useMemo(() => {
    if (change.entity_type !== 'canvas_page' || !pageStatusMap) {
      return { isUnpublished: false, willBeUnpublished: false };
    }
    const pageStatus = pageStatusMap[String(change.entity_id)];
    if (!pageStatus) {
      return { isUnpublished: false, willBeUnpublished: false };
    }
    // Determine unpublished status:
    // - Unpublish: unpublished with unsaved status change
    // - Unpublished: unpublished and not new (draft) and no unsaved changes
    // @todo Workspaces MR 9: keep the "Draft" badge (`isNew`) for a page that has no published Live copy, such as one created in a workspace. https://git.drupalcode.org/project/canvas/-/work_items/3592231
    const isUnpublished =
      !pageStatus.status &&
      !pageStatus.isNew &&
      !pageStatus.hasUnsavedStatusChange;
    const willBeUnpublished =
      !pageStatus.status &&
      !pageStatus.isNew &&
      pageStatus.hasUnsavedStatusChange;
    return { isUnpublished, willBeUnpublished };
  }, [change.entity_type, change.entity_id, pageStatusMap]);

  return (
    <li className={styles.changeRow} data-testid="pending-change-row">
      <Flex as="div" direction="row" align="start" justify="between" gap="4">
        <Text as="label" color={color} weight={weight} size="1">
          <Flex as="div" direction="row" align="start" gap="2" pt="1">
            <Flex height="16px" align="center">
              {hasConflict ? (
                <Tooltip content="This change has a conflict">
                  <ExclamationTriangleIcon
                    className={styles.conflictIcon}
                    data-testid="change-conflict-icon"
                  />
                </Tooltip>
              ) : (
                <ChangeIcon
                  entityType={change.entity_type}
                  entityId={change.entity_id}
                />
              )}
            </Flex>
            {changeLabel}
          </Flex>
        </Text>
        <Flex
          as="div"
          direction="row"
          align="start"
          gap="2"
          className={styles.changeRowRight}
        >
          {(isUnpublished || willBeUnpublished) && (
            <Box pt="1">
              <Tooltip
                content={
                  willBeUnpublished ? 'Applies on next publish' : undefined
                }
              >
                <Badge
                  size="1"
                  variant="solid"
                  color="gray"
                  style={{
                    fontSize: '11px',
                    height: '16px',
                    lineHeight: '16px',
                    padding: '0 4px',
                  }}
                >
                  {willBeUnpublished ? (
                    <Flex align="center" gap="1">
                      <ClockIcon width="11" height="11" />
                      Unpublish
                    </Flex>
                  ) : (
                    'Unpublished'
                  )}
                </Badge>
              </Tooltip>
            </Box>
          )}
          <Box pt="1">
            <Tooltip content={date.toLocaleString()}>
              <Text className={styles.time} size="1" wrap="nowrap">
                {getTimeAgo(change.updated)}
              </Text>
            </Tooltip>
          </Box>
          <Tooltip content={`By ${change.owner.name}`}>
            <Avatar
              highContrast
              size="1"
              fallback={initial}
              className={styles.avatar}
              {...(change.owner.avatar
                ? { src: change.owner.avatar }
                : {
                    style: {
                      border: `1px solid var(--${avatarColor}-11)`,
                    },
                    color: avatarColor,
                  })}
            />
          </Tooltip>
          <Box pt="1">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <IconButton disabled={isBusy} aria-label="More options">
                  <DotsVerticalIcon />
                </IconButton>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content>
                {conflictUxEnabled && hasConflict && onResolveConflict && (
                  <DropdownMenu.Item
                    onSelect={() => onResolveConflict?.(change)}
                  >
                    Resolve conflict
                  </DropdownMenu.Item>
                )}
                {canViewChange && (
                  <DropdownMenu.Item onSelect={() => onViewClick?.(change)}>
                    Review changes
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item onSelect={() => onDiscardClick(change)}>
                  Discard changes
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Box>
        </Flex>
      </Flex>
    </li>
  );
};

export default ChangeRow;
