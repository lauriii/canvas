import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import GlobalCssIcon from '@assets/icons/global-css.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  CodeIcon,
  Component1Icon,
  LayoutIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import { DropdownMenu, Text } from '@radix-ui/themes';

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
import { getBuildSectionPath } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { count } from '@/features/build/usage';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import { getCurrentUserId } from '@/utils/drupal-globals';

import type { ReactNode } from 'react';
import type { BuildSectionColumn } from '@/features/build/BuildSectionPage';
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
  // The item page, or the section that is its own editor.
  itemPath?: (id: string) => string;
  editorPath?: (id: string) => string;
}

// What each entity type is in Build, and where its changes are made.
const CHANGE_KINDS: Record<string, ChangeKind> = {
  js_component: {
    label: 'Code component',
    icon: <CodeIcon />,
    itemPath: getCodeComponentItemPath,
    editorPath: getCodeComponentEditorPath,
  },
  asset_library: {
    label: 'Global CSS',
    icon: <GlobalCssIcon />,
    itemPath: () => getBuildSectionPath('global-css'),
  },
  pattern: {
    label: 'Pattern',
    icon: <SectionIcon />,
    itemPath: getPatternItemPath,
    editorPath: (id) => `/pattern/${id}`,
  },
  content_template: {
    label: 'Content template',
    icon: <TemplateIcon />,
    itemPath: getContentTemplateItemPath,
    // E.g. "node.article.full": the editor picks the content to preview.
    editorPath: (id) => `/template/${id.split('.').join('/')}`,
  },
  page_variant: {
    label: 'Page template',
    icon: <LayoutIcon />,
    itemPath: getPageTemplateItemPath,
    editorPath: getPageTemplateEditorPath,
  },
  // Page templates replaced theme regions: those have no page in Build.
  page_region: { label: 'Page region', icon: <LayoutIcon /> },
  // Components, such as blocks, are listed in Editors' library.
  component: { label: 'Component', icon: <Component1Icon /> },
  brand_kit: {
    label: 'Brand kit',
    icon: <BrandKitIcon />,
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
 * Returns the unpublished changes to Build's items, most recent first.
 */
export const useBuildChanges = (): {
  rows: ChangeRow[];
  isLoading: boolean;
} => {
  const { data: changes, isLoading } = useGetAllPendingChangesQuery();
  const rows = useMemo(
    () =>
      Object.entries(changes ?? {})
        .filter(
          ([, change]) => getReviewSection(change.entity_type) === 'shared',
        )
        .sort(([, a], [, b]) => b.updated - a.updated)
        .map(([pointer, change]): ChangeRow => {
          const kind = CHANGE_KINDS[change.entity_type];
          const entityId = String(change.entity_id);
          return {
            id: pointer,
            // Global CSS and the brand kit are one of a kind.
            name:
              kind?.itemPath && !kind.editorPath
                ? kind.label
                : getChangeLabel(change) || entityId,
            // Other kinds by their review group.
            kind: kind?.label ?? getGroupLabel(change.entity_type),
            icon: kind?.icon ?? <Component1Icon />,
            itemPath: kind?.itemPath?.(entityId) ?? null,
            editorPath: kind?.editorPath?.(entityId) ?? null,
            change,
          };
        }),
    [changes],
  );
  return { rows, isLoading };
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
    cell: (row) => <RowName icon={row.icon} name={row.name} />,
  },
  {
    id: 'kind',
    header: 'Kind',
    cell: (row) => <Text size="2">{row.kind}</Text>,
  },
  {
    id: 'by',
    header: 'Edited by',
    cell: (row) => <Text size="2">{editedBy(row.change)}</Text>,
  },
  {
    id: 'when',
    header: 'When',
    cell: (row) => (
      <Text size="2" color="gray">
        {getTimeAgo(row.change.updated)}
      </Text>
    ),
  },
];

/**
 * A change's "⋯" menu: its editor and its item page.
 */
const ChangeRowMenu = ({ row }: { row: ChangeRow }) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return (
    <>
      {row.editorPath && (
        <DropdownMenu.Item
          onSelect={() => navigate(withFrom(row.editorPath!, from))}
        >
          Open editor
        </DropdownMenu.Item>
      )}
      {row.itemPath && (
        <DropdownMenu.Item
          onSelect={() => navigate(withFrom(row.itemPath!, from))}
        >
          {row.editorPath ? 'Overview' : 'Open'}
        </DropdownMenu.Item>
      )}
    </>
  );
};

/**
 * Build's Unpublished changes section.
 */
export const UnpublishedChangesSection = () => {
  const { rows, isLoading } = useBuildChanges();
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
          are not published yet. Publish them with &quot;Review{' '}
          {count(changeCount, 'change', 'changes')}&quot; in the top bar.
        </>
      }
      searchLabel="Search changes"
      rows={shown}
      total={rows.length}
      isLoading={isLoading}
      columns={COLUMNS}
      getRowId={(row) => row.id}
      getRowLabel={(row) => `${row.name} · ${row.kind}`}
      getItemPath={(row) => row.itemPath}
      getEditorPath={(row) => row.editorPath}
      rowMenu={(row) =>
        row.itemPath || row.editorPath ? <ChangeRowMenu row={row} /> : null
      }
      empty="Nothing to publish. Changes to code components, Global CSS, layouts and the brand kit show here until they are published."
    />
  );
};
