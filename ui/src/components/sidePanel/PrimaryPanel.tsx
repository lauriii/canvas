import { useEffect } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Box, Button, Flex, Heading, ScrollArea } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import ExtensionsList from '@/components/extensions/ExtensionsList';
import Code from '@/components/sidePanel/Code';
import Content from '@/components/sidePanel/Content';
import Library from '@/components/sidePanel/Library';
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
import useWorkspaceMode from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import AiWizard from '../aiExtension/AiWizard';
import AiWizardLegacy from '../aiExtension/AiWizardLegacy';

import styles from '@/components/sidePanel/PrimaryPanel.module.css';

/**
 * Side panels that only show on Build routes.
 *
 * The brand kit panel is not listed: it follows ?task=brand-kit, which can
 * open it over any route.
 *
 * @see useBrandKitTask()
 */
const BUILD_PANELS = ['code', 'templates'];

export const PrimaryPanel = () => {
  const activePanel = useAppSelector(selectActivePanel);
  const dispatch = useAppDispatch();
  const offLeftClasses = useHidePanelClasses('left');
  const { mode } = useWorkspaceMode();
  useBrandKitTask();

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
    // A Build panel can be remembered from a Build route, e.g. the Templates
    // panel restored from local storage.
    if (mode === 'edit' && BUILD_PANELS.includes(activePanel)) {
      dispatch(unsetActivePanel());
    }
  }, [activePanel, dispatch, mode]);

  const panelMap: Record<string, string> = {
    library: 'Library',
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
      {!!activePanel && (
        <>
          <Flex align="center" className={styles.header} px="4" flexShrink="0">
            <Heading as="h4" size="2" trim="both">
              {panelMap[activePanel]}
            </Heading>
            <Box ml="auto">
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
                    <Library />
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
