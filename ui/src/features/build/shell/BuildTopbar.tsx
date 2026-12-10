import { useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ErrorBoundary } from 'react-error-boundary';
import { Link, useLocation, useParams } from 'react-router';
import { ArrowLeftIcon, ExclamationTriangleIcon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  Grid,
  Text,
  Theme,
  Tooltip,
} from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import FrontendSelect from '@/components/frontendSelect/FrontendSelect';
import PreviewControls from '@/components/PreviewControls';
import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import TemplatePreviewEntitySelector from '@/components/templates/TemplatePreviewEntitySelector';
import ExitButton from '@/components/topbar/ExitButton';
import ModeSwitch from '@/components/topbar/ModeSwitch';
import UndoRedo from '@/components/UndoRedo';
import { getSectionListPath } from '@/features/build/BuildSectionPage';
import { useBuildRoute } from '@/features/build/shell/buildRoute';
import BuildSearch from '@/features/build/shell/BuildSearch';
import {
  getBuildSection,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import DoneButton from '@/features/build/shell/DoneButton';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';
import NotificationBell from '@/features/notifications/NotificationBell';
import {
  EditorFrameContext,
  selectEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useReturnTo from '@/hooks/useReturnTo';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';

import type { BuildSection } from '@/features/build/shell/buildSections';
import type { ReturnNavigationState } from '@/hooks/useReturnTo';

import topbarStyles from '@/components/topbar/Topbar.module.css';
import styles from './BuildShell.module.css';

const Separator = () => (
  <Text as="span" color="gray" className={styles.crumbSeparator} aria-hidden>
    /
  </Text>
);

// The ways the top bar gives way, in order, to keep room for the open
// item's name: "Search Build" becomes a magnifier, the section shows its
// icon only, and the way back its arrow only.
const FIT_STEPS = ['search', 'section', 'back'];

// How wide the open item may shorten to before the top bar gives way: a long
// name can shorten some, rather than take the section's place.
const ITEM_COMFORT_WIDTH = 240;

/**
 * Whether the open item's name is shortened in a crumb narrower than
 * ITEM_COMFORT_WIDTH, or the crumb is cut off by the breadcrumb's edge.
 */
const isItemShortened = (root: HTMLElement): boolean => {
  const label = root.querySelector<HTMLElement>('[data-crumb-label]');
  const crumb = label?.closest<HTMLElement>('[data-item-crumb]');
  const crumbs = crumb?.closest('nav');
  if (!label || !crumb || !crumbs) {
    return false;
  }
  const isShortened =
    label.scrollWidth > label.clientWidth &&
    crumb.offsetWidth < ITEM_COMFORT_WIDTH;
  // At its narrowest, the crumb runs past the edge rather than shortening.
  const isCutOff =
    crumb.getBoundingClientRect().right >
    crumbs.getBoundingClientRect().right -
      (parseFloat(getComputedStyle(crumbs).paddingRight) || 0) +
      1;
  return isShortened || isCutOff;
};

/**
 * Returns a ref for the top bar, which gives way to keep room for the open
 * item's name.
 *
 * The top bar takes the steps of FIT_STEPS one by one, in its data-fit
 * attribute, until the name has room or there is no step left. It measures
 * again from no step whenever its width or its breadcrumb changes, before
 * the browser paints, and when the breadcrumb's content changes, e.g. as the
 * item's name loads: so it gives way only when room runs out, the same on an
 * item page and in its editor. The attribute is set on the element, not
 * rendered, so measuring never renders again.
 */
const useTopbarFit = () => {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }
    const setSteps = (count: number) => {
      const fit = FIT_STEPS.slice(0, count).join(' ');
      if ((root.dataset.fit ?? '') !== fit) {
        if (fit) {
          root.dataset.fit = fit;
        } else {
          delete root.dataset.fit;
        }
      }
    };
    const fit = () => {
      let count = 0;
      setSteps(count);
      while (count < FIT_STEPS.length && isItemShortened(root)) {
        count += 1;
        setSteps(count);
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(fit);
    observer.observe(root);
    root.querySelectorAll('nav').forEach((nav) => observer.observe(nav));
    // The item's name may load after the breadcrumb: its crumb is then cut
    // to the room left, so its size doesn't change. Its content does.
    const mutations = new MutationObserver(fit);
    root.querySelectorAll('nav').forEach((nav) =>
      mutations.observe(nav, {
        childList: true,
        subtree: true,
        characterData: true,
      }),
    );
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, [pathname]);

  return ref;
};

/**
 * The section in Build's breadcrumb: a link up to its list, unless the list
 * is the current page.
 *
 * Short of room for the open item's name, it shows only its icon, named by
 * a tooltip (see useTopbarFit()).
 */
const SectionCrumb = ({
  section,
  isCurrent,
  from,
}: {
  section: BuildSection;
  isCurrent: boolean;
  from: string | null;
}) => {
  const labelRef = useRef<HTMLSpanElement>(null);
  const [isTipOpen, setIsTipOpen] = useState(false);
  const content = (
    <>
      <span className={styles.sectionIcon} aria-hidden>
        {section.icon}
      </span>
      <span ref={labelRef} className={styles.sectionLabel}>
        {section.label}
      </span>
    </>
  );
  if (isCurrent) {
    return (
      <Text
        as="span"
        size="2"
        weight="medium"
        aria-current="page"
        className={clsx(styles.sectionCrumb, styles.currentCrumb)}
      >
        {content}
      </Text>
    );
  }
  return (
    <Tooltip
      content={section.label}
      side="bottom"
      // Only while the label gives way to the icon.
      open={isTipOpen}
      onOpenChange={(open) =>
        setIsTipOpen(open && !labelRef.current?.getClientRects().length)
      }
    >
      <Button
        asChild
        size="1"
        variant="ghost"
        color="gray"
        className={clsx(styles.sectionCrumb, styles.crumbButton)}
      >
        <Link
          to={getSectionListPath(section.path, from)}
          aria-label={section.label}
        >
          {content}
        </Link>
      </Button>
    </Tooltip>
  );
};

/**
 * Returns whether the user may use the current route's section, and so its
 * items.
 */
const useMayOpenItems = () => {
  const { section } = useBuildRoute();
  const isPermitted = useBuildSectionAccess();
  return !section || isPermitted(section);
};

/**
 * Build's breadcrumb, built from the route's Build metadata.
 *
 * "← <page>" leads back to the Edit page Build was entered from, while there
 * is one, set apart by a divider: it leaves Build, it is not a level. It is
 * first in every Build view, lists, item pages and editors alike. Then the
 * section (a link, unless it is the current page) and the open item, whose
 * switcher opens another item of the section. In an editor, the item's "⋯"
 * menu follows the breadcrumb in the top bar. Short of room, the section
 * shows its icon only, and the way back's label gives way (see
 * useTopbarFit()).
 *
 * @see useBuildRoute()
 */
export const BuildBreadcrumb = () => {
  const { pathname } = useLocation();
  const { section: sectionId, Item: RouteItem } = useBuildRoute();
  const section = getBuildSection(sectionId);
  // A section the user may not use shows no item: its page says so.
  const Item = useMayOpenItems() ? RouteItem : undefined;
  const { from, editReturnPath, editReturnLabel } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  const pageLabel = editReturnLabel ?? 'Page';
  const hasBackCrumb = !!editReturnPath;

  return (
    <nav aria-label="Breadcrumb" className={styles.crumbs}>
      {hasBackCrumb && (
        <>
          <Tooltip content={`Back to ${pageLabel}`} side="bottom">
            <Button
              asChild
              size="1"
              variant="ghost"
              color="gray"
              className={clsx(styles.crumbButton, styles.backCrumb)}
            >
              <Link
                to={editReturnPath}
                state={{ canvasReturn: true } satisfies ReturnNavigationState}
                aria-label={`Back to ${pageLabel}`}
                onClick={(event) => {
                  // Refreshes the page data form on the way back.
                  event.preventDefault();
                  returnToPage();
                }}
              >
                <ArrowLeftIcon width="16" height="16" />
                <span className={styles.crumbLabel}>{pageLabel}</span>
              </Link>
            </Button>
          </Tooltip>
          <div
            className={clsx(topbarStyles.verticalDivider, styles.crumbDivider)}
          ></div>
        </>
      )}
      {section && (
        <SectionCrumb
          section={section}
          isCurrent={pathname === section.path}
          from={from}
        />
      )}
      {Item && (
        <>
          {section && <Separator />}
          <Item />
        </>
      )}
    </nav>
  );
};

/**
 * The review button, which fails on its own. When the unpublished changes
 * can't be loaded, "Couldn't load changes" takes its place, and loads them
 * again on a click; the rest of Build stays. The button comes back once they
 * load, from here or from Unpublished changes' own "Try again".
 */
const ReviewChanges = () => {
  const { fulfilledTimeStamp, refetch } = useGetAllPendingChangesQuery();
  return (
    <ErrorBoundary
      resetKeys={[fulfilledTimeStamp]}
      fallback={
        <Tooltip content="Try again">
          <Button variant="soft" color="red" onClick={() => refetch()}>
            <ExclamationTriangleIcon />
            {"Couldn't load changes"}
          </Button>
        </Tooltip>
      }
    >
      <UnpublishedChanges />
    </ErrorBoundary>
  );
};

/**
 * Build's top bar.
 *
 * In every view: the Drupal logo, the Edit | Build switch, the breadcrumb,
 * "Search Build", notifications and the review button. While an item's
 * editor is open, undo/redo follow the switch, as in Edit's top bar, and the
 * item's "⋯" menu follows the breadcrumb. Then the preview eye (canvas
 * editors), the content template's preview entity, and "Done" last. "Done"
 * goes to the item's page, or to its section for sections without item
 * pages, unless the editor was opened from a page: then back to that page.
 * Short of room, "Search Build" shows its magnifier only (see
 * useTopbarFit()).
 *
 * The bell and the preview eye are gray, like the search beside them: the
 * accent marks the review button only, and "Done" is a solid dark button,
 * apart from both.
 *
 * Edit's tools (AI, Personalize, page info, languages) are not part of
 * Build. It is a plain banner, not a menu bar: it holds links and buttons.
 *
 * @see Topbar
 */
const BuildTopbar = () => {
  const {
    section: sectionId,
    editor: routeIsEditor,
    overview,
    ItemActions,
  } = useBuildRoute();
  // In an editor the user may not use, e.g. the code editor without the
  // permission, nothing acts on the item: there is no menu, undo or "Done".
  const mayOpenItems = useMayOpenItems();
  const isEditor = routeIsEditor && mayOpenItems;
  const params = useParams();
  const { entityType } = params;
  const { from } = useWorkspaceReturn();
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const headlessSettings = useCanvasHeadlessSettings();
  const isCanvasEditor = !!isEditor && sectionId !== 'components';
  const isTemplateEditor =
    isCanvasEditor && editorFrameContext === EditorFrameContext.TEMPLATE;
  const section = getBuildSection(sectionId);
  const ref = useTopbarFit();

  return (
    <Theme asChild accentColor="violet">
      <Box
        asChild
        className={clsx(topbarStyles.root, topbarStyles.topBar, styles.topbar)}
        pr="4"
      >
        <header ref={ref} data-testid="canvas-topbar" data-workspace="build">
          {/* The left column gives way: the breadcrumb shortens. The
              center keeps room for "Preview with", which shortens first. */}
          <Grid
            columns={`minmax(0, max-content) minmax(${isTemplateEditor ? '160px' : '0'}, 1fr) max-content`}
            gap="4"
            width="100%"
            height="100%"
          >
            <Flex align="center" gap="2" minWidth="0" className={styles.left}>
              <ExitButton />
              <div className={topbarStyles.verticalDivider}></div>
              <ModeSwitch />
              {isEditor && <UndoRedo />}
              <div className={topbarStyles.verticalDivider}></div>
              <BuildBreadcrumb />
              {isEditor && ItemActions && <ItemActions />}
              {isCanvasEditor && headlessSettings && entityType && (
                <FrontendSelect settings={headlessSettings} />
              )}
            </Flex>
            <Flex
              align="center"
              justify="center"
              gap="2"
              className={styles.center}
            >
              {isTemplateEditor && <TemplatePreviewEntitySelector />}
            </Flex>
            <Flex align="center" justify="end" gap="2">
              <BuildSearch />
              <span className={styles.quietTools}>
                <NotificationBell />
                {isCanvasEditor && <PreviewControls isPreview={false} />}
              </span>
              <ReviewChanges />
              {isEditor && (
                <DoneButton
                  fallbackPath={
                    overview?.(params) ??
                    getSectionListPath(section?.path ?? BUILD_PATH, from)
                  }
                />
              )}
            </Flex>
          </Grid>
        </header>
      </Box>
    </Theme>
  );
};

export default BuildTopbar;
