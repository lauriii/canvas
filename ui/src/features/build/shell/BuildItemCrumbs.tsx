import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ChevronDownIcon,
  CodeIcon,
  LayoutIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import { Button, Popover, Skeleton, Text, Tooltip } from '@radix-ui/themes';

import { getItemFolder } from '@/features/build/editModeKit';
import BuildItemPicker from '@/features/build/shell/BuildItemPicker';
import {
  getBuildSection,
  getBuildSectionNoun,
} from '@/features/build/shell/buildSections';
import {
  getEditReturnFrom,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import useWorkspaceMode, { getPageExtension } from '@/hooks/useWorkspaceMode';
import {
  useGetCodeComponentsQuery,
  useGetContentTemplatesQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';
import { getAltLabel } from '@/utils/shortcuts';

import type { ReactNode } from 'react';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

import styles from './BuildShell.module.css';

/**
 * An item of a Build section, as the breadcrumb and Build's search list it.
 */
export interface BuildItem {
  id: string;
  label: string;
  // Its section's icon, as Build's sidebar shows it.
  icon: ReactNode;
  // The item's editor.
  path: string;
  // The item's page, for sections that have item pages.
  itemPath?: string;
  // What the breadcrumb's switcher groups it under, e.g. its folder.
  group?: string;
  // Its name under its group, e.g. "Full content" under "Article".
  groupLabel?: string;
}

/**
 * The items of a Build section, while they load.
 */
export interface BuildItems {
  items: BuildItem[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

// Above how many items the switcher has a search field.
const SEARCH_THRESHOLD = 7;

// What one item of each section is called, e.g. "Switch code component".
const ITEM_NOUNS: Partial<Record<BuildSectionId, string>> = {
  components: 'code component',
  patterns: 'pattern',
  'content-templates': 'content template',
  'page-templates': 'page template',
};

interface ItemCrumbProps {
  section: BuildSectionId;
  // The open item's id, among the items.
  currentId: string;
  // The open item's name, when it isn't among the items, e.g. it was
  // deleted.
  fallbackLabel: string;
  list: BuildItems;
  // Whether items open on their item pages rather than in their editors,
  // as they do from an item page.
  toItemPages?: boolean;
  // Whether to group the items under their `group`, until a search.
  grouped?: boolean;
}

/**
 * The open item in Build's breadcrumb: its icon, its name, and a switcher to
 * open another item of the same section.
 *
 * The switcher lists every item of the section, the open one checked:
 * builders move between items without going back to the list. Above
 * SEARCH_THRESHOLD items, a search field is over the list. It is keyboard
 * driven (see BuildItemPicker). Enter or a click opens an
 * item where the user is: in its editor from an editor, on its item page
 * from an item page. ⌥Enter or ⌥click opens the other one, as in "Search
 * Build". Tab closes it. A link keeps the page Build was opened from
 * (?from=).
 *
 * The only item of its section has nothing to switch to: its crumb has no
 * chevron and no switcher. On its item page it is the current page; in its
 * editor it links to its item page.
 *
 * Until the items load, the crumb holds a placeholder of a name's size, not
 * a stand-in name that would then change. On an item page, an item that
 * isn't among them is "Not found", as the page says.
 *
 * The item's actions are in its "⋯" menu: next to the crumb in an editor,
 * in the header on an item page.
 *
 * @see ItemActionsMenu
 */
export const ItemCrumb = ({
  section,
  currentId,
  fallbackLabel,
  list,
  toItemPages = false,
  grouped = false,
}: ItemCrumbProps) => {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [isTipOpen, setIsTipOpen] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const labelRef = useRef<HTMLSpanElement>(null);
  const from = getEditReturnFrom(search);
  const current = list.items.find((item) => item.id === currentId);
  const label = current?.label || fallbackLabel;
  const isPending = !current && list.isLoading;
  const buildSection = getBuildSection(section);
  const sectionLabel = getBuildSectionNoun(section) ?? '';
  const noun = ITEM_NOUNS[section] ?? 'item';
  const items = useMemo(
    () => [...list.items].sort((a, b) => a.label.localeCompare(b.label)),
    [list.items],
  );

  // A shortened name shows in full in a tooltip.
  useLayoutEffect(() => {
    const element = labelRef.current;
    if (!element) {
      return;
    }
    const measure = () =>
      setIsTruncated(element.scrollWidth > element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [label, isPending]);

  // On the page of an item that doesn't exist, e.g. a mistyped URL, the
  // page says "Not found": so does the crumb, with nothing to switch.
  if (toItemPages && !current && !list.isLoading && !list.isError) {
    return (
      <Text
        as="span"
        size="2"
        weight="medium"
        aria-current="page"
        className={styles.currentCrumb}
      >
        Not found
      </Text>
    );
  }

  // The only item of its section: a name, or a link to its item page.
  if (current && !list.isLoading && items.length === 1) {
    const content = (
      <>
        <span className={styles.itemCrumbIcon} aria-hidden>
          {current.icon ?? buildSection?.icon}
        </span>
        <span ref={labelRef} className={styles.crumbLabel} data-crumb-label>
          {label}
        </span>
      </>
    );
    const overview = !toItemPages ? current.itemPath : undefined;
    return (
      <Tooltip
        content={label}
        open={isTipOpen && isTruncated}
        onOpenChange={setIsTipOpen}
      >
        {overview ? (
          <Button
            asChild
            size="1"
            variant="ghost"
            color="gray"
            className={clsx(styles.itemCrumb, styles.itemCrumbLink)}
            data-testid="canvas-build-item-crumb"
            data-item-crumb
          >
            <Link to={withFrom(overview, from)}>{content}</Link>
          </Button>
        ) : (
          <Text
            as="span"
            size="2"
            weight="medium"
            aria-current="page"
            tabIndex={isTruncated ? 0 : undefined}
            className={clsx(styles.itemCrumb, styles.itemCrumbPlain)}
            data-testid="canvas-build-item-crumb"
            data-item-crumb
          >
            {content}
          </Text>
        )}
      </Tooltip>
    );
  }

  const openItem = (item: BuildItem, alt: boolean) => {
    setIsOpen(false);
    const toItemPage = alt ? !toItemPages : toItemPages;
    navigate(
      withFrom(toItemPage ? (item.itemPath ?? item.path) : item.path, from),
    );
  };

  return (
    <Popover.Root
      open={isOpen}
      onOpenChange={(nextIsOpen) => {
        setIsOpen(nextIsOpen);
        setIsTipOpen(false);
      }}
    >
      <Tooltip
        content={label}
        open={isTipOpen && isTruncated && !isOpen}
        onOpenChange={setIsTipOpen}
      >
        <Popover.Trigger>
          <Button
            size="1"
            variant="soft"
            color="gray"
            className={styles.itemCrumb}
            data-testid="canvas-build-item-crumb"
            data-item-crumb
            aria-label={
              isPending ? `Switch ${noun}` : `${label}, switch ${noun}`
            }
            aria-busy={isPending || undefined}
          >
            {isPending ? (
              <>
                <Skeleton width="16px" height="16px" />
                <Skeleton width="80px" height="10px" />
              </>
            ) : (
              <>
                <span className={styles.itemCrumbIcon} aria-hidden>
                  {current?.icon ?? buildSection?.icon}
                </span>
                <span
                  ref={labelRef}
                  className={styles.crumbLabel}
                  data-crumb-label
                >
                  {label}
                </span>
              </>
            )}
            <ChevronDownIcon className={styles.itemCrumbChevron} />
          </Button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Content
        size="1"
        width="280px"
        align="start"
        sideOffset={4}
        className={styles.switcher}
        aria-label={`Switch ${noun}`}
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            setIsOpen(false);
          }
        }}
      >
        <BuildItemPicker
          items={items}
          currentId={currentId}
          variant="switcher"
          label={`Search ${sectionLabel}`}
          placeholder={`Search ${sectionLabel}…`}
          listLabel={buildSection?.label ?? ''}
          isLoading={list.isLoading}
          isError={list.isError}
          errorText={`Couldn't load ${sectionLabel}.`}
          onRetry={list.refetch}
          emptyText={`No ${sectionLabel} yet.`}
          grouped={grouped}
          searchable={items.length > SEARCH_THRESHOLD}
          hints={[
            {
              keys: getAltLabel('↵'),
              label: toItemPages ? 'Open editor' : 'Open overview',
              needsItem: true,
            },
          ]}
          onOpen={openItem}
        />
      </Popover.Content>
    </Popover.Root>
  );
};

interface ItemsOptions {
  // Whether to leave the list unloaded.
  skip?: boolean;
}

// The group of items that are in no folder.
const NO_FOLDER = 'No folder';

/**
 * Returns the code components, with their editors and item pages, grouped by
 * folder.
 *
 * Components from a headless frontend are left out: Build can't change them.
 */
export const useCodeComponentItems = ({
  skip,
}: ItemsOptions = {}): BuildItems => {
  const { data, isLoading, isError, refetch } = useGetCodeComponentsQuery(
    undefined,
    { skip },
  );
  const { data: folders } = useGetFoldersQuery(undefined, { skip });
  const items = useMemo(
    () =>
      Object.values(data ?? {})
        .filter((component) => component.type !== 'external')
        .map((component): BuildItem => {
          const id = component.machineName;
          const inLibrary = !!component.status;
          const folder = inLibrary
            ? getItemFolder('component', `js.${id}`, folders)
            : getItemFolder('js_component', id, folders);
          return {
            id,
            label: component.name,
            // Code components' icon, as in Build's sidebar and list, in the
            // Library or not: the Library is a fact on its page.
            icon: <CodeIcon />,
            path: `/code-editor/component/${id}`,
            itemPath: `/build/components/${id}`,
            group: folder?.name || NO_FOLDER,
          };
        }),
    [data, folders],
  );
  return { items, isLoading, isError, refetch };
};

/**
 * Returns the patterns, with their editors and item pages, grouped by
 * folder.
 */
export const usePatternItems = ({ skip }: ItemsOptions = {}): BuildItems => {
  const { data, isLoading, isError, refetch } = useGetPatternsQuery(undefined, {
    skip,
  });
  const { data: folders } = useGetFoldersQuery(undefined, { skip });
  const items = useMemo(
    () =>
      Object.values(data ?? {}).map((pattern): BuildItem => ({
        id: pattern.id,
        label: pattern.name,
        icon: <SectionIcon />,
        path: `/pattern/${pattern.id}`,
        itemPath: `/build/patterns/${pattern.id}`,
        group: getItemFolder('pattern', pattern.id, folders)?.name || NO_FOLDER,
      })),
    [data, folders],
  );
  return { items, isLoading, isError, refetch };
};

/**
 * Returns the content templates, e.g. "Article · Full content", with their
 * editors and item pages, grouped by bundle.
 */
export const useContentTemplateItems = ({
  skip,
}: ItemsOptions = {}): BuildItems => {
  const { data, isLoading, isError, refetch } = useGetContentTemplatesQuery(
    undefined,
    { skip },
  );
  const items = useMemo(
    () =>
      Object.entries(data ?? {}).flatMap(([entityTypeId, entityTypeData]) =>
        Object.entries(entityTypeData.bundles).flatMap(
          ([bundleId, bundleData]) =>
            Object.entries(bundleData.viewModes).map(
              ([viewModeId, tpl]): BuildItem => ({
                id: `${entityTypeId}.${bundleId}.${viewModeId}`,
                label: `${bundleData.label} · ${tpl.viewModeLabel}`,
                icon: <TemplateIcon />,
                path: `/template/${entityTypeId}/${bundleId}/${viewModeId}`,
                itemPath: `/build/content-templates/${entityTypeId}.${bundleId}.${viewModeId}`,
                group: bundleData.label,
                groupLabel: tpl.viewModeLabel,
              }),
            ),
        ),
      ),
    [data],
  );
  return { items, isLoading, isError, refetch };
};

/**
 * Returns the page templates, with their editors and item pages.
 */
export const usePageTemplateItems = ({
  skip,
}: ItemsOptions = {}): BuildItems => {
  const { data, isLoading, isError, refetch } = useGetPageVariantsQuery(
    undefined,
    { skip },
  );
  const items = useMemo(
    () =>
      Object.values(data ?? {}).map((variant): BuildItem => ({
        id: variant.id,
        label: variant.label || variant.id,
        icon: <LayoutIcon />,
        path: `/editor/page_variant/${variant.id}`,
        itemPath: `/build/page-templates/${variant.id}`,
      })),
    [data],
  );
  return { items, isLoading, isError, refetch };
};

// What the item open in a canvas editor is called until its name loads.
const EDITED_ITEM_NOUNS: Partial<Record<BuildSectionId, string>> = {
  patterns: 'Pattern',
  'content-templates': 'Content template',
  'page-templates': 'Page template',
};

/**
 * Returns the item open in one of Build's canvas editors: its name and its
 * section's icon, as the breadcrumb shows them, e.g. "About layout" with the
 * patterns' icon. Until its name loads, it is called by its kind, e.g.
 * "Pattern".
 *
 * Returns null outside the pattern, content template and page template
 * editors.
 */
export const useEditedBuildItem = (): {
  label: string;
  icon: ReactNode;
} | null => {
  // From the route's parameters, as Layers also renders outside Build's
  // routes, e.g. in tests.
  const isBuild = useWorkspaceMode().mode === 'build';
  const { patternId, entityType, bundle, viewMode, entityId } = useParams();
  const isPattern = isBuild && !!patternId;
  const isContentTemplate = isBuild && !!(entityType && bundle && viewMode);
  const isPageTemplate =
    isBuild && entityType === PAGE_VARIANT_ENTITY_TYPE && !!entityId;
  const patterns = usePatternItems({ skip: !isPattern });
  const contentTemplates = useContentTemplateItems({
    skip: !isContentTemplate,
  });
  const pageTemplates = usePageTemplateItems({ skip: !isPageTemplate });

  let list: BuildItems | null = null;
  let id = '';
  let section: BuildSectionId = 'patterns';
  if (isPattern) {
    list = patterns;
    id = patternId ?? '';
  } else if (isContentTemplate) {
    list = contentTemplates;
    id = `${entityType}.${bundle}.${viewMode}`;
    section = 'content-templates';
  } else if (isPageTemplate) {
    list = pageTemplates;
    id = entityId ?? '';
    section = 'page-templates';
  }
  if (!list) {
    return null;
  }
  const item = list.items.find((candidate) => candidate.id === id);
  return {
    label: item?.label || EDITED_ITEM_NOUNS[section] || '',
    icon: getBuildSection(section)?.icon,
  };
};

/**
 * The page extension open in Build, as the current crumb.
 *
 * A shortened name shows in full in a tooltip.
 */
export const ExtensionCrumb = () => {
  const { pathname } = useLocation();
  const extension = getPageExtension(pathname);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [isTipOpen, setIsTipOpen] = useState(false);
  return extension ? (
    <Tooltip
      content={extension.name}
      side="bottom"
      open={isTipOpen}
      onOpenChange={(open) => {
        const element = labelRef.current;
        setIsTipOpen(
          open && !!element && element.scrollWidth > element.clientWidth,
        );
      }}
    >
      <Text
        as="span"
        size="2"
        weight="medium"
        aria-current="page"
        className={clsx(styles.currentCrumb, styles.extensionCrumb)}
      >
        <span ref={labelRef} className={styles.crumbLabel}>
          {extension.name}
        </span>
      </Text>
    </Tooltip>
  ) : null;
};
