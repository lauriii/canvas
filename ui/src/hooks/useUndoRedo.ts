import { useCallback } from 'react';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import { flushPendingFormEdits } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import {
  selectRedoItem,
  selectUndoItem,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import {
  isUpdateComponentInProgress,
  UPDATE_COMPONENT_COMPLETE_EVENT,
} from '@/services/preview';
import { isAjaxing } from '@/utils/isAjaxing';

interface UndoRedoState {
  isUndoable: boolean;
  isRedoable: boolean;
  dispatchUndo: () => void;
  dispatchRedo: () => void;
  dispatchClearUndoRedoHistory: () => void;
}

/**
 * Undo and redo callbacks that wait for pending edits, in the order pressed.
 */
const queuedCallbacks: Array<() => void> = [];

/**
 * Runs the queued callbacks once pending edits are in the store.
 *
 * While Drupal AJAX runs, createEnhancedOnChange() holds form edits back until
 * the drupalAjaxStop event, so this waits for that event first. It then
 * flushes pending form edits. Component prop edits are written by an
 * updateComponent PATCH whose response sets the layout model, so while such a
 * PATCH is in flight this waits for UPDATE_COMPONENT_COMPLETE_EVENT, which
 * fires once the response is applied. It does not wait for other layout
 * requests, such as the preview update that undo itself starts.
 *
 * @see createEnhancedOnChange
 * @see endUpdateComponentRequest
 */
const runQueuedCallbacks = () => {
  if (isAjaxing()) {
    document.addEventListener('drupalAjaxStop', runQueuedCallbacks, {
      once: true,
    });
    return;
  }
  flushPendingFormEdits();
  if (isUpdateComponentInProgress()) {
    document.addEventListener(
      UPDATE_COMPONENT_COMPLETE_EVENT,
      runQueuedCallbacks,
      { once: true },
    );
    return;
  }
  const callback = queuedCallbacks.shift();
  try {
    callback?.();
  } finally {
    if (queuedCallbacks.length) {
      runQueuedCallbacks();
    }
  }
};

/**
 * Runs a callback once pending edits are in the store.
 *
 * Callbacks run in the order they were passed, so undo or redo pressed again
 * while an earlier press waits is applied after it. Updates from outside the
 * form, such as from the AI assistant, wait the same way, so they build on the
 * edits and are not overwritten by them.
 *
 * @see updateExistingComponentValues
 */
export const afterPendingEdits = (callback: () => void) => {
  queuedCallbacks.push(callback);
  if (queuedCallbacks.length === 1) {
    runQueuedCallbacks();
  }
};

export function useUndoRedo(): UndoRedoState {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const undoItem = useAppSelector(selectUndoItem);
  const redoItem = useAppSelector(selectRedoItem);

  // Undo and redo first write pending edits and wait for in-flight component
  // prop PATCHes, then read the stacks from the store: the edits can add an
  // undo entry or clear the redo stack.
  const dispatchUndo = useCallback(() => {
    afterPendingEdits(() => {
      const item = selectUndoItem(store.getState());
      if (item) {
        dispatch(UndoRedoActionCreators.undo(item.targetSlice));
      }
    });
  }, [dispatch, store]);

  const dispatchRedo = useCallback(() => {
    afterPendingEdits(() => {
      const item = selectRedoItem(store.getState());
      if (item) {
        dispatch(UndoRedoActionCreators.redo(item.targetSlice));
      }
    });
  }, [dispatch, store]);

  const dispatchClearUndoRedoHistory = useCallback(() => {
    dispatch(UndoRedoActionCreators.clearHistory('layoutModel'));
    dispatch(UndoRedoActionCreators.clearHistory('pageData'));
  }, [dispatch]);

  return {
    isUndoable: undoItem !== undefined,
    isRedoable: redoItem !== undefined,
    dispatchUndo,
    dispatchRedo,
    dispatchClearUndoRedoHistory,
  };
}
