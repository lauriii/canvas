/**
 * Undo groups: layoutModel changes that share a group form one undo step.
 *
 * A layoutModel action joins a group in one of three ways, in this order:
 * - `meta.undoGroup` set by its dispatcher, for example an action dispatched
 *   after an asynchronous request that started inside a group.
 * - runInUndoGroup(), for every action dispatched synchronously inside it.
 * - styleUndoGroup(), for rapid changes to the same style.
 *
 * An undo step can have a label, which the Undo and Redo buttons show, for
 * example "Undo assistant changes". It comes from `meta.undoLabel`, or from
 * the label passed to runInUndoGroup() for the step's group.
 *
 * Each pageData change is its own undo step, except a value marked with
 * markPageDataFollowUp(), which joins the step of the change it follows from
 * when no other pageData change came in between.
 *
 * @see app/store.ts undoRedoActionIdMiddleware
 */
import { isEqual } from 'lodash';

import { setComponentStyles } from '@/features/layout/layoutModelSlice';

import type { Action } from '@reduxjs/toolkit';
import type { SetComponentStylesPayload } from '@/features/layout/layoutModelSlice';

/** The action meta that carries an undo group and an undo step label. */
export interface UndoGroupMeta {
  undoGroup?: string;
  undoLabel?: string;
}

/** Changes to the same style on the same instance within this time merge. */
export const STYLE_UNDO_MERGE_MS = 800;

let last: { key: string; at: number; group: string } | null = null;
let sequence = 0;
let activeGroup: string | null = null;
// The labels of recent groups, so a change that joins a group after an await
// gets the group's label too. Only the most recent groups are kept.
const groupLabels = new Map<string, string>();
const MAX_GROUP_LABELS = 20;

/**
 * Runs a function with an active undo group.
 *
 * Every layoutModel action dispatched synchronously inside `fn` joins the
 * group. Actions dispatched later, for example after an `await`, do not; pass
 * the group in their `meta.undoGroup` instead.
 *
 * @param group - The undo group, unique to one undo step.
 * @param fn - The function that dispatches the actions.
 * @param label - The undo step's label, for example "assistant changes".
 *   Changes that join the group later, through `meta.undoGroup`, get it too.
 *
 * @returns The return value of `fn`.
 */
export function runInUndoGroup<T>(
  group: string,
  fn: () => T,
  label?: string,
): T {
  if (label) {
    groupLabels.delete(group);
    groupLabels.set(group, label);
    if (groupLabels.size > MAX_GROUP_LABELS) {
      groupLabels.delete(groupLabels.keys().next().value as string);
    }
  }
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
 * Returns the label that runInUndoGroup() was given for a group, if any.
 *
 * @param group - The undo group.
 */
export function undoGroupLabel(group: string): string | undefined {
  return groupLabels.get(group);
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

// Page data values that follow from a page data change, with the pageData
// history group of that change.
const pageDataFollowUps = new Map<string, { value: unknown; group: unknown }>();

/**
 * Marks a page data value that follows from the current page data change.
 *
 * The next write of the field joins the undo step of the change when it writes
 * this value and no other pageData change came in between, so one Undo
 * reverts both. For example, the path alias generated from a changed title.
 *
 * @param fieldName - The page data field name, for example `path[0][alias]`.
 * @param value - The value that follows.
 * @param group - The pageData history's current `group`, which is the group
 *   of the change the value follows from.
 */
export function markPageDataFollowUp(
  fieldName: string,
  value: unknown,
  group: unknown,
): void {
  pageDataFollowUps.set(fieldName, { value, group });
}

/**
 * Returns whether a page data write only writes marked follow-up values.
 *
 * A value follows only while the pageData history group is the one that was
 * current when it was marked. The marks of the written fields are removed,
 * whether they match or not.
 *
 * @param values - The page data values the write sets.
 * @param historyGroup - The pageData history's current `group`.
 */
export function takePageDataFollowUp(
  values: Record<string, unknown>,
  historyGroup: unknown,
): boolean {
  const entries = Object.entries(values);
  const follows =
    historyGroup != null &&
    entries.length > 0 &&
    entries.every(([fieldName, value]) => {
      const mark = pageDataFollowUps.get(fieldName);
      return (
        mark !== undefined &&
        mark.group === historyGroup &&
        isEqual(mark.value, value)
      );
    });
  entries.forEach(([fieldName]) => pageDataFollowUps.delete(fieldName));
  return follows;
}

/** Removes all page data follow-up marks, for example when history is cleared. */
export function resetPageDataFollowUps(): void {
  pageDataFollowUps.clear();
}

/** Resets the merge state, for tests. */
export function resetStyleUndoGroup(): void {
  last = null;
}
