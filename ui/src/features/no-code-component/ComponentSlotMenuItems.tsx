import { useParams } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { UnifiedMenu, useKeepFocusOnClose } from '@/components/UnifiedMenu';
import {
  removeSlot,
  selectCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import { getComponentSlotBlocker } from '@/features/no-code-component/noCodeComponent';
import useAddComponentSlot from '@/features/no-code-component/useAddComponentSlot';
import { clearSelection } from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useGetComponentName from '@/hooks/useGetComponentName';

import type React from 'react';
import type {
  ComponentNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';
import type { PropFocusState } from '@/features/no-code-component/noCodeComponent';

/**
 * Component editor: the actions of a slot in a synced pattern's tree, which can
 * become a slot of the no-code component.
 *
 * They change the slots in the Component panel's slots UI, like its Add and
 * Remove buttons. Using a slot adds a slot of the component named after it,
 * and shows that slot's name in the Component panel, where it is edited.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
 */
const ComponentSlotMenuItems: React.FC<{
  slot: SlotNode;
  parentComponent: ComponentNode;
}> = ({ slot, parentComponent }) => {
  const dispatch = useAppDispatch();
  const { navigateToNoCodeComponentEditor } = useEditorNavigation();
  const { patternId } = useParams();
  // The Component panel loads the slots into the code editor slice with the
  // status that locks published slots.
  const isLoaded = useAppSelector(selectCodeComponentProperty('status'));
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const addComponentSlot = useAddComponentSlot();
  const keepFocusOnClose = useKeepFocusOnClose();
  const slotTitle = useGetComponentName(slot, parentComponent);
  const componentUuid = parentComponent.uuid;
  const slotName = slot.name;

  if (!isLoaded) {
    return null;
  }

  const componentSlot = slots.find(({ target }) => target === slot.id);
  const blocker = componentSlot
    ? null
    : getComponentSlotBlocker(slot, parentComponent);

  // Shows the Component panel, which focuses the name of the slot.
  const showSlot = (slotId: string) => {
    keepFocusOnClose();
    dispatch(clearSelection());
    const state: PropFocusState = { focusSlotId: slotId };
    navigateToNoCodeComponentEditor(patternId, { state });
  };

  if (!componentSlot) {
    return (
      <UnifiedMenu.Item
        disabled={!!blocker}
        data-testid={`canvas-component-slot-add-${componentUuid}/${slotName}`}
        onClick={() => showSlot(addComponentSlot(slot.id, slotTitle))}
      >
        {blocker === 'notEmpty'
          ? 'Use as component slot (slot must be empty)'
          : blocker === 'grid'
            ? 'Use as component slot (not available for grids)'
            : 'Use as component slot'}
      </UnifiedMenu.Item>
    );
  }

  return (
    <>
      <UnifiedMenu.Item onClick={() => showSlot(componentSlot.id)}>
        Edit component slot
      </UnifiedMenu.Item>
      <UnifiedMenu.Separator />
      <UnifiedMenu.Item
        data-testid={`canvas-component-slot-remove-${componentUuid}/${slotName}`}
        onClick={() => dispatch(removeSlot({ slotId: componentSlot.id }))}
      >
        Remove component slot
      </UnifiedMenu.Item>
    </>
  );
};

export default ComponentSlotMenuItems;
