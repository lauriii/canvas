import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectActivePanel,
  selectMode,
  setMode,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type { WorkspaceMode } from '@/features/ui/primaryPanelSlice';

/**
 * Side panels that only show in "build" mode.
 */
export const BUILD_PANELS = ['code', 'templates', 'brandKit'];

/**
 * Whether the current user may use any "build" mode tool.
 */
export const canBuild = (): boolean =>
  ['codeComponents', 'contentTemplates', 'pageVariants', 'brandKit'].some(
    (permission) => hasPermission(permission),
  ) || !!getCanvasSettings()?.canAdministerHeadlessFrontends;

/**
 * Whether a route belongs to a "build" mode tool.
 */
export const isBuildPath = (pathname: string): boolean =>
  /^\/(template|code-editor|headless)(\/|$)/.test(pathname) ||
  pathname.startsWith(`/editor/${PAGE_VARIANT_ENTITY_TYPE}/`);

/**
 * Returns the active workspace mode, and a function to switch it.
 *
 * Users without any "build" permission are always in "edit" mode. For other
 * users, a "build" route (such as the template editor) implies "build" mode.
 * Otherwise the mode is the user's last choice. Before the first choice, it is
 * "edit" for users who can create content, and "build" for everyone else.
 */
const useWorkspaceMode = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const storedMode = useAppSelector(selectMode);
  const activePanel = useAppSelector(selectActivePanel);
  const isBuilder = canBuild();
  const onBuildPath = isBuildPath(pathname);

  let mode: WorkspaceMode = 'edit';
  if (isBuilder) {
    const canCreateContent =
      Object.keys(getCanvasSettings()?.contentEntityCreateOperations ?? {})
        .length > 0;
    mode = onBuildPath
      ? 'build'
      : (storedMode ?? (canCreateContent ? 'edit' : 'build'));
  }

  const switchMode = useCallback(
    (newMode: WorkspaceMode) => {
      dispatch(setMode(newMode));
      if (newMode === 'edit') {
        if (BUILD_PANELS.includes(activePanel)) {
          dispatch(unsetActivePanel());
        }
        // "Build" routes would keep the user in "build" mode.
        if (onBuildPath) {
          navigate('/editor');
        }
      }
    },
    [dispatch, navigate, activePanel, onBuildPath],
  );

  return { mode, canSwitch: isBuilder, switchMode };
};

export default useWorkspaceMode;
