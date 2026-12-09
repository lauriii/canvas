import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Link, useLocation } from 'react-router';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import { DoubleArrowRightIcon } from '@radix-ui/react-icons';
import { IconButton, Text, Theme, Tooltip } from '@radix-ui/themes';

import { getReviewSection } from '@/components/review/utils';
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
 * query cache, so the counts add no requests of their own once those are
 * loaded. Unpublished changes count changes to Build's items only, from the
 * list the top bar's review button polls.
 */
const useSectionCounts = (
  isPermitted: (id: BuildSectionId) => boolean,
): Partial<Record<BuildSectionId, number>> => {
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
    }),
    [changes, codeComponents, patterns, contentTemplates, pageTemplates],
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
      (section.id !== 'changes' || (counts.changes ?? 0) > 0),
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

interface ExpandedNavProps {
  entries: NavEntry[];
  onNavigate?: () => void;
}

const ExpandedNav = ({ entries, onNavigate }: ExpandedNavProps) => (
  <>
    {entries.map((entry, index) => {
      const startsGroup =
        entry.group && entry.group !== entries[index - 1]?.group;
      return (
        <div key={entry.id} className={styles.entryWrapper}>
          {startsGroup && (
            <Text as="div" size="1" className={styles.groupLabel}>
              {entry.group}
            </Text>
          )}
          <Link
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
        </div>
      );
    })}
  </>
);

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
 * over the editor.
 *
 * @see useBuildSectionAccess()
 */
const BuildNav = ({ variant, tools }: BuildNavProps) => {
  const entries = useNavEntries();
  const { pathname } = useLocation();
  const [isOverlayOpen, setIsOverlayOpen] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Close the overlay when the route changes, or the rail goes.
  useEffect(() => {
    setIsOverlayOpen(false);
  }, [pathname, variant]);

  useEffect(() => {
    if (!isOverlayOpen) {
      return;
    }
    overlayRef.current?.querySelector<HTMLElement>('a')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOverlayOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOverlayOpen]);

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
        {entries.map((entry, index) => (
          <div key={entry.id} className={styles.railEntryWrapper}>
            {index > 0 && entry.group !== entries[index - 1].group && (
              <hr className={styles.separator} />
            )}
            <Tooltip content={entry.label} side="right">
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
          </div>
        ))}
        <Tooltip content="Show Build navigation" side="right">
          <IconButton
            variant="ghost"
            color="gray"
            className={styles.expandButton}
            aria-label="Show Build navigation"
            aria-expanded={isOverlayOpen}
            onClick={() => setIsOverlayOpen(true)}
          >
            <DoubleArrowRightIcon />
          </IconButton>
        </Tooltip>
        {isOverlayOpen && (
          <>
            <div
              className={styles.backdrop}
              onClick={() => setIsOverlayOpen(false)}
              aria-hidden="true"
            />
            <div
              ref={overlayRef}
              className={clsx(styles.expanded, styles.overlay)}
              role="dialog"
              aria-label="Build navigation"
            >
              <ExpandedNav
                entries={entries}
                onNavigate={() => setIsOverlayOpen(false)}
              />
            </div>
          </>
        )}
      </nav>
    </Theme>
  );
};

export default BuildNav;
