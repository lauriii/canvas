import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  CodeIcon,
  MagnifyingGlassIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import {
  Flex,
  Heading,
  ScrollArea,
  Skeleton,
  Text,
  TextField,
} from '@radix-ui/themes';

import EmptyStateCallout from '@/components/EmptyStateCallout';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import {
  useGetCodeComponentsQuery,
  useGetContentTemplatesQuery,
} from '@/services/componentAndLayout';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';

import styles from './Navigation.module.css';

interface SitePart {
  key: string;
  label: string;
  to: string;
  // The route of the part, whatever it previews or selects.
  base: string;
}

interface SitePartGroup {
  title: string;
  icon: ReactNode;
  parts: SitePart[];
}

const byLabel = (a: SitePart, b: SitePart) => a.label.localeCompare(b.label);

/**
 * The top bar navigator in Build.
 *
 * It lists the site's shared parts, grouped by kind, with a search: code
 * components, content templates, page templates and patterns, as the user's
 * permissions allow. Pages are not listed: Edit's navigator has them. Moving
 * between parts keeps the page to return to. When the user may open none of
 * these kinds, it says so instead of calling the site empty.
 */
const BuildNavigator = ({ onSelect }: { onSelect?: () => void }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const { pathname } = useLocation();
  const {
    urlForCodeEditor,
    urlForEditor,
    urlForPatternEditor,
    urlForTemplateEditor,
  } = useEditorNavigation();
  const headlessSettings = useCanvasHeadlessSettings();
  // With a headless frontend, code components are not edited in Canvas.
  const canEditCode =
    hasPermission('codeComponents') &&
    (headlessSettings?.frontends.length ?? 0) === 0;
  const canEditTemplates = hasPermission('contentTemplates');
  const canEditPageTemplates = hasPermission('pageVariants');
  const canEditPatterns = hasPermission('patterns');

  const codeComponents = useGetCodeComponentsQuery(undefined, {
    skip: !canEditCode,
  });
  const templates = useGetContentTemplatesQuery(undefined, {
    skip: !canEditTemplates,
  });
  const pageVariants = useGetPageVariantsQuery(undefined, {
    skip: !canEditPageTemplates,
  });
  const patterns = useGetPatternsQuery(undefined, { skip: !canEditPatterns });
  const isLoading =
    codeComponents.isLoading ||
    templates.isLoading ||
    pageVariants.isLoading ||
    patterns.isLoading;

  const groups = useMemo((): SitePartGroup[] => {
    const result: SitePartGroup[] = [];
    if (canEditCode) {
      result.push({
        title: 'Code components',
        icon: <CodeIcon />,
        parts: Object.values(codeComponents.data ?? {})
          .map((component) => ({
            key: `code-${component.machineName}`,
            label: component.name,
            to: urlForCodeEditor(component.machineName),
            base: urlForCodeEditor(component.machineName),
          }))
          .sort(byLabel),
      });
    }
    if (canEditTemplates) {
      const parts: SitePart[] = [];
      Object.values(templates.data ?? {}).forEach((entityType) =>
        Object.values(entityType.bundles).forEach((bundle) =>
          Object.values(bundle.viewModes).forEach((viewMode) =>
            parts.push({
              key: `template-${viewMode.id}`,
              label: `${bundle.label} - ${viewMode.viewModeLabel} template`,
              to: urlForTemplateEditor(viewMode),
              base: `/template/${viewMode.entityType}/${viewMode.bundle}/${viewMode.viewMode}`,
            }),
          ),
        ),
      );
      result.push({
        title: 'Content templates',
        icon: <TemplateIcon />,
        parts: parts.sort(byLabel),
      });
    }
    if (canEditPageTemplates) {
      result.push({
        title: 'Page templates',
        icon: <TemplateIcon />,
        parts: Object.values(pageVariants.data ?? {})
          .map((variant) => ({
            key: `page-template-${variant.id}`,
            label: variant.label || variant.id,
            to: urlForEditor(PAGE_VARIANT_ENTITY_TYPE, variant.id),
            base: urlForEditor(PAGE_VARIANT_ENTITY_TYPE, variant.id),
          }))
          .sort(byLabel),
      });
    }
    if (canEditPatterns) {
      result.push({
        title: 'Patterns',
        icon: <SectionIcon />,
        parts: Object.values(patterns.data ?? {})
          .map((pattern) => ({
            key: `pattern-${pattern.id}`,
            label: pattern.name,
            to: urlForPatternEditor(pattern.id),
            base: urlForPatternEditor(pattern.id),
          }))
          .sort(byLabel),
      });
    }
    return result;
  }, [
    canEditCode,
    canEditTemplates,
    canEditPageTemplates,
    canEditPatterns,
    codeComponents.data,
    templates.data,
    pageVariants.data,
    patterns.data,
    urlForCodeEditor,
    urlForEditor,
    urlForPatternEditor,
    urlForTemplateEditor,
  ]);

  const term = searchTerm.trim().toLowerCase();
  const matchingGroups = groups
    .map((group) => ({
      ...group,
      parts: group.parts.filter((part) =>
        part.label.toLowerCase().includes(term),
      ),
    }))
    .filter((group) => group.parts.length > 0);

  return (
    <div data-testid="canvas-build-navigation-content">
      <Flex direction="row" gap="2" mb="4">
        <form
          className={styles.search}
          onSubmit={(event) => event.preventDefault()}
        >
          <TextField.Root
            autoComplete="off"
            id="canvas-build-navigation-search"
            placeholder="Search…"
            radius="medium"
            aria-label="Search templates, components and patterns"
            size="1"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon height="16" width="16" />
            </TextField.Slot>
          </TextField.Root>
        </form>
      </Flex>
      <ScrollArea scrollbars="vertical" style={{ height: 240 }}>
        {isLoading ? (
          <Flex direction="column" gap="2">
            <Skeleton height="1.2rem" />
            <Skeleton height="1.2rem" />
            <Skeleton height="1.2rem" />
          </Flex>
        ) : matchingGroups.length === 0 ? (
          <EmptyStateCallout
            title={
              term ? (
                <>
                  No templates, components or patterns match "
                  <strong>{searchTerm.trim()}</strong>"
                </>
              ) : groups.length === 0 ? (
                // The user's permissions cover none of the listed kinds, e.g.
                // a user who may only manage headless frontends.
                "You can't open templates, components or patterns here"
              ) : (
                'No templates, components or patterns yet'
              )
            }
            variant="surface"
          />
        ) : (
          <Flex direction="column" gap="4">
            {matchingGroups.map((group) => (
              <section key={group.title} aria-label={group.title}>
                <Heading as="h5" size="1" color="gray">
                  {group.title}
                </Heading>
                <Flex direction="column" gap="1" mt="2" asChild>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                    {group.parts.map((part) => {
                      const isCurrent =
                        pathname === part.base ||
                        pathname.startsWith(`${part.base}/`);
                      return (
                        <li key={part.key} className={styles.item}>
                          <Link
                            to={part.to}
                            className={styles.pageLink}
                            onClick={onSelect}
                            aria-current={isCurrent ? 'page' : undefined}
                          >
                            <Flex align="center" gap="2" p="1">
                              {group.icon}
                              <Text
                                size="1"
                                weight={isCurrent ? 'bold' : 'regular'}
                              >
                                {part.label}
                              </Text>
                            </Flex>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </Flex>
              </section>
            ))}
          </Flex>
        )}
      </ScrollArea>
    </div>
  );
};

export default BuildNavigator;
