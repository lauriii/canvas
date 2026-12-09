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
import Content from '@/components/sidePanel/Content';
import Library from '@/components/sidePanel/Library';
import { SeeAsEditorsButton } from '@/components/sidePanel/LibraryPreviewAsEditor';
import Pages from '@/components/sidePanel/Pages';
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

import AiWizard from '../aiExtension/AiWizard';
import AiWizardLegacy from '../aiExtension/AiWizardLegacy';

import styles from '@/components/sidePanel/PrimaryPanel.module.css';

// The side panels and their titles. The Library is "Add" in both workspaces.
const PANEL_TITLES: Record<string, string> = {
  library: 'Add',
  layers: 'Layers',
  extensions: 'Extensions',
  aiWizard: 'AI',
  pages: 'Pages',
  content: 'Content',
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
  const { routeMode } = useWorkspaceMode();
  const { hasModeExtensions, isLoading: isLoadingExtensions } =
    useHasModeExtensions(routeMode);
  // A panel can be restored from local storage that no longer exists, such
  // as Build's former Code and Templates panels: their lists are Build's
  // sections now.
  const isAllowed =
    activePanel in PANEL_TITLES && (!panels || panels.includes(activePanel));

  useEffect(() => {
    if (activePanel && !isAllowed) {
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
    hasModeExtensions,
    isLoadingExtensions,
    isAllowed,
  ]);

  const showSeeAsEditors = activePanel === 'library' && routeMode === 'build';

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
              {PANEL_TITLES[activePanel]}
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
              </Box>
            </ScrollArea>
          </Box>
        </>
      )}
    </Flex>
  );
};

export default PrimaryPanel;
