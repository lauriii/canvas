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

import type { ReactNode } from 'react';
import type { CodeComponentSlot } from '@/types/CodeComponent';

const DEFAULT_LOCKED_SLOTS_NOTICE = (
  <>
    Changing the name of an existing slot is not allowed when a component is
    added to <b>Components</b> in the Library. Remove slot and create a new one
    instead.
  </>
);

const DEFAULT_HELP_TEXT =
  'Slots allow you to place other components inside of your component.';

const renderDefaultSlotField = (slot: CodeComponentSlot) => (
  <FormPropTypeSlot id={slot.id} example={slot.example} />
);

/**
 * Gets the name field of a slot.
 */
export const getSlotNameField = (slotId: string) =>
  document.getElementById(`slot-name-${slotId}`);

export default function Slots({
  renderSlotField = renderDefaultSlotField,
  nameErrors,
  lockedSlotsNotice = DEFAULT_LOCKED_SLOTS_NOTICE,
  hideLockedNoticeWhenRemoved = false,
  helpText = DEFAULT_HELP_TEXT,
  onAdd,
  addDisabledReason,
}: {
  // The field under the name of each slot. Defaults to its example value.
  renderSlotField?: (slot: CodeComponentSlot) => ReactNode;
  // The error message of each slot name, keyed by slot ID. Defaults to the
  // errors for names that are taken or invalid.
  nameErrors?: ReadonlyMap<string, string>;
  // Explains why existing slots cannot change their name.
  lockedSlotsNotice?: ReactNode;
  // Whether to hide that notice once every locked slot is removed.
  hideLockedNoticeWhenRemoved?: boolean;
  // Explains what slots are, or null to leave it out.
  helpText?: ReactNode | null;
  // Adds a slot. Defaults to adding an empty slot.
  onAdd?: () => void;
  // Disables adding slots, and explains why.
  addDisabledReason?: string;
} = {}) {
  const dispatch = useAppDispatch();
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const componentStatus = useAppSelector(selectCodeComponentProperty('status'));
  const initialSlotIds = useAppSelector(selectInitialSlotIds);

  // Memoized Set of slot IDs that need to be disabled from editing name.
  const disabledSlotIds = useMemo(() => {
    if (!componentStatus) return new Set<string>();
    return new Set(initialSlotIds);
  }, [componentStatus, initialSlotIds]);

  const slotNameErrors = useMemo(
    () =>
      nameErrors ??
      getPropNameErrors(
        slots,
        undefined,
        undefined,
        undefined,
        DUPLICATE_SLOT_NAME_MESSAGE,
      ),
    [nameErrors, slots],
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
          error={slotNameErrors.get(slot.id)}
        />
      </Box>
      {renderSlotField(slot)}
    </Flex>
  );

  return (
    <>
      {helpText !== null && (
        <Box flexGrow="1" pt="4" maxWidth="500px" mx="auto">
          <Callout.Root size="1" variant="surface" color="gray">
            <Callout.Icon>
              <QuestionMarkCircledIcon />
            </Callout.Icon>
            <Callout.Text>{helpText}</Callout.Text>
          </Callout.Root>
        </Box>
      )}
      {/* Show a callout to inform the user the slot name is locked if there
       are any slot ids disabled from editing. */}
      {(hideLockedNoticeWhenRemoved
        ? slots.some((slot) => disabledSlotIds.has(slot.id))
        : disabledSlotIds.size > 0) && (
        <Box flexGrow="1" pt="4" maxWidth="500px" mx="auto">
          <Callout.Root size="1" variant="surface">
            <Callout.Icon>
              <InfoCircledIcon />
            </Callout.Icon>
            <Callout.Text>{lockedSlotsNotice}</Callout.Text>
          </Callout.Root>
        </Box>
      )}
      <SortableList
        items={slots}
        onAdd={onAdd ?? handleAddSlot}
        onReorder={handleReorder}
        onRemove={handleRemoveSlot}
        renderContent={renderSlotContent}
        getItemId={(item) => item.id}
        addDisabledReason={addDisabledReason}
        data-testid="slot"
        moveAriaLabel="Move slot"
        removeAriaLabel="Remove slot"
      />
    </>
  );
}
