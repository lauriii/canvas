import { useCallback } from 'react';
import clsx from 'clsx';
import { Toolbar } from 'radix-ui';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import CmsIcon from '@assets/icons/cms.svg?react';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import { FileTextIcon, LayersIcon, PlusIcon } from '@radix-ui/react-icons';
import { Button, Flex, Tooltip } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { unsetActiveExtension } from '@/features/extensions/extensionsSlice';
import { setDialogClosed } from '@/features/ui/dialogSlice';
import {
  selectActivePanel,
  setActivePanel,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import useWorkspaceMode, {
  isExtensionInMode,
  useHasModeExtensions,
} from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';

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
 * Edit's side menu: what changes the page being edited.
 *
 * It lists Add, Layers, Pages, Content and Edit's extensions. Extensions
 * appear in the modes they declare, or else the mode of their type (see
 * getExtensionModes()).
 *
 * With `panels`, it lists only those of its panel buttons, as a column
 * embedded in Build's rail: Add and Layers in canvas editors, Extensions in
 * the code editor, for Build's extensions. There they are a vertical toolbar,
 * "Editor panels", apart from Build's navigation: one tab stop, with the
 * arrow keys moving between its toggles.
 *
 * @see BuildNav
 */
export const SideMenu: React.FC<SideMenuProps> = ({ panels }) => {
  const activePanel = useAppSelector(selectActivePanel);
  const pageExtensions: PageExtension[] =
    getCanvasSettings()?.pageExtensions ?? [];
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  // Each mode lists its own extensions: Build's rail lists Build's.
  const { mode } = useWorkspaceMode();
  const { hasModeExtensions } = useHasModeExtensions(mode);
  // Page extensions that appear in Edit. Build's navigation lists Build's.
  const editPageExtensions = pageExtensions.filter((extension) =>
    isExtensionInMode(extension, 'edit'),
  );

  const { pathname } = useLocation();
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
      // An extension page has no panels: open the panel on the Edit home.
      if (isOnExtensionPage) {
        dispatch(setActivePanel(panelId));
        navigate('/');
        return;
      }
      if (activePanel === panelId) {
        dispatch(unsetActivePanel());
        return;
      }
      dispatch(setActivePanel(panelId));
    },
    [dispatch, activePanel, isOnExtensionPage, navigate],
  );

  const editItems: SideMenuItem[] = [
    {
      type: 'button',
      id: 'library',
      icon: <PlusIcon />,
      label: 'Add',
      enabled: true,
    },
    {
      type: 'button',
      id: 'layers',
      icon: <LayersIcon />,
      label: 'Layers',
      enabled: hasActiveEditorFrame,
    },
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
    {
      type: 'separator',
      hidden: !hasModeExtensions && editPageExtensions.length === 0,
    },
    {
      type: 'button',
      id: 'extensions',
      icon: <ExtensionIcon />,
      label: 'Extensions',
      enabled: true,
      hidden: !hasModeExtensions,
    },
    ...editPageExtensions.map((ext): SideMenuLink => ({
      type: 'link',
      id: `page-ext-${ext.id}`,
      href: `/app/${ext.id}`,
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

  const menuItems = panels
    ? editItems.filter(
        (item) => item.type === 'button' && panels.includes(item.id),
      )
    : editItems;

  const entries = menuItems
    .filter((item) => !item.hidden)
    .map((item, index) => {
      if (item.type === 'separator') {
        return <hr key={index} className={styles.separator} />;
      }
      if (item.type === 'link') {
        const isActive =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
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
      const button = (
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
          onClick={item.enabled ? () => handleMenuClick(item.id) : undefined}
          aria-label={item.label}
          aria-pressed={activePanel === item.id}
        >
          {item.icon}
        </Button>
      );
      return (
        <Tooltip key={item.id} content={item.label} side="right">
          {panels ? <Toolbar.Button asChild>{button}</Toolbar.Button> : button}
        </Tooltip>
      );
    });

  // In Build's rail: the editor's panel toggles, as a toolbar.
  if (panels) {
    return (
      <Toolbar.Root
        orientation="vertical"
        aria-label="Editor panels"
        className={clsx(styles.sideMenu, styles.panelsOnly)}
        data-testid="canvas-side-menu"
      >
        {entries}
      </Toolbar.Root>
    );
  }
  return (
    <Flex gap="2" className={styles.sideMenu} data-testid="canvas-side-menu">
      {entries}
    </Flex>
  );
};

export default SideMenu;
