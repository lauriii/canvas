import { Link as RouterLink } from 'react-router';
import { LockClosedIcon } from '@radix-ui/react-icons';
import { Box, Button } from '@radix-ui/themes';

import {
  BuildEmptyState,
  BuildSectionHeader,
} from '@/features/build/BuildSectionPage';
import { BrandKitSection } from '@/features/build/sections/brandKit';
import { UnpublishedChangesSection } from '@/features/build/sections/changes';
import { CodeComponentsSection } from '@/features/build/sections/components';
import { ContentTemplatesSection } from '@/features/build/sections/contentTemplates';
import { GlobalCssSection } from '@/features/build/sections/globalCss';
import { EditorsLibrarySection } from '@/features/build/sections/library';
import { PageTemplatesSection } from '@/features/build/sections/pageTemplates';
import { PatternsSection } from '@/features/build/sections/patterns';
import {
  BUILD_FALLBACK_ORDER,
  getBuildSection,
  getBuildSectionNoun,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import HeadlessFrontendsPage from '@/features/headlessFrontends/HeadlessFrontendsPage';

import type { ReactNode } from 'react';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from '@/features/build/BuildSection.module.css';

/**
 * The page of each Build section, and what shows instead of a section the
 * user may not use.
 *
 * @see build-workspace spec section 3
 */

/**
 * Shown in place of a section the current user may not use, or of its
 * editor: they lack the permission.
 *
 * Laid out as the list pages, with the way to the first section they may
 * use. The navigation stays usable around it. An item that can't be found
 * says so in the same place (see BuildItemPage).
 *
 * @param what
 *   (optional) What they may not use, e.g. "the code editor". Defaults to
 *   the section's name.
 */
export const NoSectionAccess = ({
  section,
  what,
}: {
  section: BuildSectionId;
  what?: string;
}) => {
  const isPermitted = useBuildSectionAccess();
  const { from } = useWorkspaceReturn();
  const label = what ?? getBuildSectionNoun(section);
  const next = getBuildSection(
    BUILD_FALLBACK_ORDER.find((id) => id !== section && isPermitted(id)),
  );
  return (
    <Box className={styles.page}>
      <Box className={styles.content}>
        <BuildSectionHeader section={section} />
        <BuildEmptyState
          icon={<LockClosedIcon />}
          title={`You don't have access to ${label}.`}
          description="Ask a site administrator for access."
          action={
            next && (
              <Button size="2" variant="soft" asChild>
                <RouterLink to={withFrom(next.path, from)}>
                  Go to {next.label}
                </RouterLink>
              </Button>
            )
          }
        />
      </Box>
    </Box>
  );
};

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
