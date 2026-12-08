import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectActivePanel,
  setActivePanel,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { selectReturnTo } from '@/features/ui/uiSlice';
import { EDIT_HOME_PATH } from '@/hooks/useReturnTo';
import {
  BRAND_KIT_TASK,
  BUILD_HOME_PATH,
  isBrandKitTask,
  withTask,
} from '@/hooks/useWorkspaceMode';
import { hasPermission } from '@/utils/permissions';

import type { LabeledLocation } from '@/features/ui/uiSlice';

/**
 * Returns the location that opens the brand kit.
 *
 * The brand kit opens over the current route, so its changes can be previewed
 * on a real page. From the Build home and from extension pages, which show no
 * page, it opens over the page to return to (or the Edit home).
 */
export const brandKitLocation = (
  pathname: string,
  search: string,
  returnTo: LabeledLocation | null,
): string => {
  const isExtensionPage = pathname.startsWith('/app/');
  if ((pathname === BUILD_HOME_PATH || isExtensionPage) && returnTo) {
    const [path, query = ''] = returnTo.path.split('?');
    return `${path}${withTask(query, BRAND_KIT_TASK)}`;
  }
  if (isExtensionPage) {
    return `${EDIT_HOME_PATH}${withTask('', BRAND_KIT_TASK)}`;
  }
  return `${pathname}${withTask(search, BRAND_KIT_TASK)}`;
};

/**
 * Keeps the brand kit panel and the ?task=brand-kit parameter in sync.
 *
 * The URL is the source of truth, so the brand kit is reachable by link and
 * there is no Build state that only a panel holds:
 * - adding the parameter opens the panel, removing it ("Done") closes it;
 * - opening the panel from anywhere (the side menu, the color picker) adds
 *   the parameter;
 * - closing the panel, or opening another one, removes the parameter.
 *
 * Call it once, from the primary panel.
 */
const useBrandKitTask = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const activePanel = useAppSelector(selectActivePanel);
  const returnTo = useAppSelector(selectReturnTo);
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
    const withoutTask = `${pathname}${withTask(search, null)}`;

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
      navigate(brandKitLocation(pathname, search, returnTo));
    }
  }, [dispatch, navigate, pathname, search, isTask, activePanel, returnTo]);
};

export default useBrandKitTask;
