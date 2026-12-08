import { kebabCase } from 'lodash';
import { Box, Checkbox, Flex, Text } from '@radix-ui/themes';

import { getGroupLabel } from '../utils';
import ChangeRow from './ChangeRow';
import useChangesSelection from './useChangesSelection';

import type { UnpublishedChange } from '@/types/Review';

import styles from './ChangeGroup.module.css';

interface ChangeGroupProps {
  entityType: string;
  changes: UnpublishedChange[];
  isBusy: boolean;
  selectedChanges: UnpublishedChange[];
  setSelectedChanges: (changes: UnpublishedChange[]) => void;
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
  selectedChanges,
  setSelectedChanges,
  onDiscardClick,
  onViewClick,
  isViewChangeAvailable,
  onResolveConflict,
  pageStatusMap,
}: ChangeGroupProps) => {
  const {
    selectableChanges,
    isSelected: isGroupSelected,
    toggle: handleGroupSelection,
  } = useChangesSelection(changes, selectedChanges, setSelectedChanges);

  const groupLabel = getGroupLabel(entityType);

  return (
    <Box data-testid="pending-change-group">
      <Text as="label" size="1">
        <Flex as="div" direction="row" align="center" gap="2" mb="2">
          <Checkbox
            size="1"
            disabled={isBusy || selectableChanges.length === 0}
            checked={isGroupSelected}
            onCheckedChange={handleGroupSelection}
            aria-label={`Select all changes in ${groupLabel}`}
          />
          {groupLabel}
        </Flex>
      </Text>
      <ul className={styles.changeList}>
        {changes.map((change: UnpublishedChange) => (
          <ChangeRow
            key={`${kebabCase(change.label + change.updated)}`}
            change={change}
            isBusy={isBusy}
            selectedChanges={selectedChanges}
            setSelectedChanges={setSelectedChanges}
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
