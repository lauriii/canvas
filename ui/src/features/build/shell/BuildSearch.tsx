import { useMemo, useRef, useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { useNavigate } from 'react-router';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import {
  Button,
  Dialog,
  IconButton,
  Kbd,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { BRAND_KIT_ID, COLOR_PARAM } from '@/features/brandKit/constants';
import {
  useCodeComponentItems,
  useContentTemplateItems,
  usePageTemplateItems,
  usePatternItems,
} from '@/features/build/shell/BuildItemCrumbs';
import BuildItemPicker from '@/features/build/shell/BuildItemPicker';
import { useBuildSectionAccess } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import useMediaQuery from '@/hooks/useMediaQuery';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import { useGetBrandKitQuery } from '@/services/brandKit';
import { getCssColorValue } from '@/utils/brandKitColor';
import { getShortcutLabel, isMacPlatform } from '@/utils/shortcuts';

import type {
  BuildItem,
  BuildItems,
} from '@/features/build/shell/BuildItemCrumbs';
import type { PickerHint } from '@/features/build/shell/BuildItemPicker';

import styles from './BuildShell.module.css';

// How many results show at a time.
const MAX_RESULTS = 50;
// Without a search, how many items each kind lists.
const PER_KIND = 5;

interface SearchResult extends BuildItem {
  // The item's kind, e.g. "Code component".
  kind: string;
}

// The kinds of items, and what a group of each is called, in the
// navigation's order.
const KINDS: Record<string, string> = {
  'Code component': 'Code components',
  Pattern: 'Patterns',
  'Content template': 'Content templates',
  'Page template': 'Page templates',
  Color: 'Colors',
};
const KIND_ORDER = Object.values(KINDS);

/**
 * Returns the key hints for the active result: what Enter opens, and ⌥Enter
 * where there is an item page ("Overview") too.
 */
const getHints = (active: SearchResult | undefined): PickerHint[] => [
  { keys: '↑↓', label: 'Move', needsItem: true },
  {
    keys: '↵',
    label: active?.kind === 'Color' ? 'Show in Brand kit' : 'Open editor',
    needsItem: true,
  },
  ...(active?.itemPath
    ? [{ keys: '⌥↵', label: 'Open overview', needsItem: true }]
    : []),
  { keys: 'esc', label: 'Close', end: true },
];

/**
 * Returns every item Build can open, labeled with its kind, and whether
 * they are still loading or failed to.
 *
 * Only the kinds the user may use are listed. The lists are those Build's
 * navigation counts and its sections show, from the query cache.
 */
const useSearchResults = () => {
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
  const brandKit = useGetBrandKitQuery(BRAND_KIT_ID, {
    skip: !isPermitted('brand-kit'),
  });
  const lists: [string, BuildItems | null][] = [
    ['Code component', isPermitted('components') ? codeComponents : null],
    ['Pattern', isPermitted('patterns') ? patterns : null],
    [
      'Content template',
      isPermitted('content-templates') ? contentTemplates : null,
    ],
    ['Page template', isPermitted('page-templates') ? pageTemplates : null],
  ];
  const { data: brandKitData } = brandKit;
  const results = useMemo(
    (): SearchResult[] => [
      ...lists.flatMap(([kind, list]) =>
        (list?.items ?? []).map((item): SearchResult => ({
          ...item,
          kind,
          // Listed by kind, under their full names.
          group: KINDS[kind],
          groupLabel: undefined,
        })),
      ),
      ...(isPermitted('brand-kit') ? (brandKitData?.colors ?? []) : []).map(
        (color) => ({
          id: color.id,
          label: color.name,
          icon: (
            <span
              className={styles.searchSwatch}
              style={{ backgroundColor: getCssColorValue(color.value) }}
            />
          ),
          // Brand kit scrolls to its row.
          path: `${BUILD_PATH}/brand-kit?${COLOR_PARAM}=${encodeURIComponent(color.id)}`,
          kind: 'Color',
          group: KINDS.Color,
        }),
      ),
    ],
    // The lists are memoized by their hooks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isPermitted,
      codeComponents.items,
      patterns.items,
      contentTemplates.items,
      pageTemplates.items,
      brandKitData,
    ],
  );
  const permitted = lists.flatMap(([, list]) => (list ? [list] : []));
  return {
    results,
    isLoading: permitted.some((list) => list.isLoading) || brandKit.isLoading,
    isError: permitted.some((list) => list.isError) || brandKit.isError,
    refetch: () => permitted.forEach((list) => list.refetch()),
  };
};

/**
 * The search field and results, while the search is open.
 */
const BuildSearchResults = ({ onClose }: { onClose: () => void }) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { results, isLoading, isError, refetch } = useSearchResults();

  const open = (result: SearchResult, toItemPage: boolean) => {
    onClose();
    navigate(
      withFrom(
        toItemPage && result.itemPath ? result.itemPath : result.path,
        from,
      ),
    );
  };

  return (
    <BuildItemPicker
      items={results}
      variant="palette"
      label="Search Build"
      placeholder="Search Build…"
      listLabel="Results"
      isLoading={isLoading}
      isError={isError}
      errorText="Couldn't load Build's items."
      onRetry={refetch}
      emptyText="Nothing in Build yet."
      limit={MAX_RESULTS}
      grouped
      groupOrder={KIND_ORDER}
      groupLimit={PER_KIND}
      hints={getHints}
      onOpen={open}
    />
  );
};

/**
 * "Search Build ⌘K": finds any item of Build and opens it.
 *
 * A dialog over every kind of Build item: code components, patterns,
 * content templates, page templates and colors, listed under their kind in
 * the navigation's order, each kind's count in its header. Without a
 * search, each kind lists its first 5; a search lists every match, up to
 * 50, the kinds in the same order. Enter opens the item's editor, ⌥Enter its
 * item page ("Overview") where it has one. It searches the lists Build has
 * already loaded: there is no search request. ⌘K (Ctrl K) opens it anywhere
 * in Build.
 *
 * Its top bar button reads "Search Build ⌘K". Compact, in an editor or in a
 * narrow window, it is a magnifier, named with its shortcut in a tooltip.
 *
 * @param compact
 *   (optional) Whether to show the button as a magnifier only. Defaults to
 *   false.
 */
const BuildSearch = ({ compact = false }: { compact?: boolean }) => {
  const isNarrow = useMediaQuery('(max-width: 1099px)');
  const shortcut = getShortcutLabel('K');
  const keyShortcut = isMacPlatform() ? 'Meta+K' : 'Control+K';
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
      {compact || isNarrow ? (
        // The tooltip wraps the trigger: Radix Themes' Tooltip passes its
        // other props, such as the trigger's onClick, to its content.
        <Tooltip content={`Search Build (${shortcut})`} side="bottom">
          <Dialog.Trigger>
            <IconButton
              size="2"
              variant="ghost"
              color="gray"
              className={styles.searchIconButton}
              aria-label="Search Build"
              aria-keyshortcuts={keyShortcut}
              data-testid="canvas-build-search"
            >
              <MagnifyingGlassIcon width="16" height="16" />
            </IconButton>
          </Dialog.Trigger>
        </Tooltip>
      ) : (
        <Dialog.Trigger>
          <Button
            size="2"
            variant="surface"
            color="gray"
            className={styles.searchButton}
            aria-label="Search Build"
            aria-keyshortcuts={keyShortcut}
            data-testid="canvas-build-search"
          >
            <MagnifyingGlassIcon width="16" height="16" />
            <span className={styles.searchLabel}>Search Build</span>
            <Kbd size="1">{shortcut}</Kbd>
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
