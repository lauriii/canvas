import { useAppSelector } from '@/app/hooks';
import { findExposedSlotEntry } from '@/features/layout/exposedSlots';
import { selectNoCodeComponent } from '@/features/layout/layoutModelSlice';
import useIsNoCodeComponentContext from '@/features/no-code-component/useIsNoCodeComponentContext';

import type {
  ComponentNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';

/**
 * Synced pattern editor: the slot of the no-code component that uses a slot
 * in the tree, if one does.
 *
 * Its label names the slot everywhere the editor shows it, such as in Layers,
 * the preview, and the slot menus.
 *
 * @returns The machine name and definition of the component slot, which has
 *   the shape of an exposed slot, or NULL.
 */
const useComponentSlotEntry = (
  slot: SlotNode,
  parentComponent: ComponentNode | null | undefined,
) => {
  const isNoCodeComponentContext = useIsNoCodeComponentContext();
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  return isNoCodeComponentContext && parentComponent
    ? findExposedSlotEntry(
        noCodeComponent?.slots,
        parentComponent.uuid,
        slot.name,
      )
    : null;
};

export default useComponentSlotEntry;
