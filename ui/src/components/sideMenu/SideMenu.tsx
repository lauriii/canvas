import { useCallback } from 'react';
import clsx from 'clsx';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import CmsIcon from '@assets/icons/cms.svg?react';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import HeadlessIcon from '@assets/icons/headless.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  CodeIcon,
  Component1Icon,
  DashboardIcon,
  FileTextIcon,
  LayersIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import { Button, Flex, Tooltip } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  brandKitLocation,
  useBrandKitPreviewPage,
} from '@/features/brandKit/useBrandKitTask';
import { unsetActiveExtension } from '@/features/extensions/extensionsSlice';
import { setDialogClosed } from '@/features/ui/dialogSlice';
import {
  selectActivePanel,
  setActivePanel,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useWorkspaceMode, {
  BUILD_HOME_PATH,
  canBuild,
  getBuildOrigin,
  isExtensionInMode,
  TASK_FROM_PARAM,
  useHasModeExtensions,
} from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type { PageExtension } from '@drupal-canvas/types';

import styles from './SideMenu.module.css';

interface SideMenuButton {
  type: 'button';
  id: string;
  icon: React.ReactNode;
  label: string;
  enabled?: boolean;
  hidden?: boolean;
}
interface SideMenuLink {
  type: 'link';
  id: string;
  href: string;
  icon: React.ReactNode;
  label: string;
  hidden?: boolean;
}
interface SideMenuSeparator {
  type: 'separator';
  hidden?: boolean;
}
type SideMenuItem = SideMenuButton | SideMenuLink | SideMenuSeparator;
interface SideMenuProps {
  /**
   * Lists only these panel buttons, e.g. Add and Layers at the top of Build's
   * rail while a canvas editor is open. The whole menu when left out.
   *
   * @see BuildNav
   */
  panels?: string[];
}

/**
 * The side menu, split by workspace mode.
 *
 * Edit lists what changes the page being edited: Add, Layers, Pages, Content
 * and Edit extensions. Build lists every Build tool the user may use:
 * Overview (the Build home), Layers, Library, Templates, Code, Brand kit,
 * Headless frontends and Build extensions. Extensions appear in the modes
 * they declare, or else the mode of their type (see getExtensionModes()).
 * Build links an extension in both modes with the Build route it is opened
 * from, so its page stays in Build. The items follow the route, not a
 * task opened over it, so opening the brand kit over a page keeps Edit's. The
 * brand kit opened from a Build route over a page keeps Build's.
 *
 * With `panels`, it lists only those of Edit's panel buttons, as a column
 * embedded in Build's rail.
 *
 * @see getRouteMode()
 * @see useWorkspaceMode()
 */
export const SideMenu: React.FC<SideMenuProps> = ({ panels }) => {
  const activePanel = useAppSelector(selectActivePanel);
  const pageExtensions: PageExtension[] =
    getCanvasSettings()?.pageExtensions ?? [];
  const headlessSettings = useCanvasHeadlessSettings();
  const externalComponentsOnly = (headlessSettings?.frontends.length ?? 0) > 0;
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  // Build tools show on Build routes. The brand kit opened over a page does
  // not change the items, so they don't swap while it is open.
  const { routeMode } = useWorkspaceMode();
  const isEditMode = routeMode === 'edit';
  // Each mode lists its own extensions.
  const { hasModeExtensions } = useHasModeExtensions(routeMode);
  // Page extensions are listed in the modes they appear in.
  const modePageExtensions = pageExtensions.filter((extension) =>
    isExtensionInMode(extension, routeMode),
  );
  const { previewPage: brandKitPreviewPage } = useBrandKitPreviewPage();

  const { pathname, search } = useLocation();
  const params = useParams();
  const segments = pathname.split('/').filter(Boolean); // removes empty strings
  const hasActiveEditorFrame =
    (segments.includes('editor') && params.entityId !== undefined) ||
    (segments.includes('template') && params.previewEntityId !== undefined) ||
    (segments[0] === 'pattern' && params.patternId !== undefined);
  const isOnExtensionPage = segments[0] === 'app';

  // Page extensions replace the editor, so a modal extension is closed too.
  const handlePageExtensionClick = useCallback(() => {
    dispatch(unsetActivePanel());
    dispatch(setDialogClosed('extension'));
    dispatch(unsetActiveExtension());
  }, [dispatch]);

  const handleMenuClick = useCallback(
    (panelId: string) => {
      // The brand kit opens with ?task=brand-kit, over the current route.
      // @see useBrandKitTask()
      if (panelId === 'brandKit' && activePanel !== 'brandKit') {
        navigate(brandKitLocation(pathname, search, brandKitPreviewPage));
        return;
      }
      // An extension page has no panels: open the panel on the home of the
      // mode, as PrimaryPanel closes panels of the other mode.
      if (isOnExtensionPage) {
        dispatch(setActivePanel(panelId));
        navigate(isEditMode ? '/' : BUILD_HOME_PATH);
        return;
      }
      if (activePanel === panelId) {
        dispatch(unsetActivePanel());
        return;
      }
      dispatch(setActivePanel(panelId));
    },
    [
      dispatch,
      activePanel,
      isOnExtensionPage,
      isEditMode,
      navigate,
      pathname,
      search,
      brandKitPreviewPage,
    ],
  );

  const layersItem: SideMenuButton = {
    type: 'button',
    id: 'layers',
    icon: <LayersIcon />,
    label: 'Layers',
    enabled: hasActiveEditorFrame,
  };
  const extensionItems: SideMenuItem[] = [
    {
      type: 'separator',
      hidden: !hasModeExtensions && modePageExtensions.length === 0,
    },
    {
      type: 'button',
      id: 'extensions',
      icon: <ExtensionIcon />,
      label: 'Extensions',
      enabled: true,
      hidden: !hasModeExtensions,
    },
    ...modePageExtensions.map((ext): SideMenuLink => ({
      type: 'link',
      id: `page-ext-${ext.id}`,
      // In Build, an extension in both modes is opened with the Build route
      // it was opened from, so its page stays in Build.
      // @see getExtensionOrigin()
      href:
        isEditMode || !isExtensionInMode(ext, 'edit')
          ? `/app/${ext.id}`
          : `/app/${ext.id}?${new URLSearchParams({
              [TASK_FROM_PARAM]:
                getBuildOrigin(pathname, search) ?? BUILD_HOME_PATH,
            })}`,
      icon: ext.icon ? (
        <span
          className={styles.maskIcon}
          style={{
            maskImage: `url(${ext.icon})`,
            WebkitMaskImage: `url(${ext.icon})`,
          }}
        />
      ) : (
        <ExtensionIcon />
      ),
      label: ext.name,
    })),
  ];

  // Edit: making and updating pages and content.
  const editItems: SideMenuItem[] = [
    {
      type: 'button',
      id: 'library',
      icon: <PlusIcon />,
      label: 'Add',
      enabled: true,
    },
    layersItem,
    { type: 'separator' },
    {
      type: 'button',
      id: 'pages',
      icon: <FileTextIcon />,
      label: 'Pages',
      enabled: true,
    },
    {
      type: 'button',
      id: 'content',
      icon: <CmsIcon />,
      label: 'Content',
      enabled: true,
    },
    ...extensionItems,
  ];

  // Build: the parts every page uses. Every Build tool the user may use is
  // listed, whatever part is open, so builders move between parts directly.
  const buildItems: SideMenuItem[] = [
    {
      type: 'link',
      id: 'overview',
      href: BUILD_HOME_PATH,
      icon: <DashboardIcon />,
      label: 'Overview',
      // Users who may only edit patterns get Build on a pattern, but not the
      // Build home.
      hidden: !canBuild(),
    },
    layersItem,
    {
      type: 'button',
      id: 'library',
      icon: <Component1Icon />,
      label: 'Library',
      enabled: true,
    },
    { type: 'separator' },
    {
      type: 'button',
      id: 'templates',
      icon: <TemplateIcon />,
      label: 'Templates',
      enabled: true,
      // The panel holds content templates and page templates; show it when
      // the user may manage either.
      hidden:
        !hasPermission('contentTemplates') && !hasPermission('pageVariants'),
    },
    {
      type: 'button',
      id: 'code',
      icon: <CodeIcon />,
      label: 'Code',
      enabled: true,
      hidden: externalComponentsOnly || !hasPermission('codeComponents'),
    },
    {
      type: 'button',
      id: 'brandKit',
      icon: <BrandKitIcon />,
      label: 'Brand kit',
      enabled: true,
      hidden: !hasPermission('brandKit'),
    },
    {
      type: 'link',
      id: 'headless',
      href: '/headless/',
      icon: <HeadlessIcon />,
      label: 'Headless frontends',
      // Injected when the user may administer the Canvas Headless frontend
      // list. Unlike the preview settings, this flag is present before the
      // first frontend is configured.
      hidden: !getCanvasSettings()?.canAdministerHeadlessFrontends,
    },
    ...extensionItems,
  ];

  const menuItems = panels
    ? editItems.filter(
        (item) => item.type === 'button' && panels.includes(item.id),
      )
    : isEditMode
      ? editItems
      : buildItems;

  return (
    <Flex
      gap="2"
      className={clsx(styles.sideMenu, panels && styles.panelsOnly)}
      data-testid="canvas-side-menu"
    >
      {menuItems
        .filter((item) => !item.hidden)
        .map((item, index) => {
          if (item.type === 'separator') {
            return <hr key={index} className={styles.separator} />;
          }
          if (item.type === 'link') {
            const [itemPath] = item.href.split('?');
            const isActive =
              pathname === itemPath || pathname.startsWith(`${itemPath}/`);
            return (
              <Tooltip key={item.id} content={item.label} side="right">
                <Button
                  asChild
                  variant="ghost"
                  color="gray"
                  highContrast={true}
                  className={clsx(styles.menuItem, isActive && styles.active)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Link to={item.href} onClick={handlePageExtensionClick}>
                    {item.icon}
                  </Link>
                </Button>
              </Tooltip>
            );
          }
          return (
            <Tooltip key={item.id} content={item.label} side="right">
              <Button
                variant="ghost"
                color="gray"
                highContrast={true}
                disabled={!item.enabled}
                className={clsx(
                  styles.menuItem,
                  !item.enabled && styles.disabled,
                  activePanel === item.id && styles.active,
                )}
                onClick={
                  item.enabled ? () => handleMenuClick(item.id) : undefined
                }
                aria-label={item.label}
              >
                {item.icon}
              </Button>
            </Tooltip>
          );
        })}
    </Flex>
  );
};

export default SideMenu;
