import { v4 as uuidv4 } from 'uuid';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  addSlot,
  selectCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import {
  getNewComponentSlotLabel,
  getPropMachineNames,
} from '@/features/no-code-component/noCodeComponent';
import usePublishedNoCodeComponent from '@/features/no-code-component/usePublishedNoCodeComponent';

/**
 * Adds a slot of the no-code component to the slots UI.
 *
 * The slot is named after the title of the slot in the pattern's tree that it
 * uses, numbered when a prop or slot in the props and slots UI has that name,
 * or the published component removed a slot with it.
 *
 * @returns A function that adds a slot that uses the given slot in the tree,
 *   and returns the ID of the new slot.
 */
const useAddComponentSlot = (): ((
  target: string,
  slotTitle: string,
) => string) => {
  const dispatch = useAppDispatch();
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const props = useAppSelector(selectCodeComponentProperty('props'));
  const retiredNames = usePublishedNoCodeComponent()?.retiredNames?.slots;

  return (target, slotTitle) => {
    const id = uuidv4();
    const name = getNewComponentSlotLabel(slotTitle, [
      ...getPropMachineNames(slots).values(),
      ...getPropMachineNames(props).values(),
      ...(retiredNames ?? []),
    ]);
    dispatch(addSlot({ id, name, target }));
    return id;
  };
};

export default useAddComponentSlot;
