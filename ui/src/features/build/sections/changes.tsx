import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import GlobalCssIcon from '@assets/icons/global-css.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ArrowRightIcon,
  CheckCircledIcon,
  CodeIcon,
  Component1Icon,
  InfoCircledIcon,
  LayoutIcon,
  Pencil1Icon,
  SectionIcon,
} from '@radix-ui/react-icons';
import { Text } from '@radix-ui/themes';

import {
  getChangeLabel,
  getGroupLabel,
  getReviewSection,
  getTimeAgo,
} from '@/components/review/utils';
import BuildSectionPage, {
  RowName,
  useBuildListParams,
} from '@/features/build/BuildSectionPage';
import {
  getCodeComponentEditorPath,
  getCodeComponentItemPath,
} from '@/features/build/sections/components';
import { getContentTemplateItemPath } from '@/features/build/sections/contentTemplates';
import {
  getPageTemplateEditorPath,
  getPageTemplateItemPath,
} from '@/features/build/sections/pageTemplates';
import { getPatternItemPath } from '@/features/build/sections/patterns';
import {
  getBuildSectionPath,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { count } from '@/features/build/usage';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import { getCurrentUserId } from '@/utils/drupal-globals';

import type { ReactNode } from 'react';
import type { BuildSectionColumn } from '@/features/build/BuildSectionPage';
import type { BuildItemAction } from '@/features/build/itemActions';
import type { BuildSectionId } from '@/features/build/shell/buildSections';
import type { PendingChange } from '@/services/pendingChangesApi';

/**
 * Build's Unpublished changes section: the changes to Build's items that are
 * not published yet, the same ones "Review N changes" lists under "Used
 * across the site".
 *
 * It only lists them and leads to them: they are published or discarded in
 * "Review N changes".
 *
 * @see build-workspace spec section 3, "Unpublished changes"
 */

interface ChangeKind {
  // E.g. "Code component".
  label: string;
  icon: ReactNode;
  // The section of its items. Its changes lead nowhere for users who may
  // not use it.
  section?: BuildSectionId;
  // The name of the one item of its kind, e.g. "Global CSS".
  name?: string;
  // The item page, or the section that is its own editor.
  itemPath?: (id: string) => string;
  editorPath?: (id: string) => string;
}

// What each entity type is in Build, and where its changes are made.
const CHANGE_KINDS: Record<string, ChangeKind> = {
  js_component: {
    label: 'Code component',
    icon: <CodeIcon />,
    section: 'components',
    itemPath: getCodeComponentItemPath,
    editorPath: getCodeComponentEditorPath,
  },
  asset_library: {
    label: 'Stylesheet',
    name: 'Global CSS',
    icon: <GlobalCssIcon />,
    section: 'global-css',
    itemPath: () => getBuildSectionPath('global-css'),
  },
  pattern: {
    label: 'Pattern',
    icon: <SectionIcon />,
    section: 'patterns',
    itemPath: getPatternItemPath,
    editorPath: (id) => `/pattern/${id}`,
  },
  content_template: {
    label: 'Content template',
    icon: <TemplateIcon />,
    section: 'content-templates',
    itemPath: getContentTemplateItemPath,
    // E.g. "node.article.full": the editor picks the content to preview.
    editorPath: (id) => `/template/${id.split('.').join('/')}`,
  },
  page_variant: {
    label: 'Page template',
    icon: <LayoutIcon />,
    section: 'page-templates',
    itemPath: getPageTemplateItemPath,
    editorPath: getPageTemplateEditorPath,
  },
  // Page templates replaced theme regions: those have no page in Build.
  page_region: { label: 'Page region', icon: <LayoutIcon /> },
  // Components, such as blocks, are listed in Editors' library.
  component: {
    label: 'Component',
    icon: <Component1Icon />,
    section: 'library',
    itemPath: () => getBuildSectionPath('library'),
  },
  brand_kit: {
    label: 'Colors and fonts',
    name: 'Brand kit',
    icon: <BrandKitIcon />,
    section: 'brand-kit',
    itemPath: () => getBuildSectionPath('brand-kit'),
  },
};

export interface ChangeRow {
  id: string;
  name: string;
  kind: string;
  icon: ReactNode;
  itemPath: string | null;
  editorPath: string | null;
  change: PendingChange;
}

/**
 * Whether a change is to one of Build's items, not to a page or content.
 *
 * These are the changes "Review N changes" lists under "Used across the
 * site", and the ones Build's navigation counts.
 */
export const isBuildChange = (change: PendingChange): boolean =>
  getReviewSection(change.entity_type ?? 'unknown') === 'shared';

/**
 * Returns the unpublished changes to Build's items, most recent first.
 */
export const useBuildChanges = (): {
  rows: ChangeRow[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
} => {
  const {
    data: changes,
    isLoading,
    isError,
    refetch,
  } = useGetAllPendingChangesQuery();
  const isPermitted = useBuildSectionAccess();
  const rows = useMemo(
    () =>
      Object.entries(changes ?? {})
        .filter(([, change]) => isBuildChange(change))
        .sort(([, a], [, b]) => b.updated - a.updated)
        .map(([pointer, change]): ChangeRow => {
          const kind = CHANGE_KINDS[change.entity_type];
          const entityId = String(change.entity_id);
          const mayOpen = !kind?.section || isPermitted(kind.section);
          return {
            id: pointer,
            name: kind?.name ?? (getChangeLabel(change) || entityId),
            // Other kinds by their review group.
            kind: kind?.label ?? getGroupLabel(change.entity_type),
            icon: kind?.icon ?? <Component1Icon />,
            itemPath: (mayOpen && kind?.itemPath?.(entityId)) || null,
            editorPath: (mayOpen && kind?.editorPath?.(entityId)) || null,
            change,
          };
        }),
    [changes, isPermitted],
  );
  return { rows, isLoading, isError, refetch };
};

/**
 * Who made a change: "You", or their name.
 */
const editedBy = (change: PendingChange): string =>
  String(change.owner.id) === String(getCurrentUserId())
    ? 'You'
    : change.owner.name;

const COLUMNS: BuildSectionColumn<ChangeRow>[] = [
  {
    id: 'item',
    header: 'Item',
    width: '40%',
    cell: (row) => <RowName icon={row.icon} name={row.name} />,
  },
  {
    id: 'kind',
    header: 'Kind',
    width: '20%',
    cell: (row) => <Text size="2">{row.kind}</Text>,
  },
  {
    id: 'by',
    header: 'Edited by',
    width: '20%',
    cell: (row) => <Text size="2">{editedBy(row.change)}</Text>,
  },
  {
    id: 'when',
    header: 'When',
    width: '20%',
    cell: (row) => (
      <Text size="2" color="gray">
        {getTimeAgo(row.change.updated)}
      </Text>
    ),
  },
];

/**
 * Returns a function that lists a change's "⋯" actions: its item page
 * (Overview) and its editor (Edit code, or Edit layout). A change whose
 * section is its own editor, such as Global CSS, has Open only.
 */
const useChangeRowActions = () => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return useCallback(
    (row: ChangeRow): BuildItemAction[] => {
      const go = (path: string) => () => navigate(withFrom(path, from));
      const actions: BuildItemAction[] = [];
      if (row.itemPath) {
        actions.push(
          row.editorPath
            ? {
                id: 'overview',
                label: 'Overview',
                icon: <InfoCircledIcon />,
                group: 'go',
                onSelect: go(row.itemPath),
              }
            : {
                id: 'open',
                label: 'Open',
                icon: <ArrowRightIcon />,
                group: 'go',
                onSelect: go(row.itemPath),
              },
        );
      }
      if (row.editorPath) {
        const isCode = row.change.entity_type === 'js_component';
        actions.push({
          id: 'edit',
          label: isCode ? 'Edit code' : 'Edit layout',
          icon: isCode ? <CodeIcon /> : <Pencil1Icon />,
          group: 'go',
          onSelect: go(row.editorPath),
        });
      }
      return actions;
    },
    [navigate, from],
  );
};

/**
 * Build's Unpublished changes section.
 */
export const UnpublishedChangesSection = () => {
  const { rows, isLoading, isError, refetch } = useBuildChanges();
  const rowActions = useChangeRowActions();
  // The review button counts every change, pages included.
  const { data: changes } = useGetAllPendingChangesQuery();
  const changeCount = Object.keys(changes ?? {}).length;
  const { searchParams } = useBuildListParams();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const shown = query
    ? rows.filter((row) =>
        `${row.name} ${row.kind}`.toLowerCase().includes(query),
      )
    : rows;

  return (
    <BuildSectionPage
      section="changes"
      description={
        <>
          Changes to code components, Global CSS, layouts and the brand kit that
          are not published yet.
          {changeCount > 0 && (
            <>
              {' '}
              Publish them with &quot;Review{' '}
              {count(changeCount, 'change', 'changes')}&quot; in the top bar.
            </>
          )}
        </>
      }
      searchLabel="Search changes"
      rows={shown}
      total={rows.length}
      isLoading={isLoading}
      isError={isError}
      onRetry={refetch}
      columns={COLUMNS}
      getRowId={(row) => row.id}
      getRowLabel={(row) => `${row.name} · ${row.kind}`}
      getItemPath={(row) => row.itemPath}
      getEditorPath={(row) => row.editorPath}
      rowActions={rowActions}
      itemNoun="changes"
      empty="Changes made in Build show here until they're published."
      emptyTitle="Everything is published"
      emptyIcon={<CheckCircledIcon />}
    />
  );
};
