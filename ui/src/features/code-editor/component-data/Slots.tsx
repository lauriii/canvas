import { useMemo } from 'react';
import {
  InfoCircledIcon,
  QuestionMarkCircledIcon,
} from '@radix-ui/react-icons';
import { Box, Callout, Flex } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  addSlot,
  removeSlot,
  reorderSlots,
  selectCodeComponentProperty,
  selectInitialSlotIds,
  updateSlot,
} from '@/features/code-editor/codeEditorSlice';
import FormPropTypeSlot from '@/features/code-editor/component-data/forms/FormPropTypeSlot';
import NameField from '@/features/code-editor/component-data/NameField';
import SortableList from '@/features/code-editor/component-data/SortableList';
import {
  DUPLICATE_SLOT_NAME_MESSAGE,
  getPropNameErrors,
} from '@/features/code-editor/utils/utils';

import type { CodeComponentSlot } from '@/types/CodeComponent';

export default function Slots() {
  const dispatch = useAppDispatch();
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const componentStatus = useAppSelector(selectCodeComponentProperty('status'));
  const initialSlotIds = useAppSelector(selectInitialSlotIds);

  // Memoized Set of slot IDs that need to be disabled from editing name.
  const disabledSlotIds = useMemo(() => {
    if (!componentStatus) return new Set<string>();
    return new Set(initialSlotIds);
  }, [componentStatus, initialSlotIds]);

  const nameErrors = useMemo(
    () =>
      getPropNameErrors(
        slots,
        undefined,
        undefined,
        undefined,
        DUPLICATE_SLOT_NAME_MESSAGE,
      ),
    [slots],
  );

  const handleAddSlot = () => {
    dispatch(addSlot());
  };

  const handleRemoveSlot = (slotId: string) => {
    dispatch(removeSlot({ slotId }));
  };

  const handleReorder = (oldIndex: number, newIndex: number) => {
    dispatch(reorderSlots({ oldIndex, newIndex }));
  };

  const renderSlotContent = (slot: CodeComponentSlot) => (
    <Flex direction="column" flexGrow="1">
      <Box mb="4" width="100%" flexShrink="0" flexGrow="1">
        <NameField
          id={`slot-name-${slot.id}`}
          errorId={`slot-name-error-${slot.id}`}
          label="Slot name"
          value={slot.name}
          onChange={(name) =>
            dispatch(updateSlot({ id: slot.id, updates: { name } }))
          }
          disabled={disabledSlotIds.has(slot.id)}
          error={nameErrors.get(slot.id)}
        />
      </Box>
      <FormPropTypeSlot id={slot.id} example={slot.example} />
    </Flex>
  );

  return (
    <>
      <Box flexGrow="1" pt="4" maxWidth="500px" mx="auto">
        <Callout.Root size="1" variant="surface" color="gray">
          <Callout.Icon>
            <QuestionMarkCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            Slots allow you to place other components inside of your component.
          </Callout.Text>
        </Callout.Root>
      </Box>
      {/* Show a callout to inform the user the slot name is locked if there
       are any slot ids disabled from editing. */}
      {disabledSlotIds.size > 0 && (
        <Box flexGrow="1" pt="4" maxWidth="500px" mx="auto">
          <Callout.Root size="1" variant="surface">
            <Callout.Icon>
              <InfoCircledIcon />
            </Callout.Icon>
            <Callout.Text>
              Changing the name of an existing slot is not allowed when a
              component is added to <b>Components</b> in the Library. Remove
              slot and create a new one instead.
            </Callout.Text>
          </Callout.Root>
        </Box>
      )}
      <SortableList
        items={slots}
        onAdd={handleAddSlot}
        onReorder={handleReorder}
        onRemove={handleRemoveSlot}
        renderContent={renderSlotContent}
        getItemId={(item) => item.id}
        data-testid="slot"
        moveAriaLabel="Move slot"
        removeAriaLabel="Remove slot"
      />
    </>
  );
}
