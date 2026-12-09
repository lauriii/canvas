import { useEffect } from 'react';
import { useLocation } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectLastBuildPath,
  selectLastBuildSection,
  selectReturnTo,
  setLastBuildLocation,
} from '@/features/ui/uiSlice';
import { isEditEntityPath, TASK_FROM_PARAM } from '@/hooks/useWorkspaceMode';

import type { ReturnTo } from '@/features/ui/uiSlice';

/**
 * Where each workspace goes back to.
 *
 * Edit and Build each remember where the user was:
 * - editReturnPath: the Edit page to go back to from Build, including the
 *   selected component (/editor/node/3/component/<uuid>). Stored as the
 *   uiSlice "returnTo" location, with the page's label.
 * - lastBuildPath: the last Build location, where the Edit | Build switch
 *   goes back to.
 * - lastBuildSection: the last Build section, where /build goes back to.
 *
 * All three are mirrored to sessionStorage by uiSlice, so they survive a
 * reload of the tab, and work without storage.
 *
 * A link from an Edit page into Build carries the page as ?from=<path>. It
 * always wins over the stored state: it is in the URL, so it survives
 * reloads and is exact for the tab that opened it. Only an Edit path counts,
 * so the parameter can't lead anywhere else. Build's links (navigation,
 * breadcrumb, item menu) keep it.
 *
 * The page of an extension in both modes uses ?from= for the Build route it
 * was opened from instead: see TASK_FROM_PARAM.
 *
 * @see useReturnTo()
 * @see useWorkspaceMode()
 */

/**
 * Whether a path is an Edit page that Build can return to.
 *
 * That is a content entity's editor, optionally with a selected component.
 * Protocol-relative and absolute URLs never count.
 */
export const isEditReturnPath = (path: string): boolean => {
  const [pathname] = path.split('?');
  return !pathname.startsWith('//') && isEditEntityPath(pathname);
};

/**
 * Returns the Edit page a Build location was opened from (?from=), or null.
 */
export const getEditReturnFrom = (search: string): string | null => {
  const from = new URLSearchParams(search).get(TASK_FROM_PARAM);
  return from && isEditReturnPath(from) ? from : null;
};

/**
 * Returns a path with ?from= set to an Edit page, keeping its query string.
 *
 * @param path
 *   A route path, optionally with a query string.
 * @param from
 *   The Edit page, or null to leave the path as it is.
 */
export const withFrom = (path: string, from: string | null): string => {
  if (!from) {
    return path;
  }
  const [pathname, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set(TASK_FROM_PARAM, from);
  return `${pathname}?${params}`;
};

/**
 * Returns a query string without ?from=, or an empty string.
 */
export const withoutFrom = (search: string): string => {
  const params = new URLSearchParams(search);
  params.delete(TASK_FROM_PARAM);
  const query = params.toString();
  return query ? `?${query}` : '';
};

/**
 * Returns the page part of an Edit path, without a selected component.
 *
 * E.g. "/editor/node/3" for "/editor/node/3/component/<uuid>".
 */
export const getEditPagePath = (path: string): string =>
  path.split('?')[0].replace(/\/component\/[^/]+\/?$/, '');

/**
 * Returns the Edit page to go back to from Build, or null.
 *
 * ?from= wins over the stored page to return to.
 */
export const resolveEditReturnPath = (
  search: string,
  returnTo: ReturnTo | null,
): string | null => getEditReturnFrom(search) ?? returnTo?.path ?? null;

/**
 * Returns the label of an Edit page to go back to, or null if unknown.
 *
 * Labels are known for the stored page to return to: a ?from= page that is
 * another one has no label, and callers name it generically.
 */
export const getEditReturnLabel = (
  path: string | null,
  returnTo: ReturnTo | null,
): string | null => {
  if (!path) {
    return null;
  }
  return returnTo && getEditPagePath(returnTo.path) === getEditPagePath(path)
    ? returnTo.label
    : null;
};

/**
 * Returns where each workspace goes back to, for the current location.
 */
export const useWorkspaceReturn = () => {
  const { search } = useLocation();
  const returnTo = useAppSelector(selectReturnTo);
  const lastBuildPath = useAppSelector(selectLastBuildPath);
  const lastBuildSection = useAppSelector(selectLastBuildSection);
  const from = getEditReturnFrom(search);
  const editReturnPath = resolveEditReturnPath(search, returnTo);
  return {
    // The Edit page this Build location was opened from, if any.
    from,
    editReturnPath,
    editReturnLabel: getEditReturnLabel(editReturnPath, returnTo),
    lastBuildPath,
    lastBuildSection,
  };
};

/**
 * Records the current Build location and section, for coming back to them.
 *
 * A ?from= naming an Edit page is left out of the location: it belongs to one
 * visit from a page. A ?from= naming a Build route is kept: it is what keeps
 * the page of an extension in both modes in Build.
 *
 * Call it once, from the Build shell.
 *
 * @param section
 *   The id of the Build section the location belongs to, if any.
 * @param enabled
 *   (optional) Whether to record it. Users who may not open Build record
 *   nothing.
 *
 * @see getExtensionOrigin()
 */
export const useRecordBuildLocation = (
  section: string | null,
  enabled = true,
) => {
  const dispatch = useAppDispatch();
  const { pathname, search } = useLocation();
  const path = `${pathname}${getEditReturnFrom(search) ? withoutFrom(search) : search}`;
  useEffect(() => {
    if (enabled) {
      dispatch(setLastBuildLocation({ path, section }));
    }
  }, [dispatch, path, section, enabled]);
};
