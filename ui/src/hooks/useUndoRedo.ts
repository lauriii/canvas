import { useCallback } from 'react';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import { flushPendingFormEdits } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import {
  selectRedoItem,
  selectUndoItem,
  UndoRedoActionCreators,
} from '@/features/ui/uiSlice';
import { isAjaxing } from '@/utils/isAjaxing';

interface UndoRedoState {
  isUndoable: boolean;
  isRedoable: boolean;
  dispatchUndo: () => void;
  dispatchRedo: () => void;
  dispatchClearUndoRedoHistory: () => void;
}

/**
 * Runs a callback once pending form edits are in the store.
 *
 * While Drupal AJAX runs, createEnhancedOnChange() holds form edits back until
 * the drupalAjaxStop event, so the callback waits for that event too.
 *
 * @see createEnhancedOnChange
 */
const afterPendingFormEdits = (callback: () => void) => {
  const flushAndRun = () => {
    flushPendingFormEdits();
    callback();
  };
  if (isAjaxing()) {
    document.addEventListener('drupalAjaxStop', flushAndRun, { once: true });
    return;
  }
  flushAndRun();
};

export function useUndoRedo(): UndoRedoState {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const undoItem = useAppSelector(selectUndoItem);
  const redoItem = useAppSelector(selectRedoItem);

  // Undo and redo first write pending form edits, then read the stacks from
  // the store: the edits can add an undo entry or clear the redo stack.
  const dispatchUndo = useCallback(() => {
    afterPendingFormEdits(() => {
      const item = selectUndoItem(store.getState());
      if (item) {
        dispatch(UndoRedoActionCreators.undo(item.targetSlice));
      }
    });
  }, [dispatch, store]);

  const dispatchRedo = useCallback(() => {
    afterPendingFormEdits(() => {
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
