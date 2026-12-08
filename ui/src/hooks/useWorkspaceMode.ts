import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import useReturnTo, { EDIT_HOME_PATH } from '@/hooks/useReturnTo';
import { useGetExtensionsQuery } from '@/services/extensions';
import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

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
 * The search parameter that opens a task over the current route.
 */
export const TASK_PARAM = 'task';

/**
 * The task that opens the brand kit over the current page.
 */
export const BRAND_KIT_TASK = 'brand-kit';

/**
 * The search parameter that holds the Build route a task was opened from.
 *
 * The brand kit opened from a Build route that shows no page (the Build home,
 * headless frontends) opens over a page. This parameter keeps Build's tools
 * while it is open, and leads back to that route when it closes.
 *
 * @see getTaskOrigin()
 */
export const TASK_FROM_PARAM = 'from';

/**
 * The Build home.
 */
export const BUILD_HOME_PATH = '/build';

/**
 * Whether the current user may use any Build tool.
 *
 * "components" ("administer components") is included because it chooses which
 * components Edit offers, on the Build home and in Build's Library.
 *
 * The "patterns" permission is not included: users who may only edit patterns
 * get the Build bar on a pattern, but not the Edit/Build switch.
 *
 * @see canChooseEditModeKit()
 */
export const canBuild = (): boolean =>
  [
    'codeComponents',
    'contentTemplates',
    'pageVariants',
    'brandKit',
    'components',
  ].some((permission) => hasPermission(permission)) ||
  !!getCanvasSettings()?.canAdministerHeadlessFrontends;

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
 * Whether a route belongs to a Build tool, whatever its query string.
 */
export const isBuildPath = (pathname: string): boolean =>
  /^\/(build|template|code-editor|headless|pattern)(\/|$)/.test(pathname) ||
  pathname.startsWith(`/editor/${PAGE_VARIANT_ENTITY_TYPE}/`);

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
 * - /build, /template, /code-editor, /headless, /pattern and page templates
 *   (/editor/page_variant/*);
 * - any route with ?task=brand-kit, which opens the brand kit over it.
 *
 * Everything else is Edit, including /review, /conflict, /preview,
 * /version-preview and extension pages (/app/:extensionId: only extensions of
 * type "page" are served there). /segments sits outside the editor shell: it
 * is Edit, and has no switch.
 *
 * @todo Let extensions declare a mode in PHP, so a Build extension page can be classified as Build.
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
  isBrandKitTask(search) || isBuildPath(pathname) ? 'build' : 'edit';

/**
 * Returns the mode an extension belongs to.
 *
 * Extensions of type "code-editor" help change shared parts, so they show in
 * Build. All others, including legacy extensions, show in Edit.
 *
 * @see getWorkspaceMode()
 */
export const getExtensionMode = (
  extension: Pick<Extension, 'type'>,
): WorkspaceMode => (extension.type === 'code-editor' ? 'build' : 'edit');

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
  getTaskOrigin(search) ? 'build' : getWorkspaceMode(pathname, '');

/**
 * Returns whether a mode has extensions for the Extensions panel.
 *
 * Legacy extensions declare no type: they are Edit. Until the list loads,
 * Edit has extensions whenever they are available, and isLoading is true.
 *
 * @see getExtensionMode()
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
            extension.type !== 'page' && getExtensionMode(extension) === mode,
        )
      : isEditMode && extensionsAvailable);
  return { hasModeExtensions, isLoading: !!isLoading };
};

/**
 * Returns where the current user starts.
 *
 * Builders who cannot create content start at the Build home. Everyone else
 * starts at the Edit home.
 */
export const useHomePath = (): string =>
  canBuild() && !canCreateContent() ? BUILD_HOME_PATH : EDIT_HOME_PATH;

/**
 * Returns the active workspace mode, and a function to switch it.
 *
 * Switching navigates: "edit" goes back to the page to return to (or the Edit
 * home), and "build" goes to the Build home. Opening a panel never changes the
 * mode.
 *
 * @see getWorkspaceMode()
 */
const useWorkspaceMode = () => {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { returnToPage } = useReturnTo();

  const mode = getWorkspaceMode(pathname, search);
  // The side menu and side panels follow this, so opening the brand kit over
  // a page does not swap their tools.
  const routeMode = getRouteMode(pathname, search);
  const canSwitch = canBuild() && !pathname.startsWith('/segments');
  // Build screens show the Build bar. Users who may not build only get the
  // Build home's fallback card there, without the bar.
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
      navigate(BUILD_HOME_PATH);
    },
    [mode, navigate, returnToPage],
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
