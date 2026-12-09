import { useMemo } from 'react';
import { Route, Routes } from 'react-router';
import {
  Box,
  Flex,
  Heading,
  Select,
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
import {
  ChangeCell,
  useBuildListParams,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import { getEditPagePath } from '@/features/build/shell/workspaceReturn';
import EditorLayout from '@/features/editor/EditorLayout';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import {
  BRAND_KIT_TASK,
  TASK_FROM_PARAM,
  TASK_PARAM,
} from '@/hooks/useWorkspaceMode';
import { useGetContentListQuery } from '@/services/content';

import type { LabeledLocation } from '@/features/ui/uiSlice';

import styles from '@/features/build/shell/BuildShell.module.css';

/**
 * Build's Brand kit section: the brand kit's colors and fonts on the left, a
 * page that previews them on the right.
 *
 * It is its own editor. The page previewed is the one Build was entered
 * from, or else the most recently changed one; "Preview on: <page>" picks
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
  pages: LabeledLocation[];
  page: LabeledLocation | null;
  setPage: (path: string) => void;
  isLoading: boolean;
} => {
  const { previewPage, isLoading: isLoadingDefault } = useBrandKitPreviewPage();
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
    return all.map((listedPage) =>
      (titleCounts.get(listedPage.label) ?? 0) > 1
        ? {
            ...listedPage,
            label: `${listedPage.label} · ${urls.get(listedPage.path) ?? listedPage.path}`,
          }
        : listedPage,
    );
  }, [pageList, previewPage]);
  const chosen = searchParams.get(PREVIEW_PARAM);
  return {
    pages,
    page: pages.find((listed) => listed.path === chosen) ?? previewPage,
    setPage: (path) => setParam(PREVIEW_PARAM, path),
    isLoading: isLoadingDefault || isLoadingPages,
  };
};

/**
 * The preview column: "Preview on: <page> ▾" over the page.
 */
const BrandKitPreview = () => {
  const { pages, page, setPage, isLoading } = usePreviewPages();
  if (isLoading && !page) {
    return (
      <Flex align="center" justify="center" height="100%">
        <Spinner />
      </Flex>
    );
  }
  if (!page) {
    return (
      <Flex align="center" justify="center" height="100%">
        <Text size="2" color="gray">
          Create a page to preview your brand kit.
        </Text>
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
      <Flex align="center" gap="2" px="4" py="2" className={styles.previewBar}>
        <Text size="1" color="gray" id="canvas-brand-kit-preview-page">
          Preview on:
        </Text>
        <Select.Root size="1" value={page.path} onValueChange={setPage}>
          <Select.Trigger
            variant="ghost"
            aria-labelledby="canvas-brand-kit-preview-page"
            data-testid="canvas-brand-kit-preview-page"
          />
          <Select.Content position="popper">
            {pages.map((listed) => (
              <Select.Item key={listed.path} value={listed.path}>
                {listed.label}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      </Flex>
      <Flex
        // Another page starts with its own canvas position and zoom.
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
    </Flex>
  );
};

/**
 * Build's Brand kit section.
 */
export const BrandKitSection = () => {
  const change = usePendingChanges('brand_kit')[BRAND_KIT_ID];
  return (
    <Flex
      className={styles.brandKit}
      height="100%"
      data-testid="canvas-build-section-brand-kit"
    >
      <Box className={styles.brandKitPanel} p="5">
        <Heading as="h1" size="6" mb="1">
          Brand kit
        </Heading>
        <Text as="p" size="2" color="gray" mb={change ? '2' : '4'}>
          Colors and fonts used across the site.
        </Text>
        {change && (
          <Box mb="4">
            <ChangeCell change={change} />
          </Box>
        )}
        <ErrorBoundary>
          <BrandKitPanel />
        </ErrorBoundary>
      </Box>
      {/* The page keeps the editor's accent, as in Edit (see main.tsx). */}
      <Theme asChild accentColor="blue">
        <Box flexGrow="1" minWidth="0" className={styles.brandKitPreview}>
          <BrandKitPreview />
        </Box>
      </Theme>
    </Flex>
  );
};
