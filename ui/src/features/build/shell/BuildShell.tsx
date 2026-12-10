import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { toast } from 'sonner';
import { Theme } from '@radix-ui/themes';

import Dialogs from '@/app/Dialogs';
import SideMenu from '@/components/sideMenu/SideMenu';
import PrimaryPanel from '@/components/sidePanel/PrimaryPanel';
import {
  canChooseEditModeKit,
  canChooseFolderInEditMode,
} from '@/features/build/editModeKit';
import { CodeComponentsOffRedirect } from '@/features/build/sections/components';
import BuildNav from '@/features/build/shell/BuildNav';
import { useBuildRoute } from '@/features/build/shell/buildRoute';
import { NoSectionAccess } from '@/features/build/shell/buildSectionPages';
import {
  BUILD_FALLBACK_ORDER,
  getBuildSection,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import BuildTopbar from '@/features/build/shell/BuildTopbar';
import {
  useRecordBuildLocation,
  useWorkspaceReturn,
} from '@/features/build/shell/workspaceReturn';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { EDIT_HOME_PATH } from '@/hooks/useReturnTo';
import { canBuild, useHasModeExtensions } from '@/hooks/useWorkspaceMode';
import { hasPermission } from '@/utils/permissions';

import type { CSSProperties } from 'react';

import styles from './BuildShell.module.css';

// The width of the rail that replaces the navigation in an editor.
const RAIL_WIDTH = '48px';

/**
 * Whether the current user may open Build at all.
 *
 * Users who may only edit patterns get Build on a pattern, without the
 * Edit | Build switch.
 *
 * @todo Spec section 4 sends users without canBuild() to /editor: get a product decision on pattern-only users, who would lose pattern editing.
 *
 * @see canBuild()
 */
export const canOpenBuild = (): boolean =>
  canBuild() || hasPermission('patterns');

/**
 * Whether the current user may change anything in Editors' library.
 *
 * Others only see it.
 */
const canChangeEditorsLibrary = (): boolean =>
  canChooseEditModeKit('component') ||
  canChooseEditModeKit('pattern') ||
  canChooseFolderInEditMode();

/**
 * /build: goes to the last section, or else the first one the user may use.
 *
 * Editors' library is skipped as a first section for users who may only see
 * it, unless it is the only one. A user who may use no section goes to the
 * Edit home, with a message, and never back to /build.
 */
export const BuildIndexRedirect = () => {
  const { search } = useLocation();
  const { lastBuildSection } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const permitted = BUILD_FALLBACK_ORDER.filter(isPermitted);
  const target =
    permitted.find((id) => id === lastBuildSection) ??
    permitted.find((id) => id !== 'library' || canChangeEditorsLibrary()) ??
    permitted[0];

  useEffect(() => {
    if (!target) {
      toast.info("You don't have access to any part of Build.");
    }
  }, [target]);

  if (!target) {
    return <Navigate to={EDIT_HOME_PATH} replace />;
  }
  // Keep ?from=, the page Build was entered from.
  return <Navigate to={`${getBuildSection(target)?.path}${search}`} replace />;
};

/**
 * The Build workspace: its own top bar, navigation and content area.
 *
 * It is the layout route of Build's sections (/build/*), of the editors of
 * Build's items (code components, patterns, content templates and page
 * templates) and of page extensions that appear in Build. The routes tell it
 * their section, and whether they edit an item, in their route handle.
 *
 * On sections and item pages the navigation is expanded. While an item's
 * editor is open, it narrows to a rail. Canvas editors then get the side
 * panel limited to Add and Layers, and the code editor its extensions.
 *
 * The violet accent wraps Build's chrome only: the top bar, the navigation,
 * the section pages and the dialogs. The editors render outside it, so the
 * canvas, its outlines and the code editor look as in Edit.
 *
 * Section routes the user may not use show a message, with the navigation
 * still usable. Code components, which are off while a headless frontend is
 * set, go to Headless frontends instead. The server enforces every
 * permission.
 *
 * @see useBuildRoute()
 * @see features/build/shell/workspaceReturn.ts
 */
const BuildShell = () => {
  const { section, editor: isEditor } = useBuildRoute();
  const isPermitted = useBuildSectionAccess();
  const { hasModeExtensions } = useHasModeExtensions('build');
  const { from } = useWorkspaceReturn();
  const headlessSettings = useCanvasHeadlessSettings();
  const mayOpenBuild = canOpenBuild();
  useRecordBuildLocation(section ?? null, mayOpenBuild);

  if (!mayOpenBuild) {
    // Back to the page the link came from, if any.
    return <Navigate to={from ?? EDIT_HOME_PATH} replace />;
  }

  const isCodeEditor = !!isEditor && section === 'components';
  // Build extensions (such as code-editor ones) assume an open component:
  // they stay in the code editor.
  let panels: string[] = [];
  if (isCodeEditor) {
    panels = hasModeExtensions ? ['extensions'] : [];
  } else if (isEditor) {
    panels = ['library', 'layers'];
  }
  const isDenied = !!section && !isEditor && !isPermitted(section);
  // Code components and Global CSS are off while a headless frontend is set:
  // their deep links go to Headless frontends.
  const isCodeComponentsOff =
    isDenied &&
    (section === 'components' || section === 'global-css') &&
    (headlessSettings?.frontends.length ?? 0) > 0;

  return (
    <div
      className={styles.shell}
      data-testid="canvas-build-shell"
      // The rail stands in for Edit's side menu, so the editors' width
      // calculations keep working.
      style={
        {
          '--side-menu-width': isEditor ? RAIL_WIDTH : 'var(--build-nav-width)',
        } as CSSProperties
      }
    >
      <BuildTopbar />
      <BuildNav
        variant={isEditor ? 'rail' : 'expanded'}
        tools={panels.length ? <SideMenu panels={panels} /> : undefined}
      />
      {isEditor && <PrimaryPanel panels={panels} />}
      <div className={styles.main}>
        {isEditor ? (
          <Outlet />
        ) : (
          <Theme asChild accentColor="violet">
            <div className={styles.content}>
              {isCodeComponentsOff && <CodeComponentsOffRedirect />}
              {isDenied && !isCodeComponentsOff && (
                <NoSectionAccess section={section} />
              )}
              {!isDenied && <Outlet />}
            </div>
          </Theme>
        )}
      </div>
      {/* Dialogs opened from Build's chrome are Build's, even over an
          editor. */}
      <Theme asChild accentColor="violet">
        <div className={styles.dialogs}>
          <Dialogs />
        </div>
      </Theme>
    </div>
  );
};

export default BuildShell;
