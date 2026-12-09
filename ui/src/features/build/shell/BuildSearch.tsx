import { useEffect, useMemo, useRef, useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { useNavigate } from 'react-router';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Dialog,
  Flex,
  Kbd,
  Text,
  TextField,
  VisuallyHidden,
} from '@radix-ui/themes';

import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  useCodeComponentItems,
  useContentTemplateItems,
  usePageTemplateItems,
  usePatternItems,
} from '@/features/build/shell/BuildItemCrumbs';
import { useBuildSectionAccess } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import { useGetBrandKitQuery } from '@/services/brandKit';

import type { KeyboardEvent } from 'react';
import type { BuildItem } from '@/features/build/shell/BuildItemCrumbs';

import styles from './BuildShell.module.css';

// How many results show at a time.
const MAX_RESULTS = 50;

interface SearchResult extends BuildItem {
  // The item's kind, e.g. "Code component".
  kind: string;
}

/**
 * Returns every item Build can open, labeled with its kind.
 *
 * Only the kinds the user may use are listed. The lists are those Build's
 * navigation counts and its sections show, from the query cache.
 */
const useSearchResults = (): SearchResult[] => {
  const isPermitted = useBuildSectionAccess();
  const codeComponents = useCodeComponentItems({
    skip: !isPermitted('components'),
  });
  const patterns = usePatternItems({ skip: !isPermitted('patterns') });
  const contentTemplates = useContentTemplateItems({
    skip: !isPermitted('content-templates'),
  });
  const pageTemplates = usePageTemplateItems({
    skip: !isPermitted('page-templates'),
  });
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID, {
    skip: !isPermitted('brand-kit'),
  });
  return useMemo(() => {
    const ofKind = (kind: string, items: BuildItem[]) =>
      items.map((item) => ({ ...item, kind }));
    return [
      ...ofKind(
        'Code component',
        isPermitted('components') ? codeComponents : [],
      ),
      ...ofKind('Pattern', isPermitted('patterns') ? patterns : []),
      ...ofKind(
        'Content template',
        isPermitted('content-templates') ? contentTemplates : [],
      ),
      ...ofKind(
        'Page template',
        isPermitted('page-templates') ? pageTemplates : [],
      ),
      ...ofKind(
        'Color',
        isPermitted('brand-kit')
          ? (brandKit?.colors ?? []).map((color) => ({
              id: color.id,
              label: color.name,
              path: `${BUILD_PATH}/brand-kit`,
            }))
          : [],
      ),
    ];
  }, [
    isPermitted,
    codeComponents,
    patterns,
    contentTemplates,
    pageTemplates,
    brandKit,
  ]);
};

/**
 * The search field and results, while the search is open.
 */
const BuildSearchResults = ({ onClose }: { onClose: () => void }) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const results = useSearchResults();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return results
      .filter(
        (result) =>
          !term ||
          result.label.toLowerCase().includes(term) ||
          result.id.toLowerCase().includes(term),
      )
      .sort((a, b) => {
        // Names that start with the term first.
        const aStarts = a.label.toLowerCase().startsWith(term);
        const bStarts = b.label.toLowerCase().startsWith(term);
        return Number(bStarts) - Number(aStarts);
      })
      .slice(0, MAX_RESULTS);
  }, [results, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const open = (result: SearchResult, toItemPage: boolean) => {
    onClose();
    navigate(
      withFrom(
        toItemPage && result.itemPath ? result.itemPath : result.path,
        from,
      ),
    );
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, matches.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && matches[active]) {
      event.preventDefault();
      open(matches[active], event.altKey);
    }
  };

  return (
    <>
      <TextField.Root
        size="3"
        autoFocus
        placeholder="Search code components, patterns, templates and colors…"
        aria-label="Search Build"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-expanded
        aria-controls="canvas-build-search-results"
        aria-activedescendant={
          matches[active] ? `canvas-build-search-${active}` : undefined
        }
      >
        <TextField.Slot>
          <MagnifyingGlassIcon />
        </TextField.Slot>
      </TextField.Root>
      <div
        ref={listRef}
        id="canvas-build-search-results"
        role="listbox"
        aria-label="Results"
        className={styles.searchResults}
      >
        {matches.map((result, index) => (
          <div
            key={`${result.kind}:${result.id}`}
            id={`canvas-build-search-${index}`}
            data-index={index}
            role="option"
            aria-selected={index === active}
            className={styles.searchResult}
            onMouseMove={() => setActive(index)}
            onClick={(event) => open(result, event.altKey)}
          >
            <Text size="2" truncate>
              {result.label}
            </Text>
            <Badge size="1" color="gray" variant="soft">
              {result.kind}
            </Badge>
          </div>
        ))}
        {matches.length === 0 && (
          <Text as="p" size="2" color="gray" m="3">
            {query ? 'Nothing matches.' : 'Nothing to open yet.'}
          </Text>
        )}
      </div>
      <Flex gap="3" mt="2" wrap="wrap">
        <Text size="1" color="gray">
          <Kbd>Enter</Kbd> opens the editor
        </Text>
        <Text size="1" color="gray">
          <Kbd>⌥ Enter</Kbd> opens its page
        </Text>
      </Flex>
    </>
  );
};

/**
 * "Search Build ⌘K": finds any item of Build and opens it.
 *
 * A popover over every kind of Build item: code components, patterns,
 * content templates, page templates and colors, each labeled with its kind.
 * Enter opens the item's editor, ⌥Enter its item page where it has one. It
 * searches the lists Build has already loaded: there is no search request.
 * ⌘K (Ctrl+K) opens it anywhere in Build, also in an editor, where the
 * button isn't shown.
 *
 * @param showButton
 *   (optional) Whether to show the top bar's button. Defaults to true.
 */
const BuildSearch = ({ showButton = true }: { showButton?: boolean }) => {
  const [isOpen, setIsOpen] = useState(false);
  // Where focus was, to give it back on close: e.g. the code editor, which
  // has no button to give it to.
  const previousFocus = useRef<HTMLElement | null>(null);
  const handleOpenChange = (open: boolean) => {
    if (open && !isOpen) {
      previousFocus.current = document.activeElement as HTMLElement | null;
    }
    setIsOpen(open);
  };
  useHotkeys('mod+k', () => handleOpenChange(true), {
    enableOnFormTags: true,
    enableOnContentEditable: true,
    preventDefault: true,
  });

  return (
    <Dialog.Root open={isOpen} onOpenChange={handleOpenChange}>
      {showButton && (
        <Dialog.Trigger>
          <Button
            size="1"
            variant="surface"
            color="gray"
            className={styles.searchButton}
            // Narrow top bars hide the label.
            aria-label="Search Build"
            data-testid="canvas-build-search"
          >
            <MagnifyingGlassIcon />
            <span className={styles.searchLabel}>Search Build</span>
            <Kbd size="1">⌘K</Kbd>
          </Button>
        </Dialog.Trigger>
      )}
      <Dialog.Content
        size="2"
        maxWidth="560px"
        className={styles.searchDialog}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          const previous = previousFocus.current;
          previousFocus.current = null;
          if (previous?.isConnected && previous !== document.body) {
            event.preventDefault();
            previous.focus();
          }
        }}
      >
        <VisuallyHidden>
          <Dialog.Title>Search Build</Dialog.Title>
        </VisuallyHidden>
        {isOpen && <BuildSearchResults onClose={() => setIsOpen(false)} />}
      </Dialog.Content>
    </Dialog.Root>
  );
};

export default BuildSearch;
