import { useCallback } from 'react';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import { flushPendingFormEdits } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import {
  selectRedoItem,
  selectUndoItem,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import { getCanvasSettings } from '@/utils/drupal-globals';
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
 * flushes pending form edits. Component prop edits are written by a PATCH
 * whose response sets the layout model, so while a layout request is in
 * progress this waits for the canvasLayoutRequestComplete event. That event
 * fires before the response is dispatched, so this also waits one microtask.
 *
 * @see createEnhancedOnChange
 * @see popCanvasLayoutRequest
 */
const runQueuedCallbacks = () => {
  if (isAjaxing()) {
    document.addEventListener('drupalAjaxStop', runQueuedCallbacks, {
      once: true,
    });
    return;
  }
  flushPendingFormEdits();
  if (getCanvasSettings()?.canvasLayoutRequestInProgress?.length) {
    document.addEventListener(
      'canvasLayoutRequestComplete',
      () => queueMicrotask(runQueuedCallbacks),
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
 * while an earlier press waits is applied after it.
 */
const afterPendingEdits = (callback: () => void) => {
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

  // Undo and redo first write pending edits and wait for in-flight layout
  // requests, then read the stacks from the store: the edits can add an undo
  // entry or clear the redo stack.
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
