import { useEffect } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  Heading,
  ScrollArea,
  Theme,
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
  const { mode } = useWorkspaceMode();
  const { hasModeExtensions, isLoading: isLoadingExtensions } =
    useHasModeExtensions(mode);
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

  const showSeeAsEditors = activePanel === 'library' && mode === 'build';

  const panel = (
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
            {/* What Edit's Add offers editors, chosen in Build. */}
            {/* A flex box: in a block one, the ghost button's negative
                margins would lift it off the header's center line. */}
            {showSeeAsEditors && (
              <Flex ml="auto" mr="3" align="center">
                <SeeAsEditorsButton />
              </Flex>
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
                    <Library includeHidden={mode === 'build'} />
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
  // In Build, it takes Build's accent, like the rail it opens from.
  return mode === 'build' ? (
    <Theme asChild accentColor="violet">
      {panel}
    </Theme>
  ) : (
    panel
  );
};

export default PrimaryPanel;
