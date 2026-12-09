import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { ChevronDownIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Box, Button, Flex, Popover, Text, TextField } from '@radix-ui/themes';

import { getBuildSection } from '@/features/build/shell/buildSections';
import {
  getEditReturnFrom,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { getPageExtension } from '@/hooks/useWorkspaceMode';
import {
  useGetCodeComponentsQuery,
  useGetContentTemplatesQuery,
} from '@/services/componentAndLayout';
import { useGetPageVariantsQuery } from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';

import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildShell.module.css';

// How many other items the menu lists before "Type to find N more".
const MAX_SIBLINGS = 8;

interface CrumbItem {
  id: string;
  label: string;
  // The item's editor.
  path: string;
}

interface ItemCrumbProps {
  section: BuildSectionId;
  // The open item's id, among the items.
  currentId: string;
  // The open item's name, until the items load.
  fallbackLabel: string;
  items: CrumbItem[];
}

/**
 * The open item in Build's breadcrumb: its name, and a menu to switch items.
 *
 * The menu lists the other items of the same section, with a search field,
 * so builders move between them without going back to the list. Enter in
 * the search field opens the first match. A link keeps the page Build was
 * opened from (?from=).
 */
const ItemCrumb = ({
  section,
  currentId,
  fallbackLabel,
  items,
}: ItemCrumbProps) => {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const from = getEditReturnFrom(search);
  const label =
    items.find((item) => item.id === currentId)?.label || fallbackLabel;
  const sectionLabel = getBuildSection(section)?.label ?? '';
  const siblings = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items
      .filter((item) => item.id !== currentId)
      .filter((item) => !term || item.label.toLowerCase().includes(term))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [items, currentId, query]);
  const openItem = (item: CrumbItem) => {
    setIsOpen(false);
    navigate(withFrom(item.path, from));
  };

  return (
    <Popover.Root
      open={isOpen}
      onOpenChange={(nextIsOpen) => {
        setIsOpen(nextIsOpen);
        setQuery('');
      }}
    >
      <Popover.Trigger>
        <Button
          size="1"
          variant="soft"
          color="gray"
          highContrast
          className={styles.itemCrumb}
          data-testid="canvas-build-item-crumb"
        >
          <span className={styles.crumbLabel}>{label}</span>
          <ChevronDownIcon />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        size="1"
        width="260px"
        align="start"
        aria-label={`Other ${sectionLabel.toLowerCase()}`}
      >
        <Text as="p" size="1" color="gray" weight="medium" mb="2">
          {sectionLabel}
        </Text>
        <TextField.Root
          size="1"
          placeholder="Jump to…"
          aria-label={`Search ${sectionLabel.toLowerCase()}`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter opens the first match.
            if (event.key === 'Enter' && siblings.length) {
              event.preventDefault();
              openItem(siblings[0]);
            }
          }}
        >
          <TextField.Slot>
            <MagnifyingGlassIcon />
          </TextField.Slot>
        </TextField.Root>
        <Flex direction="column" mt="2" role="list">
          {siblings.slice(0, MAX_SIBLINGS).map((item) => (
            <Box key={item.id} role="listitem">
              <Button
                size="1"
                variant="ghost"
                color="gray"
                highContrast
                className={styles.crumbMenuItem}
                onClick={() => openItem(item)}
              >
                {item.label}
              </Button>
            </Box>
          ))}
          {siblings.length === 0 && (
            <Text size="1" color="gray">
              {query
                ? 'Nothing matches.'
                : `No other ${sectionLabel.toLowerCase()}.`}
            </Text>
          )}
          {siblings.length > MAX_SIBLINGS && (
            <Text size="1" color="gray" mt="1">
              Type to find {siblings.length - MAX_SIBLINGS} more.
            </Text>
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
};

/**
 * The code component open in the code editor.
 */
export const CodeComponentCrumb = () => {
  const { codeComponentId = '' } = useParams();
  const { data } = useGetCodeComponentsQuery();
  const items = useMemo(
    () =>
      Object.values(data ?? {})
        .filter((component) => component.type !== 'external')
        .map((component) => ({
          id: component.machineName,
          label: component.name,
          path: `/code-editor/component/${component.machineName}`,
        })),
    [data],
  );
  if (!codeComponentId) {
    return null;
  }
  return (
    <ItemCrumb
      section="components"
      currentId={codeComponentId}
      fallbackLabel={codeComponentId}
      items={items}
    />
  );
};

/**
 * The pattern open in the pattern editor.
 */
export const PatternCrumb = () => {
  const { patternId = '' } = useParams();
  const { data } = useGetPatternsQuery();
  const items = useMemo(
    () =>
      Object.values(data ?? {}).map((pattern) => ({
        id: pattern.id,
        label: pattern.name,
        path: `/pattern/${pattern.id}`,
      })),
    [data],
  );
  return (
    <ItemCrumb
      section="patterns"
      currentId={patternId}
      fallbackLabel="Pattern"
      items={items}
    />
  );
};

/**
 * The content template open in the template editor, e.g. "Article · Full
 * content".
 */
export const ContentTemplateCrumb = () => {
  const { entityType = '', bundle = '', viewMode = '' } = useParams();
  const { data } = useGetContentTemplatesQuery();
  const items = useMemo(
    () =>
      Object.entries(data ?? {}).flatMap(([entityTypeId, entityTypeData]) =>
        Object.entries(entityTypeData.bundles).flatMap(
          ([bundleId, bundleData]) =>
            Object.entries(bundleData.viewModes).map(([viewModeId, tpl]) => ({
              id: `${entityTypeId}.${bundleId}.${viewModeId}`,
              label: `${bundleData.label} · ${tpl.viewModeLabel}`,
              path: `/template/${entityTypeId}/${bundleId}/${viewModeId}`,
            })),
        ),
      ),
    [data],
  );
  return (
    <ItemCrumb
      section="content-templates"
      currentId={`${entityType}.${bundle}.${viewMode}`}
      fallbackLabel={bundle}
      items={items}
    />
  );
};

/**
 * The page template open in the page template editor.
 */
export const PageTemplateCrumb = () => {
  const { entityId = '' } = useParams();
  const { data } = useGetPageVariantsQuery();
  const items = useMemo(
    () =>
      Object.values(data ?? {}).map((variant) => ({
        id: variant.id,
        label: variant.label || variant.id,
        path: `/editor/page_variant/${variant.id}`,
      })),
    [data],
  );
  return (
    <ItemCrumb
      section="page-templates"
      currentId={entityId}
      fallbackLabel="Page template"
      items={items}
    />
  );
};

/**
 * The page extension open in Build.
 */
export const ExtensionCrumb = () => {
  const { pathname } = useLocation();
  const extension = getPageExtension(pathname);
  return extension ? (
    <Text size="2" weight="medium" className={styles.crumbLabel}>
      {extension.name}
    </Text>
  ) : null;
};
