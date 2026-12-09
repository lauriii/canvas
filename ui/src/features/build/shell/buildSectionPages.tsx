import { Box, Flex, Heading, Text } from '@radix-ui/themes';

import { BrandKitSection } from '@/features/build/sections/brandKit';
import { UnpublishedChangesSection } from '@/features/build/sections/changes';
import { CodeComponentsSection } from '@/features/build/sections/components';
import { ContentTemplatesSection } from '@/features/build/sections/contentTemplates';
import { GlobalCssSection } from '@/features/build/sections/globalCss';
import { EditorsLibrarySection } from '@/features/build/sections/library';
import { PageTemplatesSection } from '@/features/build/sections/pageTemplates';
import { PatternsSection } from '@/features/build/sections/patterns';
import { getBuildSection } from '@/features/build/shell/buildSections';
import HeadlessFrontendsPage from '@/features/headlessFrontends/HeadlessFrontendsPage';

import type { ReactNode } from 'react';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildShell.module.css';

/**
 * The page of each Build section, and what shows instead of a section the
 * user may not use.
 *
 * @see build-workspace spec section 3
 */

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

/**
 * The page of each Build section, at its path.
 *
 * @see BUILD_SECTIONS
 */
export const BUILD_SECTION_PAGES: Record<BuildSectionId, ReactNode> = {
  changes: <UnpublishedChangesSection />,
  components: <CodeComponentsSection />,
  'global-css': <GlobalCssSection />,
  patterns: <PatternsSection />,
  'content-templates': <ContentTemplatesSection />,
  'page-templates': <PageTemplatesSection />,
  'brand-kit': <BrandKitSection />,
  library: <EditorsLibrarySection />,
  headless: <HeadlessFrontendsPage />,
};
