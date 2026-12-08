import { useState } from 'react';
import { Flex, Tabs } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import ComponentList from '@/components/list/ComponentList';
import PatternList from '@/components/list/PatternList';
import LibraryToolbar from '@/components/sidePanel/LibraryToolbar';
import {
  selectLibraryTab,
  setLibraryTab,
} from '@/features/ui/primaryPanelSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useDebounce from '@/hooks/useDebounce';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ComponentVisibility } from '@/components/list/ComponentList';

import styles from './Library.module.css';

interface LibraryProps {
  /**
   * Edit's Library, titled "Add": items can only be inserted. There is no New
   * menu, no Rename or Delete, and folders can't be managed. Users who may
   * change an item get one link per row: "Change for all pages" for a code
   * component, "Change for new uses" for a pattern.
   */
  insertOnly?: boolean;
}

/**
 * The components and patterns that can be added to a layout.
 *
 * In Build it also manages them: New, Rename, Delete and folders.
 */
const Library = ({ insertOnly = false }: LibraryProps) => {
  const dispatch = useAppDispatch();
  // Other places, such as the Build home, can open a tab.
  const tab = useAppSelector(selectLibraryTab) ?? 'components';
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);
  const headlessSettings = useCanvasHeadlessSettings();
  const canAccessHeadlessPreview =
    getCanvasSettings().canAccessHeadlessPreview === true;
  const externalComponentsOnly =
    canAccessHeadlessPreview && (headlessSettings?.frontends.length ?? 0) > 0;
  const componentVisibility: ComponentVisibility = !canAccessHeadlessPreview
    ? 'non-external-only'
    : externalComponentsOnly
      ? 'external-only'
      : 'non-external-and-fallback-external';

  return (
    <>
      <Tabs.Root
        value={tab}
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
                type={'component'}
                searchTerm={searchTerm}
                onSearch={setSearchTerm}
                showNewMenu={!insertOnly && !externalComponentsOnly}
              />
              <ComponentList
                searchTerm={debouncedSearchTerm}
                visibility={componentVisibility}
                insertOnly={insertOnly}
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
                type={'pattern'}
                searchTerm={searchTerm}
                onSearch={setSearchTerm}
                showNewMenu={!insertOnly}
              />
              <PatternList
                searchTerm={debouncedSearchTerm}
                frontendComponentsOnly={externalComponentsOnly}
                insertOnly={insertOnly}
              />
            </ErrorBoundary>
          </Tabs.Content>
        </Flex>
      </Tabs.Root>
    </>
  );
};

export default Library;
