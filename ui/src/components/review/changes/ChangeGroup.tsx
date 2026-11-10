import { kebabCase } from 'lodash';
import { Box, Flex, Text } from '@radix-ui/themes';

import { getGroupLabel } from '../utils';
import ChangeRow from './ChangeRow';

import type { UnpublishedChange } from '@/types/Review';

import styles from './ChangeGroup.module.css';

interface ChangeGroupProps {
  entityType: string;
  changes: UnpublishedChange[];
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

const ChangeGroup = ({
  entityType,
  changes,
  isBusy,
  onDiscardClick,
  onViewClick,
  isViewChangeAvailable,
  onResolveConflict,
  pageStatusMap,
}: ChangeGroupProps) => {
  const groupLabel = getGroupLabel(entityType);

  return (
    <Box data-testid="pending-change-group">
      <Text as="label" size="1">
        <Flex as="div" direction="row" align="center" gap="2" mb="2">
          {groupLabel}
        </Flex>
      </Text>
      <ul className={styles.changeList}>
        {changes.map((change: UnpublishedChange) => (
          <ChangeRow
            key={`${kebabCase(change.label + change.updated)}`}
            change={change}
            isBusy={isBusy}
            onDiscardClick={onDiscardClick}
            onViewClick={onViewClick}
            isViewChangeAvailable={isViewChangeAvailable}
            onResolveConflict={onResolveConflict}
            pageStatusMap={pageStatusMap}
          />
        ))}
      </ul>
    </Box>
  );
};

export default ChangeGroup;
