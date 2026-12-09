import { useMemo, useRef, useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { useNavigate } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Dialog,
  IconButton,
  Kbd,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { BRAND_KIT_ID } from '@/features/brandKit/constants';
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
import { getShortcutLabel, isMacPlatform } from '@/utils/shortcuts';

import type {
  BuildItem,
  BuildItems,
} from '@/features/build/shell/BuildItemCrumbs';

import styles from './BuildShell.module.css';

// How many results show at a time.
const MAX_RESULTS = 50;

interface SearchResult extends BuildItem {
  // The item's kind, e.g. "Code component".
  kind: string;
}

// The kinds of items, and what a group of each is called.
const KINDS: Record<string, string> = {
  'Code component': 'Code components',
  Pattern: 'Patterns',
  'Content template': 'Content templates',
  'Page template': 'Page templates',
  Color: 'Colors',
};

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
          icon: <BrandKitIcon />,
          path: `${BUILD_PATH}/brand-kit`,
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
    <>
      <BuildItemPicker
        items={results}
        size="3"
        label="Search Build"
        placeholder="Search code components, patterns, templates and colors…"
        listLabel="Results"
        isLoading={isLoading}
        isError={isError}
        errorText="Couldn't load Build's items."
        onRetry={refetch}
        emptyText="Nothing to open yet."
        limit={MAX_RESULTS}
        maxHeight="50vh"
        grouped
        renderMeta={(result) => (
          <Badge size="1" color="gray" variant="soft">
            {result.kind}
          </Badge>
        )}
        hints={
          <>
            <Text size="1" color="gray">
              <Kbd>Enter</Kbd> opens the editor
            </Text>
            <Text size="1" color="gray">
              <Kbd>⌥ Enter</Kbd> opens its page
            </Text>
          </>
        }
        onOpen={open}
      />
    </>
  );
};

/**
 * "Search Build ⌘K": finds any item of Build and opens it.
 *
 * A dialog over every kind of Build item: code components, patterns,
 * content templates, page templates and colors, listed by kind. Search
 * results are one list, each labeled with its kind.
 * Enter opens the item's editor, ⌥Enter its item page where it has one. It
 * searches the lists Build has already loaded: there is no search request.
 * ⌘K (Ctrl K) opens it anywhere in Build.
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
