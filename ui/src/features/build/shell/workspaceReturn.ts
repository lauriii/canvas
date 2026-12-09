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

import type { RootState } from '@/app/store';
import type { ReturnTo } from '@/features/ui/uiSlice';
import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';
import type { ContentListResult } from '@/services/content';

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
 * breadcrumb, item switcher, "⋯" menus) keep it.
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
 * Returns the title of an Edit page from what the query cache already holds,
 * or null.
 *
 * A ?from= page that isn't the stored page to return to (a new tab, a shared
 * link) has no stored label. Build has often loaded its title anyway: in the
 * usage of a component it uses (newest revision first), or in a content
 * list. Nothing is fetched for it.
 *
 * @param state
 *   The store's state.
 * @param path
 *   The Edit page, e.g. "/editor/canvas_page/6/component/<uuid>".
 */
export const selectCachedPageTitle = (
  state: RootState,
  path: string | null,
): string | null => {
  if (!path) {
    return null;
  }
  const [, , entityType, entityId] = getEditPagePath(path).split('/');
  if (!entityType || !entityId) {
    return null;
  }
  let title: string | null = null;
  let revision = -Infinity;
  Object.values(state.componentAndLayoutApi.queries).forEach((query) => {
    if (
      query?.endpointName !== 'getComponentUsageDetails' ||
      query.status !== 'fulfilled'
    ) {
      return;
    }
    const usage = query.data as ComponentUsageDetailsResponse | null;
    (usage?.content ?? []).forEach((item) => {
      const itemRevision = Number(item.revision_id ?? 0);
      if (
        item.type === entityType &&
        String(item.id) === entityId &&
        itemRevision > revision
      ) {
        title = item.title;
        revision = itemRevision;
      }
    });
  });
  if (title) {
    return title;
  }
  Object.values(state.contentApi.queries).forEach((query) => {
    if (
      !title &&
      query?.endpointName === 'getContentList' &&
      (query.originalArgs as { entityType?: string } | undefined)
        ?.entityType === entityType
    ) {
      const items = (query.data as ContentListResult | undefined)?.items;
      title =
        items?.find((item) => String(item.id) === entityId)?.title || null;
    }
  });
  return title;
};

/**
 * Returns the label of an Edit page to go back to, or null if unknown.
 *
 * Labels are known for the stored page to return to. Callers look a ?from=
 * page that is another one up with selectCachedPageTitle(), and name it
 * generically while it is unknown.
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
  const storedLabel = getEditReturnLabel(editReturnPath, returnTo);
  const cachedTitle = useAppSelector((state) =>
    storedLabel ? null : selectCachedPageTitle(state, editReturnPath),
  );
  return {
    // The Edit page this Build location was opened from, if any.
    from,
    editReturnPath,
    // The page's title, or null while it is unknown.
    editReturnLabel: storedLabel ?? cachedTitle,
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
