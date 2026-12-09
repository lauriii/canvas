import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  getEditPagePath,
  isEditReturnPath,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
  selectLastBuildPath,
  selectReturnTo,
  setReturnTo,
} from '@/features/ui/uiSlice';
import useReturnTo, { EDIT_HOME_PATH } from '@/hooks/useReturnTo';
import { useGetExtensionsQuery } from '@/services/extensions';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type { PageExtension } from '@drupal-canvas/types';
import type { Extension } from '@/types/Extensions';

/**
 * Which part of the Canvas UI is open.
 *
 * "edit" is for making and updating pages and content: every change stays on
 * the page being edited. "build" is for changing the parts that pages share:
 * code components, content templates, page templates, patterns and the brand
 * kit. A change there reaches every page that uses that part.
 *
 * The mode is a UX layer derived from the URL; nothing stores it. Permissions
 * stay enforced on the server.
 *
 * @see getWorkspaceMode()
 */
export type WorkspaceMode = 'edit' | 'build';

/**
 * The search parameter of a task opened over the current route.
 *
 * The only task, the brand kit, is now a Build section: links that still
 * carry it are redirected there.
 *
 * @see brandKitTaskLocation()
 */
export const TASK_PARAM = 'task';

/**
 * The task that opened the brand kit over the current page.
 *
 * Links with it go to the brand kit's Build section. The brand kit's page
 * preview still carries it, to keep that page read-only.
 */
export const BRAND_KIT_TASK = 'brand-kit';

/**
 * The search parameter that holds where a Build location was opened from.
 *
 * It has two uses:
 * - On Build's sections and editors, the Edit page Build was entered from
 *   (/editor/node/3/component/<uuid>). "‹ <page>" and "Back to <page>" lead
 *   there. See features/build/shell/workspaceReturn.ts.
 * - On the page of an extension that appears in both modes, the Build route
 *   it was opened from, so the page stays in Build.
 *
 * Each reader only accepts its own kind of path, so one can't be taken for
 * the other.
 *
 * @see getEditReturnFrom()
 * @see getExtensionOrigin()
 */
export const TASK_FROM_PARAM = 'from';

/**
 * The Build route, which goes to a Build section.
 *
 * @see BuildIndexRedirect
 */
export const BUILD_HOME_PATH = '/build';

/**
 * Whether the current user may use any Build tool.
 *
 * Build needs something to open: a code component, a template, the brand kit
 * or headless frontends.
 *
 * The "patterns" permission is not included: users who may only edit patterns
 * open Build on a pattern, but get no Edit/Build switch. Nor is
 * "components" ("administer components"), which opens nothing: users who have
 * it but can't build choose what editors can add in Edit's Library.
 *
 * @see choosesEditModeKitInEdit()
 */
export const canBuild = (): boolean =>
  ['codeComponents', 'contentTemplates', 'pageVariants', 'brandKit'].some(
    (permission) => hasPermission(permission),
  ) || !!getCanvasSettings()?.canAdministerHeadlessFrontends;

/**
 * Whether the current user may create any content entity in Canvas.
 */
export const canCreateContent = (): boolean =>
  Object.keys(getCanvasSettings()?.contentEntityCreateOperations ?? {}).length >
  0;

/**
 * Whether a query string opens the brand kit task.
 */
export const isBrandKitTask = (search: string): boolean =>
  new URLSearchParams(search).get(TASK_PARAM) === BRAND_KIT_TASK;

/**
 * Returns the query string with the task parameter added or removed.
 *
 * @param search
 *   The query string.
 * @param task
 *   The task to add, or null to remove the task and where it came from.
 * @param from
 *   (optional) The Build route the task is opened from, when it leaves it.
 */
export const withTask = (
  search: string,
  task: string | null,
  from?: string,
): string => {
  const params = new URLSearchParams(search);
  params.delete(TASK_FROM_PARAM);
  if (task) {
    params.set(TASK_PARAM, task);
    if (from) {
      params.set(TASK_FROM_PARAM, from);
    }
  } else {
    params.delete(TASK_PARAM);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
};

/**
 * Returns the modes an extension appears in.
 *
 * Extensions declare them with the `modes` key in their
 * *.canvas_extension.yml. Without it, extensions of type "code-editor" help
 * change shared parts, so they appear in Build. All others, including legacy
 * and page extensions, appear in Edit.
 *
 * @see \Drupal\canvas\Extension\CanvasExtensionModeEnum::defaultsForType()
 */
export const getExtensionModes = (
  extension: Pick<Extension, 'type' | 'modes'>,
): WorkspaceMode[] =>
  extension.modes?.length
    ? extension.modes
    : [extension.type === 'code-editor' ? 'build' : 'edit'];

/**
 * Whether an extension appears in a mode.
 *
 * @see getExtensionModes()
 */
export const isExtensionInMode = (
  extension: Pick<Extension, 'type' | 'modes'>,
  mode: WorkspaceMode,
): boolean => getExtensionModes(extension).includes(mode);

/**
 * Returns the page extension a route opens (/app/:extensionId), if any.
 */
export const getPageExtension = (pathname: string): PageExtension | null => {
  const match = /^\/app\/([^/]+)/.exec(pathname);
  if (!match) {
    return null;
  }
  return (
    (getCanvasSettings()?.pageExtensions ?? []).find(
      (extension: PageExtension) => extension.id === match[1],
    ) ?? null
  );
};

/**
 * Whether a route belongs to a Build tool, whatever its query string.
 *
 * A page extension's route (/app/:extensionId) is Build when the extension
 * appears in Build only. One that appears in both modes is Build only when
 * opened from Build: see isBuildLocation().
 */
export const isBuildPath = (pathname: string): boolean => {
  if (
    /^\/(build|template|code-editor|headless|pattern)(\/|$)/.test(pathname) ||
    pathname.startsWith(`/editor/${PAGE_VARIANT_ENTITY_TYPE}/`)
  ) {
    return true;
  }
  const pageExtension = getPageExtension(pathname);
  return !!pageExtension && !isExtensionInMode(pageExtension, 'edit');
};

/**
 * Returns the Build route a page extension in both modes was opened from.
 *
 * Null for other routes, or when it was not opened from a Build route. Only a
 * Build route counts, so the parameter can't lead anywhere else.
 *
 * @see TASK_FROM_PARAM
 */
export const getExtensionOrigin = (
  pathname: string,
  search: string,
): string | null => {
  const pageExtension = getPageExtension(pathname);
  if (!pageExtension || !isExtensionInMode(pageExtension, 'build')) {
    return null;
  }
  const from = new URLSearchParams(search).get(TASK_FROM_PARAM);
  return from && isBuildPath(from) ? from : null;
};

/**
 * Whether a location belongs to a Build tool, ignoring a task opened over it.
 *
 * That is a Build route, or the page of an extension in both modes opened
 * from one.
 *
 * @see isBuildPath()
 * @see getExtensionOrigin()
 */
export const isBuildLocation = (pathname: string, search: string): boolean =>
  isBuildPath(pathname) || !!getExtensionOrigin(pathname, search);

/**
 * Returns the Build route a task was opened from, or null.
 *
 * Only a Build route counts, so the parameter can't lead anywhere else.
 *
 * @see TASK_FROM_PARAM
 */
export const getTaskOrigin = (search: string): string | null => {
  if (!isBrandKitTask(search)) {
    return null;
  }
  const from = new URLSearchParams(search).get(TASK_FROM_PARAM);
  return from && isBuildPath(from) ? from : null;
};

/**
 * Returns the Build route to come back to when leaving a location, or null.
 *
 * That is the route itself when it is a Build route, or else the Build route
 * that a task or a page extension in both modes was opened from. Null outside
 * Build.
 *
 * @see TASK_FROM_PARAM
 */
export const getBuildOrigin = (
  pathname: string,
  search: string,
): string | null =>
  isBuildPath(pathname)
    ? pathname
    : (getTaskOrigin(search) ?? getExtensionOrigin(pathname, search));

/**
 * Returns the location that closes the task open over a route.
 *
 * That is the Build route the task was opened from, or else the route itself
 * without the task.
 */
export const closeTaskLocation = (pathname: string, search: string): string =>
  getTaskOrigin(search) ?? `${pathname}${withTask(search, null)}`;

/**
 * Whether a route edits one content entity (a page, an article…) in Edit.
 *
 * Page templates use the same route shape, but are Build.
 */
export const isEditEntityPath = (pathname: string): boolean =>
  /^\/editor\/[^/]+\/[^/]+/.test(pathname) && !isBuildPath(pathname);

/**
 * Derives the workspace mode from a location.
 *
 * Build:
 * - /build, /template, /code-editor, /pattern and page templates
 *   (/editor/page_variant/*), and /headless, which redirects to Build;
 * - pages of extensions that appear in Build only (/app/:extensionId), and of
 *   extensions in both modes when opened from Build (?from=<Build route>);
 * - any route with ?task=brand-kit, which redirects to the brand kit's
 *   section.
 *
 * Everything else is Edit, including /review, /conflict, /preview,
 * /version-preview and the pages of other extensions. /segments sits outside
 * the editor shell: it is Edit, and has no switch.
 *
 * @param pathname
 *   The route path, without the base path.
 * @param search
 *   The query string.
 */
export const getWorkspaceMode = (
  pathname: string,
  search: string,
): WorkspaceMode =>
  isBrandKitTask(search) || isBuildLocation(pathname, search)
    ? 'build'
    : 'edit';

/**
 * Returns the mode whose tools the side menu and side panels show.
 *
 * That is the mode of the route itself, ignoring a task opened over it, so
 * opening the brand kit over a page from Edit does not swap the tools. A task
 * opened from Build over a page keeps Build's tools.
 *
 * @see getTaskOrigin()
 */
export const getRouteMode = (
  pathname: string,
  search: string,
): WorkspaceMode =>
  getTaskOrigin(search) || isBuildLocation(pathname, search) ? 'build' : 'edit';

/**
 * Returns whether a mode has extensions for the Extensions panel.
 *
 * Legacy extensions declare no type: they are Edit. Until the list loads,
 * Edit has extensions whenever they are available, and isLoading is true.
 *
 * @see getExtensionModes()
 */
export const useHasModeExtensions = (
  mode: WorkspaceMode,
): { hasModeExtensions: boolean; isLoading: boolean } => {
  const settings = window.drupalSettings;
  const hasLegacyExtensions =
    Object.values(settings?.canvasExtension ?? {}).length > 0;
  const extensionsAvailable = !!settings?.canvas?.extensionsAvailable;
  const { data: extensions, isLoading } = useGetExtensionsQuery(undefined, {
    skip: !extensionsAvailable,
  });
  const isEditMode = mode === 'edit';
  const hasModeExtensions =
    (isEditMode && hasLegacyExtensions) ||
    (extensions
      ? extensions.some(
          (extension) =>
            extension.type !== 'page' && isExtensionInMode(extension, mode),
        )
      : isEditMode && extensionsAvailable);
  return { hasModeExtensions, isLoading: !!isLoading };
};

/**
 * Returns where the current user starts.
 *
 * Builders who cannot create content start in Build. Everyone else starts at
 * the Edit home.
 */
export const useHomePath = (): string =>
  canBuild() && !canCreateContent() ? BUILD_HOME_PATH : EDIT_HOME_PATH;

/**
 * Returns the active workspace mode, and a function to switch it.
 *
 * Each workspace remembers where the user was, so switching navigates:
 * - "build" goes to the last Build location, else /build (which goes to a
 *   section). From an Edit page, that page (with its selected component)
 *   becomes the page to return to, and goes along as ?from=.
 * - "edit" goes back to the page to return to, else the Edit home.
 *
 * Opening a panel never changes the mode.
 *
 * @see getWorkspaceMode()
 * @see features/build/shell/workspaceReturn.ts
 */
const useWorkspaceMode = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { returnToPage } = useReturnTo();
  const returnTo = useAppSelector(selectReturnTo);
  const lastBuildPath = useAppSelector(selectLastBuildPath);

  const mode = getWorkspaceMode(pathname, search);
  // The side menu and side panels follow this, so opening the brand kit over
  // a page does not swap their tools.
  const routeMode = getRouteMode(pathname, search);
  const canSwitch = canBuild() && !pathname.startsWith('/segments');
  // @todo Remove with the Build bar in phase 6 of the Build workspace: Build's shell has its own top bar.
  const hasBuildBar =
    mode === 'build' && (pathname !== BUILD_HOME_PATH || canBuild());

  const switchMode = useCallback(
    (newMode: WorkspaceMode) => {
      if (newMode === mode) {
        return;
      }
      if (newMode === 'edit') {
        returnToPage();
        return;
      }
      const from = isEditReturnPath(pathname) ? pathname : null;
      if (from) {
        // Keep the page's label: it is the page recorded as it opened.
        const isSamePage =
          !!returnTo &&
          getEditPagePath(returnTo.path) === getEditPagePath(from);
        dispatch(
          setReturnTo(
            isSamePage
              ? { ...returnTo, path: from }
              : { path: from, label: 'Untitled page' },
          ),
        );
      }
      const target = withFrom(lastBuildPath ?? BUILD_HOME_PATH, from);
      const [targetPath, targetQuery = ''] = target.split('?');
      // The page of an extension in both modes keeps the Build route it was
      // opened from in ?from=: the page to return to is stored instead.
      navigate(
        isBuildLocation(targetPath, `?${targetQuery}`)
          ? target
          : (lastBuildPath ?? BUILD_HOME_PATH),
      );
    },
    [mode, navigate, returnToPage, pathname, returnTo, lastBuildPath, dispatch],
  );

  return {
    mode,
    routeMode,
    isBrandKitTask: isBrandKitTask(search),
    canSwitch,
    hasBuildBar,
    switchMode,
  };
};

export default useWorkspaceMode;
