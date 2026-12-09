import { useEffect, useState } from 'react';
import { Flex, Tabs } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import ComponentList from '@/components/list/ComponentList';
import PatternList, { useListedPatterns } from '@/components/list/PatternList';
import { ViewingAsEditorNotice } from '@/components/sidePanel/LibraryPreviewAsEditor';
import LibraryToolbar from '@/components/sidePanel/LibraryToolbar';
import {
  selectLibraryTab,
  setLibraryTab,
} from '@/features/ui/primaryPanelSlice';
import useDebounce from '@/hooks/useDebounce';
import { useLibraryComponentVisibility } from '@/hooks/useLibraryComponentVisibility';

import styles from './Library.module.css';

interface LibraryProps {
  /**
   * Build's canvas editors: lists every component and pattern, including
   * those hidden from editors, as page templates may need them (System blocks,
   * for example). It opens on Components, and doesn't keep that default.
   *
   * Otherwise this is Edit's Library: it lists what Edit offers. It opens on
   * Patterns when Edit offers any, as starting from a pattern is quicker than
   * assembling components. Hidden patterns listed for users who choose what
   * editors can add don't count. That is decided once the patterns are
   * listed, and kept while the listing changes, so the tab doesn't move.
   *
   * A tab the user chooses in Build stays chosen in Edit, and the other way
   * around, while the Library stays open, for example after "See as editors".
   *
   * @see choosesEditModeKitInEdit()
   */
  includeHidden?: boolean;
}

/**
 * The components and patterns that can be added to a layout: the "Add" panel.
 *
 * Items can only be inserted. There is no New menu, no Rename or Delete, and
 * folders can't be managed: Build's sections do that. Users who may change an
 * item get one link per row: "Change for all pages" for a code component,
 * "Change for new uses" for a pattern. Users who may administer components
 * but can't reach Build also choose here what editors can add.
 *
 * @see ui/src/features/build/editModeKit.ts
 */
const Library = ({ includeHidden = false }: LibraryProps) => {
  const dispatch = useAppDispatch();
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);
  const { visibility: componentVisibility, externalComponentsOnly } =
    useLibraryComponentVisibility();
  const { offeredCount: offeredPatternCount, isLoading: patternsLoading } =
    useListedPatterns({
      frontendComponentsOnly: externalComponentsOnly,
      includeHidden,
    });
  // The tab is kept in the store, so it stays chosen while the Library moves
  // between Build and Edit. Opening the Library forgets the tab chosen last
  // time.
  // @see setActivePanel()
  const chosenTab = useAppSelector(selectLibraryTab);
  // Edit's default waits for the patterns: no tab shows until then.
  const defaultTab = includeHidden
    ? 'components'
    : patternsLoading
      ? null
      : offeredPatternCount > 0
        ? 'patterns'
        : 'components';
  const tab = chosenTab ?? defaultTab;
  // Keep Edit's default once chosen, so later listing changes don't move it.
  // Build's default is not kept: "See as editors" opens Edit's own default,
  // to show what editors get. A tab the user chooses is kept in both.
  useEffect(() => {
    if (!includeHidden && chosenTab === null && defaultTab !== null) {
      dispatch(setLibraryTab(defaultTab));
    }
  }, [includeHidden, chosenTab, defaultTab, dispatch]);

  return (
    <>
      {!includeHidden && <ViewingAsEditorNotice />}
      <Tabs.Root
        value={tab ?? ''}
        onValueChange={(value) => dispatch(setLibraryTab(value))}
      >
        <Tabs.List justify="start" mt="-2" size="1">
          <Tabs.Trigger
            value="components"
            data-testid="canvas-library-components-tab-select"
          >
            Components
          </Tabs.Trigger>
          <Tabs.Trigger
            value="patterns"
            data-testid="canvas-library-patterns-tab-select"
          >
            Patterns
          </Tabs.Trigger>
        </Tabs.List>
        <Flex py="2" className={styles.tabWrapper}>
          <Tabs.Content
            value={'components'}
            className={styles.tabContent}
            data-testid="canvas-library-components-tab-content"
          >
            <ErrorBoundary title="An unexpected error has occurred while fetching components.">
              <LibraryToolbar
                searchTerm={searchTerm}
                onSearch={setSearchTerm}
              />
              <ComponentList
                searchTerm={debouncedSearchTerm}
                visibility={componentVisibility}
                includeHidden={includeHidden}
              />
            </ErrorBoundary>
          </Tabs.Content>
          <Tabs.Content
            value={'patterns'}
            className={styles.tabContent}
            data-testid="canvas-library-patterns-tab-content"
          >
            <ErrorBoundary title="An unexpected error has occurred while fetching patterns.">
              <LibraryToolbar
                searchTerm={searchTerm}
                onSearch={setSearchTerm}
              />
              <PatternList
                searchTerm={debouncedSearchTerm}
                frontendComponentsOnly={externalComponentsOnly}
                includeHidden={includeHidden}
              />
            </ErrorBoundary>
          </Tabs.Content>
        </Flex>
      </Tabs.Root>
    </>
  );
};

export default Library;
