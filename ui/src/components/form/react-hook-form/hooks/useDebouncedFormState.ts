import { useEffect, useRef } from 'react';
import { debounce } from 'lodash';

import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';

import type { DebouncedFunc } from 'lodash';

/**
 * The debounced form state functions of all mounted form fields.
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
  activeDebouncedFormStates.forEach((debouncedFn) => debouncedFn.flush());
};

/**
 * Returns a stable debounced version of formStateToStore and cancels any
 * pending call on unmount.
 *
 * While mounted, flushPendingFormEdits() can write a pending call at once.
 *
 * @param formStateToStore - The function to debounce for form state updates
 * @returns The debounced version of the formStateToStore function
 */
export const useDebouncedFormState = (
  formStateToStore: (...args: any[]) => any,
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

  useEffect(() => {
    activeDebouncedFormStates.add(debouncedFn);
    return () => {
      activeDebouncedFormStates.delete(debouncedFn);
      // Cancel any pending debounced calls on unmount.
      debouncedFn.cancel();
    };
  }, [debouncedFn]);

  return debouncedFn;
};
