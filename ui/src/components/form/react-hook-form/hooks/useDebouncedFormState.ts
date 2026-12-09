import { useEffect, useRef } from 'react';
import { debounce } from 'lodash';

import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';

import type { DebouncedFunc } from 'lodash';

/**
 * The debounced form state functions that undo and redo flush, in the order
 * they were last called.
 */
const activeDebouncedFormStates = new Set<
  DebouncedFunc<(...args: any[]) => any>
>();

/**
 * Writes form edits that are still waiting for their debounce timeout.
 *
 * Call this before reading state that the edits change, such as the undo and
 * redo stacks. Otherwise undo pressed right after typing reverts an earlier
 * step, and the late write then lands after the undo.
 */
export const flushPendingFormEdits = (): void => {
  // Each pending write holds a snapshot of the whole form, so the most recent
  // call must be written last.
  activeDebouncedFormStates.forEach((debouncedFn) => debouncedFn.flush());
};

/**
 * Returns a stable debounced version of formStateToStore and cancels any
 * pending call on unmount.
 *
 * With flushBeforeUndoRedo, flushPendingFormEdits() writes a pending call at
 * once while the field is mounted. Only use it when the store write is
 * synchronous, such as for page data. Component prop writes send a PATCH, and
 * flushing one before undo would make its response land after the undo.
 *
 * @param formStateToStore - The function to debounce for form state updates
 * @param options - Options for the debounced function.
 * @param options.flushBeforeUndoRedo - Whether undo and redo write a pending call first.
 * @returns The debounced version of the formStateToStore function
 */
export const useDebouncedFormState = (
  formStateToStore: (...args: any[]) => any,
  { flushBeforeUndoRedo = false }: { flushBeforeUndoRedo?: boolean } = {},
) => {
  // Always call the latest version of the callback.
  const callbackRef = useRef(formStateToStore);
  useEffect(() => {
    callbackRef.current = formStateToStore;
  });

  const debouncedFn = useRef(
    debounce(
      (...args: any[]) => callbackRef.current(...args),
      DEBOUNCE_TIMEOUT,
    ),
  ).current;

  const trackedFn = useRef((...args: any[]) => {
    if (flushBeforeUndoRedo) {
      // Move this function to the end of the set, which keeps the set in call
      // order for flushPendingFormEdits().
      activeDebouncedFormStates.delete(debouncedFn);
      activeDebouncedFormStates.add(debouncedFn);
    }
    debouncedFn(...args);
  }).current;

  useEffect(() => {
    return () => {
      activeDebouncedFormStates.delete(debouncedFn);
      // Cancel any pending debounced calls on unmount.
      debouncedFn.cancel();
    };
  }, [debouncedFn]);

  return trackedFn;
};
