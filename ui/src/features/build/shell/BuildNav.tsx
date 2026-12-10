import { useEffect, useId, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Popover as PopoverPrimitive } from 'radix-ui';
import { Link, useLocation } from 'react-router';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import {
  DoubleArrowLeftIcon,
  DoubleArrowRightIcon,
} from '@radix-ui/react-icons';
import {
  IconButton,
  Popover,
  Theme,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { isBuildChange } from '@/features/build/sections/changes';
import { useEditorsLibraryNavCount } from '@/features/build/sections/library';
import { useBuildRoute } from '@/features/build/shell/buildRoute';
import {
  BUILD_SECTIONS,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import GroupLabel from '@/features/build/shell/GroupLabel';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
  BUILD_PATH,
  getBuildOrigin,
  isExtensionInMode,
  TASK_FROM_PARAM,
} from '@/hooks/useWorkspaceMode';
import {
  useGetCodeComponentsQuery,
  useGetContentTemplatesQuery,
} from '@/services/componentAndLayout';
import { useGetPageVariantsQuery } from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ReactNode } from 'react';
import type { PageExtension } from '@drupal-canvas/types';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildNav.module.css';

// How many items a section has, or how many of them editors are shown.
type NavCount = number | { shown: number; total: number };

interface NavEntry {
  id: string;
  path: string;
  label: string;
  group: string;
  icon: ReactNode;
  count?: NavCount;
  isActive: boolean;
}

// The entry pinned to the end of the navigation, apart from the sections:
// it comes and goes, and moves nothing when it does.
const PINNED_ENTRY = 'changes';

/**
 * Returns what a count means, e.g. "14 of 18 shown to editors", or null for
 * a plain number of items.
 */
const describeCount = (count?: NavCount): string | null =>
  typeof count === 'object'
    ? `${count.shown} of ${count.total} shown to editors`
    : null;

/**
 * Returns the number of items in each Build section that lists them.
 *
 * The lists are the ones the sections and editors load, shared through the
 * query cache. The first Build page loads the ones it doesn't show itself,
 * once each. Unpublished changes count changes to Build's items only, from
 * the list the top bar's review button polls. Editors' library counts what
 * editors can add, of all there is.
 */
const useSectionCounts = (
  isPermitted: (id: BuildSectionId) => boolean,
): Partial<Record<BuildSectionId, NavCount>> => {
  const { data: changes } = useGetAllPendingChangesQuery(undefined, {
    skip: !isPermitted('changes'),
  });
  const { data: codeComponents } = useGetCodeComponentsQuery(undefined, {
    skip: !isPermitted('components'),
  });
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !isPermitted('patterns'),
  });
  const { data: contentTemplates } = useGetContentTemplatesQuery(undefined, {
    skip: !isPermitted('content-templates'),
  });
  const { data: pageTemplates } = useGetPageVariantsQuery(undefined, {
    skip: !isPermitted('page-templates'),
  });
  const library = useEditorsLibraryNavCount({ skip: !isPermitted('library') });
  const libraryShown = library?.shown;
  const libraryTotal = library?.total;
  return useMemo(
    () => ({
      changes: Object.values(changes ?? {}).filter(isBuildChange).length,
      components: codeComponents
        ? Object.values(codeComponents).filter(
            (component) => component.type !== 'external',
          ).length
        : undefined,
      patterns: patterns ? Object.keys(patterns).length : undefined,
      'content-templates': contentTemplates
        ? Object.values(contentTemplates).reduce(
            (sum, entityType) =>
              sum +
              Object.values(entityType.bundles).reduce(
                (bundleSum, bundle) =>
                  bundleSum + Object.keys(bundle.viewModes).length,
                0,
              ),
            0,
          )
        : undefined,
      'page-templates': pageTemplates
        ? Object.keys(pageTemplates).length
        : undefined,
      library:
        libraryShown === undefined || libraryTotal === undefined
          ? undefined
          : { shown: libraryShown, total: libraryTotal },
    }),
    [
      changes,
      codeComponents,
      patterns,
      contentTemplates,
      pageTemplates,
      libraryShown,
      libraryTotal,
    ],
  );
};

/**
 * Returns the entries of Build's navigation, in order.
 *
 * Each section is listed when the user may use it. Unpublished changes is
 * listed only while there are some, pinned to the end (see PINNED_ENTRY).
 * Page extensions that appear in Build are
 * listed last, under "Extensions". Links keep the page Build was entered from
 * (?from=).
 */
const useNavEntries = (): NavEntry[] => {
  const { pathname, search } = useLocation();
  const { section: currentSection } = useBuildRoute();
  // The page Build was entered from goes along, for "Back to <page>".
  const { from } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const counts = useSectionCounts(isPermitted);
  const pageExtensions: PageExtension[] =
    getCanvasSettings()?.pageExtensions ?? [];

  const sectionEntries = BUILD_SECTIONS.filter(
    (section) =>
      isPermitted(section.id) &&
      (section.id !== 'changes' || Number(counts.changes ?? 0) > 0),
  ).map((section): NavEntry => ({
    ...section,
    path: withFrom(section.path, from),
    count: counts[section.id],
    isActive: section.id === currentSection,
  }));
  const extensionEntries = pageExtensions
    .filter((extension) => isExtensionInMode(extension, 'build'))
    .map((extension): NavEntry => {
      const path = `/app/${extension.id}`;
      return {
        id: `page-ext-${extension.id}`,
        // An extension in both modes is opened with the Build route it was
        // opened from, so its page stays in Build. That takes the place of
        // the page Build was entered from.
        // @see getExtensionOrigin()
        path: isExtensionInMode(extension, 'edit')
          ? `${path}?${new URLSearchParams({
              [TASK_FROM_PARAM]: getBuildOrigin(pathname, search) ?? BUILD_PATH,
            })}`
          : withFrom(path, from),
        label: extension.name,
        group: 'Extensions',
        icon: extension.icon ? (
          <span
            className={styles.maskIcon}
            style={{
              maskImage: `url(${extension.icon})`,
              WebkitMaskImage: `url(${extension.icon})`,
            }}
          />
        ) : (
          <ExtensionIcon />
        ),
        isActive: pathname === path || pathname.startsWith(`${path}/`),
      };
    });
  return [...sectionEntries, ...extensionEntries];
};

/**
 * Splits navigation entries into runs of the same group, in order.
 */
const groupEntries = (entries: NavEntry[]) =>
  entries.reduce<{ group: string; entries: NavEntry[] }[]>((groups, entry) => {
    const last = groups[groups.length - 1];
    if (last && last.group === entry.group) {
      last.entries.push(entry);
    } else {
      groups.push({ group: entry.group, entries: [entry] });
    }
    return groups;
  }, []);

/**
 * A navigation entry's count: a number, or "14 of 18" for what editors are
 * shown, as the Editors' library's tabs say it, spelled out for screen
 * readers and in a tooltip.
 */
const EntryCount = ({ count }: { count: NavCount }) => {
  const description = describeCount(count);
  if (typeof count === 'number' || !description) {
    return <span className={styles.count}>{String(count)}</span>;
  }
  return (
    <Tooltip content={description} side="right">
      <span className={styles.count}>
        <span aria-hidden="true">
          {count.shown} of {count.total}
        </span>
        <VisuallyHidden>{description}</VisuallyHidden>
      </span>
    </Tooltip>
  );
};

interface ExpandedNavProps {
  entries: NavEntry[];
  onNavigate?: () => void;
}

/**
 * The expanded navigation's entries, under their group labels, with the
 * pinned entry at the end, apart.
 *
 * Each labeled group is a group for assistive technology too.
 */
const ExpandedNav = ({ entries, onNavigate }: ExpandedNavProps) => {
  const idPrefix = useId();
  const renderEntry = (entry: NavEntry) => (
    <Link
      key={entry.id}
      to={entry.path}
      className={clsx(styles.entry, entry.isActive && styles.active)}
      aria-current={entry.isActive ? 'page' : undefined}
      onClick={onNavigate}
    >
      <span className={styles.icon} aria-hidden="true">
        {entry.icon}
      </span>
      <span className={styles.label}>{entry.label}</span>
      {entry.count !== undefined && <EntryCount count={entry.count} />}
    </Link>
  );
  const pinned = entries.filter((entry) => entry.id === PINNED_ENTRY);
  return (
    <>
      {groupEntries(entries.filter((entry) => entry.id !== PINNED_ENTRY)).map(
        ({ group, entries: groupEntryList }, index) => {
          // By position: a label's words would read as several IDs.
          const labelId = `${idPrefix}-group-${index}`;
          return (
            <div
              key={group || 'none'}
              className={styles.group}
              role={group ? 'group' : undefined}
              aria-labelledby={group ? labelId : undefined}
            >
              {group && (
                <GroupLabel id={labelId} className={styles.groupLabel}>
                  {group}
                </GroupLabel>
              )}
              {groupEntryList.map(renderEntry)}
            </div>
          );
        },
      )}
      {pinned.length > 0 && (
        <div className={styles.pinned}>{pinned.map(renderEntry)}</div>
      )}
    </>
  );
};

/**
 * A rail entry: its section's icon, named by a tooltip.
 */
const RailEntry = ({ entry }: { entry: NavEntry }) => {
  const description = describeCount(entry.count);
  return (
    <Tooltip
      content={description ? `${entry.label} · ${description}` : entry.label}
      side="right"
    >
      <IconButton
        asChild
        size="2"
        variant="ghost"
        // The current section takes Build's accent.
        color={entry.isActive ? undefined : 'gray'}
        className={clsx(styles.railEntry, entry.isActive && styles.active)}
      >
        <Link
          to={entry.path}
          aria-label={
            description ? `${entry.label}, ${description}` : entry.label
          }
          aria-current={entry.isActive ? 'page' : undefined}
        >
          {entry.icon}
        </Link>
      </IconButton>
    </Tooltip>
  );
};

interface BuildNavProps {
  // "expanded" on list and item pages, "rail" while an item's editor is open.
  variant: 'expanded' | 'rail';
  // Tools shown at the top of the rail, above the navigation, such as the
  // editor's Add and Layers toolbar. Their room is kept without them.
  tools?: ReactNode;
}

/**
 * Build's navigation: it never leaves Build.
 *
 * Expanded, it lists Build's sections in labeled groups, with counts, and
 * Unpublished changes pinned to the end while there are some. While an
 * item's editor is open, it narrows to a rail of icons with tooltips: the
 * editor's tools first, outside the navigation, then the sections, the
 * current one highlighted. A gray fill means a panel is open, the accent
 * where the user is.
 * "»" at the foot of the rail slides the expanded navigation out over the
 * editor, flush with the rail, as a drawer that looks like the expanded
 * navigation. Focus starts on the current section, and stays in the drawer
 * until it closes: with "«", the same button, a click outside or Escape.
 * It then returns to the button.
 *
 * @see useBuildSectionAccess()
 */
const BuildNav = ({ variant, tools }: BuildNavProps) => {
  const entries = useNavEntries();
  const { pathname } = useLocation();
  const [isOverlayOpen, setIsOverlayOpen] = useState(false);

  // Close the overlay when the route changes, or the rail goes.
  useEffect(() => {
    setIsOverlayOpen(false);
  }, [pathname, variant]);

  if (variant === 'expanded') {
    return (
      <Theme asChild accentColor="violet">
        <nav
          className={clsx(styles.expanded, styles.navBody)}
          aria-label="Build"
          data-testid="canvas-build-nav"
        >
          <ExpandedNav entries={entries} />
        </nav>
      </Theme>
    );
  }

  const pinned = entries.filter((entry) => entry.id === PINNED_ENTRY);
  return (
    <Popover.Root modal open={isOverlayOpen} onOpenChange={setIsOverlayOpen}>
      {/* The drawer slides out from the rail, flush with its top edge. The
          primitive: Radix Themes' Popover.Anchor drops its children. */}
      <PopoverPrimitive.Anchor asChild>
        <Theme asChild accentColor="violet">
          <div className={styles.rail}>
            {/* The editor's panel toggles are a toolbar of their own, not
                places in Build: the navigation starts below them. Their
                room is kept in every editor, with or without them, so the
                sections stay put between editors. */}
            <div className={styles.tools}>{tools}</div>
            <hr
              className={clsx(styles.separator, styles.toolsSeparator)}
              hidden={!tools}
            />
            <nav
              className={styles.railNav}
              aria-label="Build"
              data-testid="canvas-build-nav"
            >
              {groupEntries(
                entries.filter((entry) => entry.id !== PINNED_ENTRY),
              ).map(({ group, entries: groupEntryList }, index) => (
                <div
                  key={group || 'none'}
                  className={styles.railGroup}
                  role={group ? 'group' : undefined}
                  aria-label={group || undefined}
                >
                  {index > 0 && <hr className={styles.separator} />}
                  {groupEntryList.map((entry) => (
                    <RailEntry key={entry.id} entry={entry} />
                  ))}
                </div>
              ))}
              <div className={styles.railFoot}>
                {pinned.length > 0 && (
                  <>
                    <hr className={styles.separator} />
                    {pinned.map((entry) => (
                      <RailEntry key={entry.id} entry={entry} />
                    ))}
                  </>
                )}
                <Tooltip
                  content={
                    isOverlayOpen
                      ? 'Hide Build navigation'
                      : 'Show Build navigation'
                  }
                  side="right"
                >
                  <Popover.Trigger>
                    <IconButton
                      size="2"
                      variant="ghost"
                      color="gray"
                      className={styles.railEntry}
                      // Named for what it shows; aria-expanded says whether.
                      aria-label="Build navigation"
                    >
                      {isOverlayOpen ? (
                        <DoubleArrowLeftIcon />
                      ) : (
                        <DoubleArrowRightIcon />
                      )}
                    </IconButton>
                  </Popover.Trigger>
                </Tooltip>
              </div>
            </nav>
          </div>
        </Theme>
      </PopoverPrimitive.Anchor>
      {/* The drawer is portaled: it takes Build's accent here. */}
      <Theme asChild accentColor="violet">
        <Popover.Content
          side="right"
          align="start"
          sideOffset={0}
          avoidCollisions={false}
          className={styles.overlay}
          aria-label="Build navigation"
          // Escape closes the navigation only, not the editor's selection.
          onEscapeKeyDown={(event) => event.stopPropagation()}
          // Focus starts on the current section, as in a menu.
          onOpenAutoFocus={(event) => {
            const content = event.currentTarget as HTMLElement | null;
            const current =
              content?.querySelector<HTMLElement>('[aria-current="page"]') ??
              content?.querySelector<HTMLElement>('a[href]');
            if (current) {
              event.preventDefault();
              current.focus();
            }
          }}
        >
          <div className={styles.navBody}>
            <ExpandedNav
              entries={entries}
              onNavigate={() => setIsOverlayOpen(false)}
            />
          </div>
        </Popover.Content>
      </Theme>
    </Popover.Root>
  );
};

export default BuildNav;
