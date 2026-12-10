import { useEffect, useMemo } from 'react';
import { Route, Link as RouterLink, Routes, useLocation } from 'react-router';
import { FileIcon, Pencil1Icon, PlusIcon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  Skeleton,
  Spinner,
  Text,
  Theme,
} from '@radix-ui/themes';

import ErrorBoundary from '@/components/error/ErrorBoundary';
import BrandKitPanel from '@/features/brandKit/BrandKitPanel';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  BRAND_KIT_PATH,
  useBrandKitPreviewPage,
} from '@/features/brandKit/useBrandKitTask';
import BuildPreviewBar, {
  BuildPaneBar,
} from '@/features/build/BuildPreviewBar';
import {
  BuildEditorSection,
  BuildEmptyState,
  useBuildListParams,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import {
  getEditPagePath,
  useWorkspaceReturn,
} from '@/features/build/shell/workspaceReturn';
import EditorLayout from '@/features/editor/EditorLayout';
import ViewportSelector from '@/features/layout/preview/ViewportSelector';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  BRAND_KIT_TASK,
  TASK_FROM_PARAM,
  TASK_PARAM,
} from '@/hooks/useWorkspaceMode';
import {
  useCreateContentMutation,
  useGetContentListQuery,
} from '@/services/content';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { FOCUS_BRAND_KIT_STATE } from '@/features/brandKit/useBrandKitTask';
import type { PreviewBarItem } from '@/features/build/BuildPreviewBar';
import type { LabeledLocation } from '@/features/ui/uiSlice';

import styles from '@/features/build/shell/BuildShell.module.css';

/**
 * Build's Brand kit section: the brand kit's colors and fonts on the left, a
 * page that previews them on the right.
 *
 * It is its own editor. The page previewed is the one Build was entered
 * from, or else the most recently changed one; "Preview on <page>" picks
 * another. Each color says how many components use it, and opens where.
 *
 * @see build-workspace spec section 3, "Brand kit"
 */

// The query parameter of the page previewed, by its editor path.
const PREVIEW_PARAM = 'preview';

// The page that previews the brand kit is rendered under the brand kit's
// own route, as the editor reads the page from the route. ?task=brand-kit
// keeps it read-only, and ?from=<this route> keeps it from becoming the page
// to return to.
// @see EditorLayout
// @see useReturnableLocation()
const BRAND_KIT_PREVIEW_BASE = `${BRAND_KIT_PATH}/preview`;

/**
 * Returns the pages the brand kit can be previewed on, and the one chosen.
 *
 * Those are the pages the user may edit, most recently changed first, after
 * the page Build was entered from.
 */
const usePreviewPages = (): {
  pages: PreviewBarItem[];
  page: LabeledLocation | null;
  setPage: (path: string) => void;
  isLoading: boolean;
} => {
  const { previewPage, isLoading: isLoadingDefault } = useBrandKitPreviewPage();
  const { editReturnPath } = useWorkspaceReturn();
  const { data: pageList, isLoading: isLoadingPages } = useGetContentListQuery({
    entityType: 'canvas_page',
  });
  const { searchParams, setParam } = useBuildListParams();
  const pages = useMemo(() => {
    const listedItems = (pageList?.items ?? []).filter(
      (item) => item.links['edit-form'],
    );
    const listed = listedItems.map((item) => ({
      path: `/editor/canvas_page/${item.id}`,
      label: item.autoSaveLabel || item.title,
    }));
    const all = previewPage
      ? [
          previewPage,
          ...listed.filter(
            (listedPage) => listedPage.path !== previewPage.path,
          ),
        ]
      : listed;
    // The page Build was entered from is listed first, on its own.
    const isEnteredFrom =
      !!previewPage &&
      !!editReturnPath &&
      getEditPagePath(editReturnPath) === previewPage.path;
    // Pages with the same title, e.g. "Untitled page", also say their path.
    const urls = new Map(
      listedItems.map((item) => [
        `/editor/canvas_page/${item.id}`,
        item.autoSavePath || item.path,
      ]),
    );
    const titleCounts = new Map<string, number>();
    all.forEach(({ label }) =>
      titleCounts.set(label, (titleCounts.get(label) ?? 0) + 1),
    );
    return all.map((listedPage, index): PreviewBarItem => ({
      value: listedPage.path,
      label: listedPage.label,
      detail:
        (titleCounts.get(listedPage.label) ?? 0) > 1
          ? (urls.get(listedPage.path) ?? listedPage.path)
          : undefined,
      group: isEnteredFrom
        ? index === 0
          ? 'Entered from'
          : 'Recent pages'
        : undefined,
    }));
  }, [pageList, previewPage, editReturnPath]);
  const chosen = searchParams.get(PREVIEW_PARAM);
  const chosenPage = pages.find((listed) => listed.value === chosen);
  return {
    pages,
    page: chosenPage
      ? { path: chosenPage.value, label: chosenPage.label }
      : previewPage,
    setPage: (path) => setParam(PREVIEW_PARAM, path),
    isLoading: isLoadingDefault || isLoadingPages,
  };
};

/**
 * In place of the preview when there is no page to preview on: the way to
 * create one, for users who may.
 *
 * @see Welcome
 */
const NoPreviewPage = () => {
  const canCreatePages =
    !!getCanvasSettings()?.contentEntityCreateOperations?.canvas_page
      ?.canvas_page;
  const { navigateToEditor } = useEditorNavigation();
  const [createContent, { data: created, isLoading }] =
    useCreateContentMutation();
  useEffect(() => {
    if (created) {
      navigateToEditor(created.entity_type, created.entity_id);
    }
  }, [created, navigateToEditor]);
  return canCreatePages ? (
    <BuildEmptyState
      variant="bare"
      icon={<FileIcon />}
      title="No pages yet"
      description="Create a page to see your colors and fonts on it."
      action={
        <Button
          size="2"
          variant="soft"
          disabled={isLoading}
          onClick={() => createContent({ entity_type: 'canvas_page' })}
        >
          <Spinner loading={isLoading}>
            <PlusIcon aria-hidden />
          </Spinner>
          New page
        </Button>
      }
    />
  ) : (
    <BuildEmptyState
      variant="bare"
      icon={<FileIcon />}
      title="No page to preview on"
      description="Pages you can edit show here."
    />
  );
};

/**
 * The preview column: "Preview on <page> ▾" over the page, read-only, fit to
 * the column's width.
 */
const BrandKitPreview = () => {
  const { pages, page, setPage, isLoading } = usePreviewPages();
  if (isLoading && !page) {
    // The bar keeps its place while the pages load.
    return (
      <Flex direction="column" height="100%">
        <BuildPaneBar>
          <Text size="1" color="gray">
            Preview on
          </Text>
          <Skeleton width="160px" height="24px" />
        </BuildPaneBar>
        <Flex flexGrow="1" align="center" justify="center">
          <Spinner />
        </Flex>
      </Flex>
    );
  }
  if (!page) {
    // The bar stays, so the columns keep their shared top line.
    return (
      <Flex direction="column" height="100%">
        <BuildPreviewBar
          label="Preview on"
          value=""
          items={[]}
          emptyLabel="No page"
          onChange={setPage}
          testId="canvas-brand-kit-preview-page"
        />
        <Flex direction="column" flexGrow="1" p="5">
          <NoPreviewPage />
        </Flex>
      </Flex>
    );
  }
  const pagePath = getEditPagePath(page.path);
  const params = new URLSearchParams({
    [TASK_PARAM]: BRAND_KIT_TASK,
    [TASK_FROM_PARAM]: BRAND_KIT_PATH,
  });
  return (
    <Flex direction="column" height="100%">
      <BuildPreviewBar
        label="Preview on"
        value={page.path}
        items={pages}
        onChange={setPage}
        testId="canvas-brand-kit-preview-page"
        end={
          <>
            {/* Pages leave Build, as from "Where it's used". */}
            <Button size="1" variant="ghost" color="gray" asChild>
              <RouterLink to={pagePath}>
                <Pencil1Icon aria-hidden />
                Open in Edit
              </RouterLink>
            </Button>
            <ViewportSelector variant="bar" />
          </>
        }
      />
      {/* The page keeps the editor's accent, as in Edit (see main.tsx). */}
      <Theme asChild accentColor="blue">
        <Flex
          // Another page starts with its own canvas position.
          key={page.path}
          flexGrow="1"
          position="relative"
          overflow="hidden"
          minHeight="0"
        >
          <Routes
            location={`${BRAND_KIT_PREVIEW_BASE}${pagePath.replace(/^\/editor/, '')}?${params}`}
          >
            <Route
              path="preview/:entityType/:entityId"
              element={<EditorLayout context={EditorFrameContext.ENTITY} />}
            />
          </Routes>
        </Flex>
      </Theme>
    </Flex>
  );
};

/**
 * Build's Brand kit section.
 */
export const BrandKitSection = () => {
  const change = usePendingChanges('brand_kit')[BRAND_KIT_ID];
  const { state } = useLocation();
  return (
    <BuildEditorSection
      section="brand-kit"
      // Colors are config entities saved as they change; fonts are drafts.
      description="Colors and fonts used across the site. Colors publish right away; fonts publish with your other changes."
      change={change}
    >
      <Box className={styles.brandKitPanel}>
        <ErrorBoundary>
          <BrandKitPanel
            focusOnOpen={
              !!(state as typeof FOCUS_BRAND_KIT_STATE | null)?.focusBrandKit
            }
          />
        </ErrorBoundary>
      </Box>
      <Box flexGrow="1" minWidth="0" className={styles.brandKitPreview}>
        <BrandKitPreview />
      </Box>
    </BuildEditorSection>
  );
};
