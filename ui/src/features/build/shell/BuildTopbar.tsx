import clsx from 'clsx';
import { Link, useLocation, useParams } from 'react-router';
import { ChevronLeftIcon, ComponentInstanceIcon } from '@radix-ui/react-icons';
import * as Menubar from '@radix-ui/react-menubar';
import { Box, Button, Flex, Grid, Text, Theme } from '@radix-ui/themes';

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
import { getBuildSection } from '@/features/build/shell/buildSections';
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

import type { ReturnNavigationState } from '@/hooks/useReturnTo';

import topbarStyles from '@/components/topbar/Topbar.module.css';
import styles from './BuildShell.module.css';

const Separator = ({ className }: { className?: string }) => (
  <Text
    as="span"
    color="gray"
    className={clsx(styles.crumbSeparator, className)}
    aria-hidden
  >
    /
  </Text>
);

/**
 * Build's breadcrumb, built from the route's Build metadata.
 *
 * "‹ <page>" leads back to the Edit page Build was entered from, while there
 * is one. Then "Build", the section (a link, unless it is the current page;
 * a narrow editor leaves it out, as its rail shows it), and the open item,
 * whose switcher opens another item of the section. In an editor, the item's
 * "⋯" menu follows the breadcrumb in the top bar.
 *
 * @see useBuildRoute()
 */
export const BuildBreadcrumb = () => {
  const { pathname } = useLocation();
  const { section: sectionId, editor: isEditor, Item } = useBuildRoute();
  const section = getBuildSection(sectionId);
  const { from, editReturnPath, editReturnLabel } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  const pageLabel = editReturnLabel ?? 'Page';

  return (
    <nav
      aria-label="Breadcrumb"
      className={styles.crumbs}
      data-editor={isEditor || undefined}
    >
      {editReturnPath && (
        <Button
          asChild
          size="1"
          variant="soft"
          color="gray"
          className={styles.backCrumb}
        >
          <Link
            to={editReturnPath}
            state={{ canvasReturn: true } satisfies ReturnNavigationState}
            aria-label={`Back to ${pageLabel}`}
            title={pageLabel}
            onClick={(event) => {
              // Refreshes the page data form on the way back.
              event.preventDefault();
              returnToPage();
            }}
          >
            <ChevronLeftIcon />
            <span className={styles.crumbLabel}>{pageLabel}</span>
          </Link>
        </Button>
      )}
      <Text as="span" size="2" weight="bold" className={styles.buildCrumb}>
        <ComponentInstanceIcon aria-hidden />
        Build
      </Text>
      {section && (
        <>
          <Separator className={styles.sectionPart} />
          {pathname === section.path ? (
            <Text
              as="span"
              size="2"
              aria-current="page"
              className={styles.sectionCrumb}
            >
              {section.label}
            </Text>
          ) : (
            <Link
              to={getSectionListPath(section.path, from)}
              className={clsx(styles.sectionCrumb, styles.sectionPart)}
            >
              {section.label}
            </Link>
          )}
        </>
      )}
      {Item && (
        <>
          <Separator />
          <Item />
        </>
      )}
    </nav>
  );
};

/**
 * Build's top bar.
 *
 * On list and item pages: the Drupal logo, the Edit | Build switch, the
 * breadcrumb, "Search Build ⌘K", notifications and the review button. While
 * an item's editor is open, it adds the item's "⋯" menu, undo/redo, the preview eye (canvas
 * editors), the content template's preview entity, and "Done" last. "Done"
 * goes to the item's page, or to its section for sections without item pages,
 * unless the editor was opened from a page.
 *
 * Edit's tools (AI, Personalize, page info, languages) are not part of
 * Build.
 *
 * @see Topbar
 */
const BuildTopbar = () => {
  const {
    section: sectionId,
    editor: isEditor,
    overview,
    ItemActions,
  } = useBuildRoute();
  const params = useParams();
  const { entityType } = params;
  const { from } = useWorkspaceReturn();
  const editorFrameContext = useAppSelector(selectEditorFrameContext);
  const headlessSettings = useCanvasHeadlessSettings();
  const isCanvasEditor = !!isEditor && sectionId !== 'components';
  const isTemplateEditor =
    isCanvasEditor && editorFrameContext === EditorFrameContext.TEMPLATE;
  const section = getBuildSection(sectionId);

  return (
    <Theme asChild accentColor="violet">
      <Menubar.Root data-testid="canvas-topbar" asChild>
        <Box
          className={clsx(topbarStyles.root, topbarStyles.topBar)}
          data-workspace="build"
          pr="4"
        >
          {/* The left column gives way: the breadcrumb shortens. The
              center keeps room for "Preview with:", which shortens first. */}
          <Grid
            columns={`minmax(0, max-content) minmax(${isTemplateEditor ? '100px' : '0'}, 1fr) max-content`}
            gap="4"
            width="100%"
            height="100%"
          >
            <Flex align="center" gap="2" minWidth="0" className={styles.left}>
              <ExitButton />
              <div className={topbarStyles.verticalDivider}></div>
              <ModeSwitch />
              <div className={topbarStyles.verticalDivider}></div>
              <BuildBreadcrumb />
              {isEditor && ItemActions && <ItemActions />}
              {isEditor && <UndoRedo />}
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
              <BuildSearch showButton={!isEditor} />
              <NotificationBell />
              {isCanvasEditor && <PreviewControls isPreview={false} />}
              <UnpublishedChanges />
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
        </Box>
      </Menubar.Root>
    </Theme>
  );
};

export default BuildTopbar;
