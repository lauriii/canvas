import { useMemo } from 'react';
import { useLocation } from 'react-router';

import {
  getEditPagePath,
  getEditReturnFrom,
  isEditReturnPath,
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { withoutTask } from '@/hooks/useWorkspaceMode';
import { useGetContentListQuery } from '@/services/content';
import { hasPermission } from '@/utils/permissions';

import type { LabeledLocation } from '@/features/ui/uiSlice';

/**
 * The brand kit's Build section.
 */
export const BRAND_KIT_PATH = '/build/brand-kit';

/**
 * The navigation state that opens the brand kit from Edit's color picker:
 * focus then moves into its panel, as the picker it came from is gone. A
 * plain load of the section leaves focus alone.
 *
 * @see BrandKitPanel
 */
export const FOCUS_BRAND_KIT_STATE = { focusBrandKit: true };

/**
 * Whether a route shows no page to preview the brand kit on.
 */
export const showsNoPage = (pathname: string): boolean =>
  /^\/editor\/?$/.test(pathname) ||
  /^\/(build|app|headless)(\/|$)/.test(pathname);

/**
 * Returns the location that opens the brand kit.
 *
 * The brand kit is a Build section. Opened from an Edit page (e.g. the color
 * picker's "Edit brand kit"), it records the page as ?from=, so Build leads
 * back to it. Opened from Build, it keeps the page Build was opened from.
 *
 * @param pathname
 *   The current route path.
 * @param search
 *   The current query string.
 *
 * @see features/build/shell/workspaceReturn.ts
 */
export const brandKitLocation = (pathname: string, search: string): string =>
  withFrom(
    BRAND_KIT_PATH,
    isEditReturnPath(pathname) ? pathname : getEditReturnFrom(search),
  );

/**
 * Returns where an old brand kit task link (?task=brand-kit) leads.
 *
 * That is the brand kit's Build section. Users who may not use the brand kit
 * stay on the route, without the task.
 *
 * @param pathname
 *   The current route path.
 * @param search
 *   The current query string, with the task.
 */
export const brandKitTaskLocation = (
  pathname: string,
  search: string,
): string =>
  hasPermission('brandKit')
    ? brandKitLocation(pathname, search)
    : `${pathname}${withoutTask(search)}`;

/**
 * Returns the page to preview the brand kit on from a route that shows none.
 *
 * That is the page Build was entered from (?from= wins over the stored page to
 * return to) or, when there is none (e.g. for a builder who opened Build
 * directly), the most recently changed page the user may edit. Null when
 * there is no such page. While the page list loads, isLoading is true and the
 * page is not known yet.
 *
 * @see useWorkspaceReturn()
 */
export const useBrandKitPreviewPage = (): {
  previewPage: LabeledLocation | null;
  isLoading: boolean;
} => {
  const { pathname } = useLocation();
  const { editReturnPath, editReturnLabel } = useWorkspaceReturn();
  const { urlForEditor } = useEditorNavigation();
  const returnPath = editReturnPath ? getEditPagePath(editReturnPath) : null;
  // The list is sorted by most recent revision first, and is shared with the
  // Edit home. It also names a page to return to that has no stored label.
  const { data: pageList, isLoading } = useGetContentListQuery(
    { entityType: 'canvas_page' },
    { skip: !hasPermission('brandKit') || !showsNoPage(pathname) },
  );
  const page = returnPath
    ? pageList?.items.find(
        (item) => urlForEditor('canvas_page', item.id) === returnPath,
      )
    : pageList?.items.find((item) => item.links['edit-form']);
  const pagePath =
    returnPath ?? (page ? urlForEditor('canvas_page', page.id) : '');
  const pageLabel =
    (returnPath ? editReturnLabel : null) ??
    (page ? page.autoSaveLabel || page.title : 'Page');
  const previewPage = useMemo(
    () => (pagePath ? { path: pagePath, label: pageLabel } : null),
    [pagePath, pageLabel],
  );
  return { previewPage, isLoading: !returnPath && isLoading };
};
