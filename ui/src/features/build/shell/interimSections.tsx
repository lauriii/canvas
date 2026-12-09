import { Box, Flex, Heading, Text } from '@radix-ui/themes';

import { BrandKitSection } from '@/features/build/sections/brandKit';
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
 * The first cut of Build's sections, on the way to the section tables.
 *
 * Each section shows its header (H1 and one sentence) over the list the side
 * panel used to show, so every section works while the section tables,
 * item pages and inline sections are built.
 *
 * Code components, Patterns, Content templates, Page templates and Editors'
 * library already have their section pages.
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
  components: <CodeComponentsSection />,
  'global-css': <GlobalCssSection />,
  patterns: <PatternsSection />,
  'content-templates': <ContentTemplatesSection />,
  'page-templates': <PageTemplatesSection />,
  'brand-kit': <BrandKitSection />,
  library: <EditorsLibrarySection />,
  headless: <HeadlessFrontendsPage />,
};
