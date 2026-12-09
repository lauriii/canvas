import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { ChevronDownIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  Popover,
  Separator,
  Text,
  TextField,
} from '@radix-ui/themes';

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

import type { ReactNode } from 'react';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildShell.module.css';

// How many other items the menu lists before "Type to find N more".
const MAX_SIBLINGS = 8;

/**
 * An item of a Build section, as the breadcrumb and Build's search list it.
 */
export interface BuildItem {
  id: string;
  label: string;
  // The item's editor.
  path: string;
  // The item's page, for sections that have item pages.
  itemPath?: string;
}

interface ItemCrumbProps {
  section: BuildSectionId;
  // The open item's id, among the items.
  currentId: string;
  // The open item's name, until the items load.
  fallbackLabel: string;
  items: BuildItem[];
  // The item's page, when an editor is open: the menu leads to it first, as
  // "Overview".
  overviewPath?: string | null;
  // Whether the other items open on their item pages rather than in their
  // editors, as they do from an item page.
  toItemPages?: boolean;
  // The item's own entries, above the other items: e.g. "Where it's used"
  // and the item's actions. Given a function that closes the menu.
  menu?: (close: () => void) => ReactNode;
}

/**
 * An entry of the breadcrumb's item menu.
 */
export const CrumbMenuItem = ({
  children,
  onClick,
  disabled = false,
  title,
  color,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  // Why it is disabled.
  title?: string;
  color?: 'red';
}) => (
  <Button
    size="1"
    variant="ghost"
    color={color ?? 'gray'}
    highContrast={!color}
    className={styles.crumbMenuItem}
    onClick={onClick}
    disabled={disabled}
    title={title}
  >
    {children}
  </Button>
);

/**
 * The open item in Build's breadcrumb: its name, and a menu to switch items.
 *
 * The menu lists the other items of the same section, with a search field,
 * so builders move between them without going back to the list. Enter in
 * the search field opens the first match. A link keeps the page Build was
 * opened from (?from=).
 *
 * From an editor, the menu first leads to the item's page ("Overview"), and
 * the other items open in their editors. From an item page, they open on
 * their item pages.
 */
export const ItemCrumb = ({
  section,
  currentId,
  fallbackLabel,
  items,
  overviewPath,
  toItemPages = false,
  menu,
}: ItemCrumbProps) => {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const from = getEditReturnFrom(search);
  const label =
    items.find((item) => item.id === currentId)?.label || fallbackLabel;
  const buildSection = getBuildSection(section);
  const sectionLabel = buildSection?.label ?? '';
  const siblings = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items
      .filter((item) => item.id !== currentId)
      .filter((item) => !term || item.label.toLowerCase().includes(term))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [items, currentId, query]);
  const close = () => setIsOpen(false);
  const openItem = (item: BuildItem) => {
    setIsOpen(false);
    navigate(
      withFrom(toItemPages ? (item.itemPath ?? item.path) : item.path, from),
    );
  };
  const hasMenu = !!menu || !!overviewPath;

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
        width={hasMenu ? '300px' : '260px'}
        align="start"
        aria-label={hasMenu ? label : `Other ${sectionLabel.toLowerCase()}`}
      >
        {hasMenu && (
          <>
            <Flex direction="column" role="group" aria-label={label}>
              {overviewPath && (
                <CrumbMenuItem
                  onClick={() => {
                    close();
                    navigate(withFrom(overviewPath, from));
                  }}
                >
                  {buildSection?.icon}
                  Overview
                </CrumbMenuItem>
              )}
              {menu?.(close)}
            </Flex>
            <Separator size="4" my="2" />
          </>
        )}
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

interface ItemsOptions {
  // Whether to leave the list unloaded.
  skip?: boolean;
}

/**
 * Returns the code components, with their editors and item pages.
 *
 * Components from a headless frontend are left out: Build can't change them.
 */
export const useCodeComponentItems = ({ skip }: ItemsOptions = {}) => {
  const { data } = useGetCodeComponentsQuery(undefined, { skip });
  return useMemo(
    () =>
      Object.values(data ?? {})
        .filter((component) => component.type !== 'external')
        .map((component): BuildItem => ({
          id: component.machineName,
          label: component.name,
          path: `/code-editor/component/${component.machineName}`,
          itemPath: `/build/components/${component.machineName}`,
        })),
    [data],
  );
};

/**
 * Returns the patterns, with their editors.
 */
export const usePatternItems = ({ skip }: ItemsOptions = {}) => {
  const { data } = useGetPatternsQuery(undefined, { skip });
  return useMemo(
    () =>
      Object.values(data ?? {}).map((pattern): BuildItem => ({
        id: pattern.id,
        label: pattern.name,
        path: `/pattern/${pattern.id}`,
      })),
    [data],
  );
};

/**
 * Returns the content templates, e.g. "Article · Full content", with their
 * editors.
 */
export const useContentTemplateItems = ({ skip }: ItemsOptions = {}) => {
  const { data } = useGetContentTemplatesQuery(undefined, { skip });
  return useMemo(
    () =>
      Object.entries(data ?? {}).flatMap(([entityTypeId, entityTypeData]) =>
        Object.entries(entityTypeData.bundles).flatMap(
          ([bundleId, bundleData]) =>
            Object.entries(bundleData.viewModes).map(
              ([viewModeId, tpl]): BuildItem => ({
                id: `${entityTypeId}.${bundleId}.${viewModeId}`,
                label: `${bundleData.label} · ${tpl.viewModeLabel}`,
                path: `/template/${entityTypeId}/${bundleId}/${viewModeId}`,
              }),
            ),
        ),
      ),
    [data],
  );
};

/**
 * Returns the page templates, with their editors.
 */
export const usePageTemplateItems = ({ skip }: ItemsOptions = {}) => {
  const { data } = useGetPageVariantsQuery(undefined, { skip });
  return useMemo(
    () =>
      Object.values(data ?? {}).map((variant): BuildItem => ({
        id: variant.id,
        label: variant.label || variant.id,
        path: `/editor/page_variant/${variant.id}`,
      })),
    [data],
  );
};

/**
 * The pattern open in the pattern editor.
 */
export const PatternCrumb = () => {
  const { patternId = '' } = useParams();
  const items = usePatternItems();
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
  const items = useContentTemplateItems();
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
  const items = usePageTemplateItems();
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
