import { useEffect } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  ScrollArea,
} from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import ExtensionsList from '@/components/extensions/ExtensionsList';
import Code from '@/components/sidePanel/Code';
import Content from '@/components/sidePanel/Content';
import Library from '@/components/sidePanel/Library';
import { SeeAsEditorsButton } from '@/components/sidePanel/LibraryPreviewAsEditor';
import Pages from '@/components/sidePanel/Pages';
import Templates from '@/components/sidePanel/Templates';
import BrandKitPanel from '@/features/brandKit/BrandKitPanel';
import useBrandKitTask from '@/features/brandKit/useBrandKitTask';
import Layers from '@/features/layout/layers/Layers';
import {
  selectActivePanel,
  unsetActivePanel,
} from '@/features/ui/primaryPanelSlice';
import useHidePanelClasses from '@/hooks/useHidePanelClasses';
import useWorkspaceMode, {
  useHasModeExtensions,
} from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import AiWizard from '../aiExtension/AiWizard';
import AiWizardLegacy from '../aiExtension/AiWizardLegacy';

import type { WorkspaceMode } from '@/hooks/useWorkspaceMode';

import styles from '@/components/sidePanel/PrimaryPanel.module.css';

/**
 * Side panels that only show on routes of one mode.
 *
 * The brand kit panel is not listed: it follows ?task=brand-kit, which can
 * open it over any route. The Extensions panel closes when the mode has no
 * extensions.
 *
 * @see SideMenu
 * @see useBrandKitTask()
 */
const MODE_PANELS: Record<WorkspaceMode, string[]> = {
  edit: ['pages', 'content'],
  build: ['code', 'templates'],
};

interface PrimaryPanelProps {
  /**
   * The panels it may show, e.g. Add and Layers in Build's canvas editors.
   * Any other panel closes. All panels when left out.
   *
   * @see BuildShell
   */
  panels?: string[];
}

export const PrimaryPanel = ({ panels }: PrimaryPanelProps) => {
  const activePanel = useAppSelector(selectActivePanel);
  const dispatch = useAppDispatch();
  const offLeftClasses = useHidePanelClasses('left');
  // The route's mode. The brand kit opened over a page keeps the panels of
  // the mode it was opened from.
  // @see getRouteMode()
  const { routeMode } = useWorkspaceMode();
  const { hasModeExtensions, isLoading: isLoadingExtensions } =
    useHasModeExtensions(routeMode);
  useBrandKitTask();
  const isAllowed = !panels || panels.includes(activePanel);

  useEffect(() => {
    if (
      activePanel === 'templates' &&
      !hasPermission('contentTemplates') &&
      !hasPermission('pageVariants')
    ) {
      dispatch(unsetActivePanel());
    }
    if (activePanel === 'brandKit' && !hasPermission('brandKit')) {
      dispatch(unsetActivePanel());
    }
    if (activePanel && !isAllowed) {
      dispatch(unsetActivePanel());
    }
    // A panel can be remembered from a route of the other mode, e.g. the
    // Templates panel restored from local storage.
    const otherMode = routeMode === 'edit' ? 'build' : 'edit';
    if (MODE_PANELS[otherMode].includes(activePanel)) {
      dispatch(unsetActivePanel());
    }
    // Each mode lists its own extensions. Like the side menu's Extensions
    // item, the panel goes when the mode has none.
    if (
      activePanel === 'extensions' &&
      !hasModeExtensions &&
      !isLoadingExtensions
    ) {
      dispatch(unsetActivePanel());
    }
  }, [
    activePanel,
    dispatch,
    routeMode,
    hasModeExtensions,
    isLoadingExtensions,
    isAllowed,
  ]);

  const showSeeAsEditors = activePanel === 'library' && routeMode === 'build';

  const panelMap: Record<string, string> = {
    // Edit's Library only adds to the page; Build's also manages the catalog.
    library: 'Add',
    layers: 'Layers',
    brandKit: 'Brand kit',
    code: 'Code',
    extensions: 'Extensions',
    aiWizard: 'AI',
    templates: 'Templates',
    pages: 'Pages',
    content: 'Content',
  };

  return (
    <Flex
      className={clsx(styles.primaryPanel, ...offLeftClasses)}
      data-testid="canvas-primary-panel"
      direction="column"
    >
      {!!activePanel && isAllowed && (
        <>
          <Flex
            align="center"
            gap="2"
            className={styles.header}
            px="4"
            flexShrink="0"
          >
            <Heading as="h4" size="2" trim="both">
              {panelMap[activePanel]}
            </Heading>
            {/* In Build, so an open template does not read as a page. */}
            {routeMode === 'build' && (
              <Badge size="1" color="violet" data-testid="canvas-build-label">
                Build
              </Badge>
            )}
            {/* Build's Library chooses what Edit's offers: this shows it. */}
            {showSeeAsEditors && (
              <Box ml="auto" mr="3">
                <SeeAsEditorsButton />
              </Box>
            )}
            <Box ml={showSeeAsEditors ? undefined : 'auto'}>
              <Button
                ml="auto"
                mr="0"
                variant="ghost"
                size="1"
                highContrast
                onClick={() => dispatch(unsetActivePanel())}
              >
                <Cross2Icon />
              </Button>
            </Box>
          </Flex>
          <Box flexGrow="1" className={styles.scrollArea}>
            <ScrollArea scrollbars="vertical">
              <Box p="4" className="primaryPanelContent">
                {activePanel === 'library' && (
                  <ErrorBoundary>
                    <Library insertOnly={routeMode === 'edit'} />
                  </ErrorBoundary>
                )}
                {activePanel === 'layers' && (
                  <ErrorBoundary>
                    <Layers />
                  </ErrorBoundary>
                )}
                {activePanel === 'code' && (
                  <ErrorBoundary>
                    <Code />
                  </ErrorBoundary>
                )}
                {activePanel === 'brandKit' && hasPermission('brandKit') && (
                  <ErrorBoundary>
                    <BrandKitPanel />
                  </ErrorBoundary>
                )}
                {activePanel === 'pages' && (
                  <ErrorBoundary>
                    <Pages />
                  </ErrorBoundary>
                )}
                {activePanel === 'content' && (
                  <ErrorBoundary>
                    <Content />
                  </ErrorBoundary>
                )}
                {activePanel === 'extensions' && (
                  <ErrorBoundary>
                    <ExtensionsList />
                  </ErrorBoundary>
                )}
                {/* @todo Remove the unreachable aiWizard branch, see https://git.drupalcode.org/project/canvas/-/work_items/3592482 */}
                {activePanel === 'aiWizard' && (
                  <ErrorBoundary>
                    {getCanvasSettings()?.aiLegacyMode ? (
                      <AiWizardLegacy />
                    ) : (
                      <AiWizard />
                    )}
                  </ErrorBoundary>
                )}
                {activePanel === 'templates' &&
                  (hasPermission('contentTemplates') ||
                    hasPermission('pageVariants')) && (
                    <ErrorBoundary>
                      <Templates />
                    </ErrorBoundary>
                  )}
              </Box>
            </ScrollArea>
          </Box>
        </>
      )}
    </Flex>
  );
};

export default PrimaryPanel;
