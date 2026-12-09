import { useEffect, useRef } from 'react';
import { debounce } from 'lodash';

import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';

/**
 * A form edit that is waiting to be written, such as a debounced store write.
 */
export interface PendingFormEdit {
  // Writes the edit at once. It does nothing if nothing is pending.
  flush: () => void;
}

/**
 * The pending form edits that undo and redo flush, in the order they were
 * last tracked.
 */
const pendingFormEdits = new Set<PendingFormEdit>();

/**
 * Adds a form edit for flushPendingFormEdits() to write.
 *
 * Call this each time the edit changes. It moves the edit to the end of the
 * flush order, which keeps the order in which edits were made.
 */
export const trackPendingFormEdit = (edit: PendingFormEdit): void => {
  pendingFormEdits.delete(edit);
  pendingFormEdits.add(edit);
};

/**
 * Removes a form edit that was written or cancelled.
 */
export const forgetPendingFormEdit = (edit: PendingFormEdit): void => {
  pendingFormEdits.delete(edit);
};

/**
 * Writes form edits that are still waiting, such as for a debounce timeout.
 *
 * Call this before reading state that the edits change, such as the undo and
 * redo stacks. Otherwise undo pressed right after typing reverts an earlier
 * step, and the late write then lands after the undo. A component prop write
 * sends a PATCH, so undo and redo also wait for its response.
 *
 * @see useUndoRedo
 */
export const flushPendingFormEdits = (): void => {
  // Edits are written in the order they were made, so their undo steps keep
  // that order. An edit tracked while flushing, such as a component's
  // background preview update, is flushed too.
  pendingFormEdits.forEach((edit) => edit.flush());
};

/**
 * Returns a stable debounced version of formStateToStore and cancels any
 * pending call on unmount.
 *
 * flushPendingFormEdits() writes a pending call at once while the field is
 * mounted. The returned function's cancel() drops a pending call, such as
 * when an external update replaces the field's value.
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

  const trackedFn = useRef(
    Object.assign(
      (...args: any[]) => {
        trackPendingFormEdit(debouncedFn);
        debouncedFn(...args);
      },
      {
        cancel: () => {
          forgetPendingFormEdit(debouncedFn);
          debouncedFn.cancel();
        },
      },
    ),
  ).current;

  // Cancel any pending debounced calls on unmount.
  useEffect(() => trackedFn.cancel, [trackedFn]);

  return trackedFn;
};
