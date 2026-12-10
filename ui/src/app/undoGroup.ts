/**
 * Undo groups: layoutModel changes that share a group form one undo step.
 *
 * A layoutModel action joins a group in one of three ways, in this order:
 * - `meta.undoGroup` set by its dispatcher, for example an action dispatched
 *   after an asynchronous request that started inside a group.
 * - runInUndoGroup(), for every action dispatched synchronously inside it.
 * - styleUndoGroup(), for rapid changes to the same style.
 *
 * @see app/store.ts undoRedoActionIdMiddleware
 */
import { setComponentStyles } from '@/features/layout/layoutModelSlice';

import type { Action } from '@reduxjs/toolkit';
import type { SetComponentStylesPayload } from '@/features/layout/layoutModelSlice';

/** The action meta that carries an undo group. */
export interface UndoGroupMeta {
  undoGroup?: string;
}

/** Changes to the same style on the same instance within this time merge. */
export const STYLE_UNDO_MERGE_MS = 800;

let last: { key: string; at: number; group: string } | null = null;
let sequence = 0;
let activeGroup: string | null = null;

/**
 * Runs a function with an active undo group.
 *
 * Every layoutModel action dispatched synchronously inside `fn` joins the
 * group. Actions dispatched later, for example after an `await`, do not; pass
 * the group in their `meta.undoGroup` instead.
 *
 * @param group - The undo group, unique to one undo step.
 * @param fn - The function that dispatches the actions.
 *
 * @returns The return value of `fn`.
 */
export function runInUndoGroup<T>(group: string, fn: () => T): T {
  const previous = activeGroup;
  activeGroup = group;
  try {
    return fn();
  } finally {
    activeGroup = previous;
  }
}

/**
 * Returns the undo group of the runInUndoGroup() call in progress, if any.
 */
export function currentUndoGroup(): string | null {
  return activeGroup;
}

/**
 * Decides whether a style change merges into the previous undo step.
 *
 * Returns the redux-undo group for the action, and whether it merges with the
 * previous one, so the undo stack in the ui slice skips it too.
 *
 * @param action - The action about to be dispatched.
 * @param historyGroup - The layoutModel history's current `group`. redux-undo
 *   only merges into it, and an undo or any other change resets it.
 * @param now - The current time, in milliseconds.
 */
export function styleUndoGroup(
  action: Action,
  historyGroup: unknown,
  now: number = Date.now(),
): { group: string; merges: boolean } | null {
  if (action.type !== setComponentStyles.type) {
    return null;
  }
  const { mergeKey } = (
    action as Action & { payload: SetComponentStylesPayload }
  ).payload;
  if (
    mergeKey &&
    last &&
    last.key === mergeKey &&
    last.group === historyGroup &&
    now - last.at < STYLE_UNDO_MERGE_MS
  ) {
    last.at = now;
    return { group: last.group, merges: true };
  }
  sequence += 1;
  last = mergeKey
    ? { key: mergeKey, at: now, group: `styles:${sequence}` }
    : null;
  return { group: `styles:${sequence}`, merges: false };
}

/** Resets the merge state, for tests. */
export function resetStyleUndoGroup(): void {
  last = null;
}
