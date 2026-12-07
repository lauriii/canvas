import { createSelector } from '@reduxjs/toolkit';

import type { RootState } from '@/app/store';
import type { ComponentsList } from '@/types/Component';

/**
 * Merges the components that may be added with those that may only be seen.
 *
 * Existing instances may be of components the current user may not add, such
 * as disabled ones, which the component list leaves out. Look those instances
 * up in the merged list, and keep reading the component list itself wherever
 * components are added.
 *
 * @param addable - The component list: the components that may be added
 * @param disabled - The components that may be seen, but not added, if loaded
 * @returns The components of both lists, with those of the second one flagged
 *   as disabled. A component in both lists may be added, so the first one wins.
 *
 * @see \Drupal\canvas\Controller\ApiConfigControllers::listDisabledComponents()
 */
export function mergeComponentLists(
  addable: ComponentsList,
  disabled: ComponentsList | undefined,
): ComponentsList {
  const merged: ComponentsList = {};
  Object.entries(disabled ?? {}).forEach(([id, component]) => {
    merged[id] = { ...component, disabled: true };
  });
  return Object.assign(merged, addable);
}

// This module reads the RTK Query cache by its keys, because the component API
// cannot be imported by the layout model slice, which it imports itself.
// @see componentAndLayoutApi.endpoints.getComponents
// @see componentAndLayoutApi.endpoints.getDisabledComponents
const selectCachedList = (
  state: RootState,
  endpoint: 'getComponents' | 'getDisabledComponents',
): ComponentsList | undefined =>
  state?.componentAndLayoutApi?.queries?.[`${endpoint}(undefined)`]?.data as
    ComponentsList | undefined;

/**
 * Selects the components to look existing instances up in, for non-hook code.
 *
 * Falls back to the component list alone while the components that may only
 * be seen are not loaded.
 *
 * @see useComponentsForInstances
 */
export const selectComponentsForInstances = createSelector(
  [
    (state: RootState) => selectCachedList(state, 'getComponents'),
    (state: RootState) => selectCachedList(state, 'getDisabledComponents'),
  ],
  (addable, disabled): ComponentsList | undefined =>
    addable ? mergeComponentLists(addable, disabled) : undefined,
);
