import { useState } from 'react';
import { Route, Routes } from 'react-router';
import { Box, Flex, Heading, Spinner, Text, Theme } from '@radix-ui/themes';

import ErrorBoundary from '@/components/error/ErrorBoundary';
import PatternList from '@/components/list/PatternList';
import Code from '@/components/sidePanel/Code';
import Library from '@/components/sidePanel/Library';
import { SeeAsEditorsButton } from '@/components/sidePanel/LibraryPreviewAsEditor';
import LibraryToolbar from '@/components/sidePanel/LibraryToolbar';
import PageVariants from '@/components/sidePanel/PageVariants';
import Templates from '@/components/sidePanel/Templates';
import BrandKitPanel from '@/features/brandKit/BrandKitPanel';
import { useBrandKitPreviewPage } from '@/features/brandKit/useBrandKitTask';
import { getBuildSection } from '@/features/build/shell/buildSections';
import { getEditPagePath } from '@/features/build/shell/workspaceReturn';
import EditorLayout from '@/features/editor/EditorLayout';
import HeadlessFrontendsPage from '@/features/headlessFrontends/HeadlessFrontendsPage';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import {
  BRAND_KIT_TASK,
  TASK_FROM_PARAM,
  TASK_PARAM,
} from '@/hooks/useWorkspaceMode';

import type { ReactNode } from 'react';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildShell.module.css';

/**
 * The first cut of Build's sections, on the way to the section tables.
 *
 * Each section shows its header (H1 and one sentence) over the list the side
 * panel used to show, so every section works while the section tables,
 * item pages and inline sections are built.
 *
 * @todo Replace each with its section page, see build-workspace spec section 3.
 */

interface SectionFrameProps {
  section: BuildSectionId;
  description: string;
  children: ReactNode;
  // The width of the body. Lists made for the side panel stay narrow.
  bodyWidth?: string;
}

/**
 * A Build section's page: the section's name, a sentence, and its body.
 */
export const BuildSectionFrame = ({
  section,
  description,
  children,
  bodyWidth = '520px',
}: SectionFrameProps) => (
  <Box className={styles.sectionPage}>
    <Box className={styles.sectionContent}>
      <Heading as="h1" size="6" mb="1">
        {getBuildSection(section)?.label}
      </Heading>
      <Text as="p" size="2" color="gray" mb="5">
        {description}
      </Text>
      <Box maxWidth={bodyWidth}>{children}</Box>
    </Box>
  </Box>
);

/**
 * Shown in place of a section the current user may not use.
 *
 * The navigation stays usable around it.
 */
export const NoSectionAccess = ({ section }: { section: BuildSectionId }) => (
  <Box className={styles.sectionPage}>
    <Flex className={styles.sectionContent} direction="column" gap="2">
      <Heading as="h1" size="6">
        {getBuildSection(section)?.label}
      </Heading>
      <Text as="p" size="2" color="gray">
        You don&apos;t have access to {getBuildSection(section)?.label}.
      </Text>
    </Flex>
  </Box>
);

const PatternsBody = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const headlessSettings = useCanvasHeadlessSettings();
  return (
    <ErrorBoundary title="An unexpected error has occurred while fetching patterns.">
      <Text as="p" size="1" color="gray" mb="3">
        To make one, select components on a page and choose Save as pattern.
      </Text>
      <LibraryToolbar
        type="pattern"
        searchTerm={searchTerm}
        onSearch={setSearchTerm}
        showNewMenu={false}
      />
      <PatternList
        searchTerm={searchTerm}
        frontendComponentsOnly={(headlessSettings?.frontends.length ?? 0) > 0}
      />
    </ErrorBoundary>
  );
};

// The page that previews the brand kit is rendered under the brand kit's
// own route, as the editor reads the page from the route. ?task=brand-kit
// keeps it read-only, and ?from=<this route> keeps it from becoming the page
// to return to.
// @see EditorLayout
// @see useReturnableLocation()
const BRAND_KIT_PREVIEW_BASE = '/build/brand-kit/preview';

const BrandKitPreview = () => {
  const { previewPage, isLoading } = useBrandKitPreviewPage();
  if (isLoading) {
    return (
      <Flex align="center" justify="center" height="100%">
        <Spinner />
      </Flex>
    );
  }
  if (!previewPage) {
    return (
      <Flex align="center" justify="center" height="100%">
        <Text size="2" color="gray">
          Create a page to preview your brand kit.
        </Text>
      </Flex>
    );
  }
  const pagePath = getEditPagePath(previewPage.path);
  const params = new URLSearchParams({
    [TASK_PARAM]: BRAND_KIT_TASK,
    [TASK_FROM_PARAM]: '/build/brand-kit',
  });
  return (
    <Flex direction="column" height="100%">
      <Box px="4" py="2">
        <Text as="p" size="1" color="gray">
          Preview on: {previewPage.label}
        </Text>
      </Box>
      <Flex flexGrow="1" position="relative" overflow="hidden" minHeight="0">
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
 * The brand kit: its panel on the left, a page previewing it on the right.
 */
const BrandKitSection = () => (
  <Flex className={styles.brandKit} height="100%">
    <Box className={styles.brandKitPanel} p="5">
      <Heading as="h1" size="6" mb="1">
        Brand kit
      </Heading>
      <Text as="p" size="2" color="gray" mb="4">
        Colors and fonts used across the site.
      </Text>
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

/**
 * The content of each Build section.
 */
export const INTERIM_SECTIONS: Record<BuildSectionId, ReactNode> = {
  changes: (
    <BuildSectionFrame
      section="changes"
      description="Changes to templates, code components, patterns and the brand kit that are not published yet."
    >
      <Text as="p" size="2">
        Review and publish them with the review button in the top bar.
      </Text>
    </BuildSectionFrame>
  ),
  components: (
    <BuildSectionFrame
      section="components"
      description="React components written in Canvas. Add one to the Library so editors can use it."
    >
      <Code />
    </BuildSectionFrame>
  ),
  patterns: (
    <BuildSectionFrame
      section="patterns"
      description="Groups of components editors add as a starting point. Pages get a copy, so changes here don't update pages already using one."
    >
      <PatternsBody />
    </BuildSectionFrame>
  ),
  'content-templates': (
    <BuildSectionFrame
      section="content-templates"
      description="How each type of content is laid out. A change shows on every item of that type."
    >
      <ErrorBoundary>
        <Templates includePageTemplates={false} />
      </ErrorBoundary>
    </BuildSectionFrame>
  ),
  'page-templates': (
    <BuildSectionFrame
      section="page-templates"
      description="The header, footer and sidebars around each page."
    >
      <ErrorBoundary>
        <PageVariants />
      </ErrorBoundary>
    </BuildSectionFrame>
  ),
  'brand-kit': <BrandKitSection />,
  library: (
    <BuildSectionFrame
      section="library"
      description="Choose what editors can add to pages. Who can use what is still set by permissions."
    >
      <Flex justify="end" mb="2">
        <SeeAsEditorsButton />
      </Flex>
      <ErrorBoundary>
        <Library />
      </ErrorBoundary>
    </BuildSectionFrame>
  ),
  headless: <HeadlessFrontendsPage />,
};
