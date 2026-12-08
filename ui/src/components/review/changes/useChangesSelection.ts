import { useCallback, useMemo } from 'react';

import { isConflictUxEnabled } from '@/features/conflict/conflictUtils';

import type { UnpublishedChange } from '@/types/Review';

/**
 * Selects a set of changes at once, e.g. a group or a review section.
 *
 * Conflicted changes can't be selected while the conflict UX is enabled.
 *
 * @returns
 *   - selectableChanges: the changes that can be selected;
 *   - isSelected: true, false or 'indeterminate', for a checkbox;
 *   - toggle: selects the remaining changes, or deselects all of them.
 */
const useChangesSelection = (
  changes: UnpublishedChange[],
  selectedChanges: UnpublishedChange[],
  setSelectedChanges: (changes: UnpublishedChange[]) => void,
) => {
  const conflictUxEnabled = isConflictUxEnabled();
  const selectableChanges = useMemo(
    () =>
      conflictUxEnabled
        ? changes.filter((change) => !change.hasConflict)
        : changes,
    [changes, conflictUxEnabled],
  );

  const isSelected = useMemo((): boolean | 'indeterminate' => {
    if (!selectableChanges.length) {
      return false;
    }

    const selectionCount = selectableChanges.filter((change) =>
      selectedChanges.some((selected) => selected.pointer === change.pointer),
    ).length;

    if (selectionCount === 0) return false;
    if (selectionCount < selectableChanges.length) return 'indeterminate';
    return true;
  }, [selectableChanges, selectedChanges]);

  const toggle = useCallback(() => {
    const pointers = selectableChanges.map((change) => change.pointer);
    // If all are selected, deselect them.
    if (isSelected === true) {
      setSelectedChanges(
        selectedChanges.filter((change) => !pointers.includes(change.pointer)),
      );
      return;
    }
    // Otherwise, select the remaining ones.
    setSelectedChanges([
      ...selectedChanges,
      ...selectableChanges.filter(
        (change) =>
          !selectedChanges.some(
            (selected) => selected.pointer === change.pointer,
          ),
      ),
    ]);
  }, [isSelected, selectableChanges, selectedChanges, setSelectedChanges]);

  return { selectableChanges, isSelected, toggle };
};

export default useChangesSelection;
