import { useEffect, useId, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Link, useLocation } from 'react-router';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import { DoubleArrowRightIcon } from '@radix-ui/react-icons';
import { IconButton, Popover, Text, Theme, Tooltip } from '@radix-ui/themes';

import { getReviewSection } from '@/components/review/utils';
import { useEditorsLibraryNavCount } from '@/features/build/sections/library';
import { useBuildRoute } from '@/features/build/shell/buildRoute';
import {
  BUILD_PATH,
  BUILD_SECTIONS,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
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

interface NavEntry {
  id: string;
  path: string;
  label: string;
  group: string;
  icon: ReactNode;
  count?: number | string;
  isActive: boolean;
}

/**
 * Returns the number of items in each Build section that lists them.
 *
 * The lists are the ones the sections and editors load, shared through the
 * query cache. The first Build page loads the ones it doesn't show itself,
 * once each. Unpublished changes count changes to Build's items only, from
 * the list the top bar's review button polls. Editors' library counts what
 * editors can add, e.g. "14 of 37".
 */
const useSectionCounts = (
  isPermitted: (id: BuildSectionId) => boolean,
): Partial<Record<BuildSectionId, number | string>> => {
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
  return useMemo(
    () => ({
      changes: Object.values(changes ?? {}).filter(
        (change) =>
          getReviewSection(change.entity_type ?? 'unknown') === 'shared',
      ).length,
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
      library,
    }),
    [
      changes,
      codeComponents,
      patterns,
      contentTemplates,
      pageTemplates,
      library,
    ],
  );
};

/**
 * Returns the entries of Build's navigation, in order.
 *
 * Each section is listed when the user may use it. Unpublished changes is
 * listed only while there are some. Page extensions that appear in Build are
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

interface ExpandedNavProps {
  entries: NavEntry[];
  onNavigate?: () => void;
}

/**
 * The expanded navigation's entries, under their group labels.
 *
 * Each labeled group is a group for assistive technology too.
 */
const ExpandedNav = ({ entries, onNavigate }: ExpandedNavProps) => {
  const idPrefix = useId();
  return (
    <>
      {groupEntries(entries).map(({ group, entries: groupEntryList }) => {
        const labelId = `${idPrefix}-${group}`;
        return (
          <div
            key={group || 'none'}
            className={styles.group}
            role={group ? 'group' : undefined}
            aria-labelledby={group ? labelId : undefined}
          >
            {group && (
              <Text
                as="div"
                size="1"
                id={labelId}
                className={styles.groupLabel}
              >
                {group}
              </Text>
            )}
            {groupEntryList.map((entry) => (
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
                {entry.count !== undefined && (
                  <span className={styles.count}>{entry.count}</span>
                )}
              </Link>
            ))}
          </div>
        );
      })}
    </>
  );
};

interface BuildNavProps {
  // "expanded" on list and item pages, "rail" while an item's editor is open.
  variant: 'expanded' | 'rail';
  // Tools shown at the top of the rail, such as the editor's Add and Layers.
  tools?: ReactNode;
}

/**
 * Build's navigation: it never leaves Build.
 *
 * Expanded, it lists Build's sections in labeled groups, with counts. While
 * an item's editor is open, it narrows to a rail of icons with tooltips: the
 * current section stays highlighted, and "»" opens the expanded navigation
 * in a popover over the editor. The popover keeps focus until it closes, and
 * then returns it to "»".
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
          className={styles.expanded}
          aria-label="Build"
          data-testid="canvas-build-nav"
        >
          <ExpandedNav entries={entries} />
        </nav>
      </Theme>
    );
  }

  return (
    <Theme asChild accentColor="violet">
      <nav
        className={styles.rail}
        aria-label="Build"
        data-testid="canvas-build-nav"
      >
        {tools && (
          <>
            {tools}
            <hr className={styles.separator} />
          </>
        )}
        {groupEntries(entries).map(
          ({ group, entries: groupEntryList }, index) => (
            <div
              key={group || 'none'}
              className={styles.railGroup}
              role={group ? 'group' : undefined}
              aria-label={group || undefined}
            >
              {index > 0 && <hr className={styles.separator} />}
              {groupEntryList.map((entry) => (
                <Tooltip key={entry.id} content={entry.label} side="right">
                  <Link
                    to={entry.path}
                    className={clsx(
                      styles.railEntry,
                      entry.isActive && styles.active,
                    )}
                    aria-label={entry.label}
                    aria-current={entry.isActive ? 'page' : undefined}
                  >
                    {entry.icon}
                  </Link>
                </Tooltip>
              ))}
            </div>
          ),
        )}
        <Popover.Root
          modal
          open={isOverlayOpen}
          onOpenChange={setIsOverlayOpen}
        >
          <Tooltip content="Show Build navigation" side="right">
            <Popover.Trigger>
              <IconButton
                variant="ghost"
                color="gray"
                className={styles.expandButton}
                aria-label="Show Build navigation"
              >
                <DoubleArrowRightIcon />
              </IconButton>
            </Popover.Trigger>
          </Tooltip>
          <Popover.Content
            side="right"
            align="end"
            sideOffset={8}
            className={styles.overlay}
            aria-label="Build navigation"
            // Escape closes the navigation only, not the editor's selection.
            onEscapeKeyDown={(event) => event.stopPropagation()}
          >
            <ExpandedNav
              entries={entries}
              onNavigate={() => setIsOverlayOpen(false)}
            />
          </Popover.Content>
        </Popover.Root>
      </nav>
    </Theme>
  );
};

export default BuildNav;
