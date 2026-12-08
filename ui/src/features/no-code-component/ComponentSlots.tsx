import { useMemo } from 'react';

import { useAppSelector } from '@/app/hooks';
import { selectCodeComponentProperty } from '@/features/code-editor/codeEditorSlice';
import Slots from '@/features/code-editor/component-data/Slots';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import ComponentSlotField from '@/features/no-code-component/ComponentSlotField';
import { useComponentSlotContentWarning } from '@/features/no-code-component/componentSlotWarning';
import { getComponentSlotTargets } from '@/features/no-code-component/noCodeComponent';
import useAddComponentSlot from '@/features/no-code-component/useAddComponentSlot';
import useSlotLocations from '@/features/no-code-component/useSlotLocations';

import type React from 'react';
import type { CodeComponentSlot } from '@/types/CodeComponent';

const renderSlotField = (slot: CodeComponentSlot) => (
  <ComponentSlotField slot={slot} />
);

/**
 * Pattern editor: the slots of a no-code component, edited with the code
 * editor's slots UI. Each slot uses an empty slot in the pattern's tree.
 *
 * Add adds a slot that uses the first available slot in tree order, named
 * after it.
 *
 * @see useNoCodeComponentSync
 */
const ComponentSlots: React.FC<{
  // The error message of each slot name, keyed by slot ID.
  nameErrors: ReadonlyMap<string, string>;
}> = ({ nameErrors }) => {
  const layout = useAppSelector(selectLayout);
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const addComponentSlot = useAddComponentSlot();
  const locations = useSlotLocations();
  const available = useMemo(
    () => getComponentSlotTargets(layout, slots),
    [layout, slots],
  );
  const targets = useMemo(
    () => slots.flatMap(({ target }) => (target ? [target] : [])),
    [slots],
  );
  useComponentSlotContentWarning(layout, targets);

  const handleAdd = () => {
    const [target] = available;
    if (!target) {
      return;
    }
    addComponentSlot(target, locations?.get(target)?.slotTitle ?? 'Slot');
  };

  return (
    <Slots
      renderSlotField={renderSlotField}
      nameErrors={nameErrors}
      lockedSlotsNotice="Published slots keep their name, because pages use them. Removing a slot clears its content on every page."
      hideLockedNoticeWhenRemoved
      // The section heading's tooltip explains slots.
      helpText={null}
      onAdd={handleAdd}
      addDisabledReason={
        available.length
          ? undefined
          : "Empty a slot of a component inside this one to use it here. Grid slots can't be used."
      }
    />
  );
};

export default ComponentSlots;
