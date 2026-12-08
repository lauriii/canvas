import { useMemo } from 'react';
import { Flex, Select, Text } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectCodeComponentProperty,
  updateSlot,
} from '@/features/code-editor/codeEditorSlice';
import {
  Divider,
  FormElement,
  Label,
} from '@/features/code-editor/component-data/FormElement';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import { COMPONENT_SLOT_EMPTY_MESSAGE } from '@/features/no-code-component/componentSlotWarning';
import {
  formatSlotLocation,
  getComponentSlotTargets,
  isComponentSlotFilled,
} from '@/features/no-code-component/noCodeComponent';
import useSlotLocations from '@/features/no-code-component/useSlotLocations';
import {
  setHoveredComponent,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';

import type React from 'react';
import type { CodeComponentSlot } from '@/types/CodeComponent';

/**
 * Highlights a slot in the preview while its field or option is hovered.
 */
const useSlotHighlight = (slotId: string | undefined) => {
  const dispatch = useAppDispatch();
  return {
    onMouseEnter: () => {
      if (slotId) {
        dispatch(setHoveredComponent(slotId));
      }
    },
    onMouseLeave: () => dispatch(unsetHoveredComponent()),
  };
};

const TargetOption: React.FC<{ id: string; label: string }> = ({
  id,
  label,
}) => {
  const highlight = useSlotHighlight(id);
  return (
    <Select.Item value={id} {...highlight}>
      {label}
    </Select.Item>
  );
};

/**
 * Pattern editor: the field of a slot of the no-code component that picks the
 * empty slot in the pattern's tree that it uses.
 *
 * It replaces the example value field of code component slots.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
 */
const ComponentSlotField: React.FC<{ slot: CodeComponentSlot }> = ({
  slot,
}) => {
  const dispatch = useAppDispatch();
  const layout = useAppSelector(selectLayout);
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const locations = useSlotLocations();
  const highlight = useSlotHighlight(slot.target);
  const targets = useMemo(
    () => getComponentSlotTargets(layout, slots, slot.id),
    [layout, slots, slot.id],
  );
  const getLabel = (id: string) => {
    const location = locations?.get(id);
    return location ? formatSlotLocation(location) : id;
  };
  const isFilled = !!slot.target && isComponentSlotFilled(layout, slot.target);

  return (
    <Flex direction="column" gap="4" flexGrow="1" {...highlight}>
      <Divider />
      <FormElement>
        <Label htmlFor={`slot-target-${slot.id}`}>Uses</Label>
        <Select.Root
          // A slot that is no longer in the tree shows the placeholder.
          value={
            slot.target && targets.includes(slot.target) ? slot.target : ''
          }
          size="1"
          onValueChange={(target) =>
            dispatch(updateSlot({ id: slot.id, updates: { target } }))
          }
        >
          <Select.Trigger
            id={`slot-target-${slot.id}`}
            placeholder="Choose a slot"
          />
          <Select.Content>
            {targets.map((id) => (
              <TargetOption key={id} id={id} label={getLabel(id)} />
            ))}
          </Select.Content>
        </Select.Root>
        {isFilled && (
          <Text
            size="1"
            color="amber"
            data-testid={`canvas-component-slot-not-empty-${slot.id}`}
          >
            {COMPONENT_SLOT_EMPTY_MESSAGE}
          </Text>
        )}
      </FormElement>
    </Flex>
  );
};

export default ComponentSlotField;
