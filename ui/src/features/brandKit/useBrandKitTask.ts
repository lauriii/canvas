import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectActivePanel,
  setActivePanel,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { selectReturnTo } from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { EDIT_HOME_PATH } from '@/hooks/useReturnTo';
import {
  BRAND_KIT_TASK,
  BUILD_HOME_PATH,
  closeTaskLocation,
  getBuildOrigin,
  isBrandKitTask,
  withTask,
} from '@/hooks/useWorkspaceMode';
import { useGetContentListQuery } from '@/services/content';
import { hasPermission } from '@/utils/permissions';

import type { LabeledLocation } from '@/features/ui/uiSlice';

/**
 * Whether a route shows no page to preview the brand kit on.
 */
export const showsNoPage = (pathname: string): boolean =>
  pathname === BUILD_HOME_PATH ||
  /^\/editor\/?$/.test(pathname) ||
  /^\/(app|headless)(\/|$)/.test(pathname);

/**
 * Returns the location that opens the brand kit.
 *
 * The brand kit opens over the current route, so its changes can be previewed
 * on a real page. From routes that show no page (the Build and Edit homes,
 * headless frontends and extension pages), it opens over the preview page.
 * Leaving a Build route (or an extension page opened from one), it records
 * that Build route: Build's tools stay while the brand kit is open, and
 * closing it leads back there.
 *
 * @param pathname
 *   The current route path.
 * @param search
 *   The current query string.
 * @param previewPage
 *   The page to preview the brand kit on when the route shows none.
 *
 * @see useBrandKitPreviewPage()
 */
export const brandKitLocation = (
  pathname: string,
  search: string,
  previewPage: LabeledLocation | null,
): string => {
  const from = getBuildOrigin(pathname, search) ?? undefined;
  if (showsNoPage(pathname) && previewPage) {
    const [path, query = ''] = previewPage.path.split('?');
    return `${path}${withTask(query, BRAND_KIT_TASK, from)}`;
  }
  // Extension pages have no panels to open the brand kit in.
  if (pathname.startsWith('/app/')) {
    return `${EDIT_HOME_PATH}${withTask('', BRAND_KIT_TASK, from)}`;
  }
  return `${pathname}${withTask(search, BRAND_KIT_TASK)}`;
};

/**
 * Returns the page to preview the brand kit on from a route that shows none.
 *
 * That is the page to return to or, when there is none (e.g. for a builder who
 * started at the Build home), the most recently changed page the user may
 * edit. Null when there is no such page: the brand kit then opens in place.
 * While the page list loads, isLoading is true and the page is not known yet.
 */
export const useBrandKitPreviewPage = (): {
  previewPage: LabeledLocation | null;
  isLoading: boolean;
} => {
  const { pathname } = useLocation();
  const returnTo = useAppSelector(selectReturnTo);
  const { urlForEditor } = useEditorNavigation();
  // The list is sorted by most recent revision first, and is shared with the
  // Edit home.
  const { data: pageList, isLoading } = useGetContentListQuery(
    { entityType: 'canvas_page' },
    {
      skip: !!returnTo || !hasPermission('brandKit') || !showsNoPage(pathname),
    },
  );
  const page = pageList?.items.find((item) => item.links['edit-form']);
  const pagePath = page ? urlForEditor('canvas_page', page.id) : '';
  const pageLabel = page ? page.autoSaveLabel || page.title : '';
  const previewPage = useMemo(() => {
    if (returnTo) {
      return returnTo;
    }
    return pagePath ? { path: pagePath, label: pageLabel } : null;
  }, [returnTo, pagePath, pageLabel]);
  return { previewPage, isLoading };
};

/**
 * Keeps the brand kit panel and the ?task=brand-kit parameter in sync.
 *
 * The URL is the source of truth, so the brand kit is reachable by link and
 * there is no Build state that only a panel holds:
 * - adding the parameter opens the panel, removing it ("Done") closes it;
 * - opening the panel from anywhere (the side menu, the color picker) adds
 *   the parameter;
 * - closing the panel, or opening another one, removes the parameter. When
 *   the brand kit was opened from a Build route over a page, this returns to
 *   that route instead, where the other panel stays open.
 *
 * Call it once, from the primary panel.
 */
const useBrandKitTask = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const activePanel = useAppSelector(selectActivePanel);
  const { previewPage } = useBrandKitPreviewPage();
  const isTask = isBrandKitTask(search);
  // On mount (e.g. after moving to another route), an open brand kit panel
  // without the parameter counts as the parameter being removed: it closes.
  const previous = useRef({
    isTask: activePanel === 'brandKit',
    activePanel,
  });

  useEffect(() => {
    const was = previous.current;
    previous.current = { isTask, activePanel };
    const withoutTask = closeTaskLocation(pathname, search);

    if (isTask && !hasPermission('brandKit')) {
      navigate(withoutTask, { replace: true });
      return;
    }
    // The parameter was added: open the panel.
    if (isTask && !was.isTask) {
      if (activePanel !== 'brandKit') {
        dispatch(setActivePanel('brandKit'));
      }
      return;
    }
    // The parameter was removed: close the panel.
    if (!isTask && was.isTask) {
      if (activePanel === 'brandKit') {
        dispatch(unsetActivePanel());
      }
      return;
    }
    // The panel was closed, or another one opened: remove the parameter.
    if (isTask && activePanel !== 'brandKit') {
      navigate(withoutTask, { replace: true });
      return;
    }
    // The panel was opened without the parameter: add it.
    if (!isTask && activePanel === 'brandKit' && hasPermission('brandKit')) {
      navigate(brandKitLocation(pathname, search, previewPage));
    }
  }, [dispatch, navigate, pathname, search, isTask, activePanel, previewPage]);
};

export default useBrandKitTask;
