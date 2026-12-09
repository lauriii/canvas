import { useCallback, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ComponentInstanceIcon,
  CursorTextIcon,
  InfoCircledIcon,
  Pencil1Icon,
  SectionIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import { Badge, Box, Button, Flex, Select, Text } from '@radix-ui/themes';

import { ShownInEditSwitch } from '@/components/list/EditModeVisibility';
import { useListedPatterns } from '@/components/list/PatternList';
import BuildItemPage, {
  Fact,
  ItemCard,
  StatusFact,
} from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  RowName,
  ToolbarToggle,
  useBuildListParams,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import { getItemFolder } from '@/features/build/editModeKit';
import {
  FolderSelect,
  useMoveToFolderAction,
} from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import { getCodeComponentItemPath } from '@/features/build/sections/components';
import {
  ItemCrumb,
  usePatternItems,
} from '@/features/build/shell/BuildItemCrumbs';
import {
  getBuildSectionPath,
  useBuildSectionAccess,
} from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { count } from '@/features/build/usage';
import usePatternActions from '@/features/pattern/usePatternActions';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';

import type { ReactNode } from 'react';
import type { FolderData } from '@/components/list/FolderList';
import type {
  BuildItemAction,
  ItemFolder,
  MovableItem,
} from '@/features/build/itemActions';
import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { PendingChange } from '@/services/pendingChangesApi';
import type { Pattern } from '@/types/Pattern';

import styles from '../BuildSection.module.css';

/**
 * Build's Patterns section: the list, the item page, the breadcrumb's item
 * switcher, and the actions their "⋯" menus share.
 *
 * A pattern is copied into a page when an editor adds it, so a change to it
 * reaches the places it is added next, never the pages that already use it.
 * There is no usage to show: pages keep no link to the pattern.
 *
 * @see build-workspace spec section 3, "Patterns"
 */

export const PATTERNS_PATH = getBuildSectionPath('patterns');

/**
 * Returns a pattern's item page.
 */
export const getPatternItemPath = (id: string) => `${PATTERNS_PATH}/${id}`;

/**
 * Returns how many components a layout holds, those in slots included.
 */
export const countComponents = (nodes: ComponentNode[]): number =>
  nodes.reduce(
    (sum, node) =>
      sum +
      1 +
      node.slots.reduce(
        (slotSum, slot) => slotSum + countComponents(slot.components),
        0,
      ),
    0,
  );

export interface PatternRow {
  id: string;
  name: string;
  pattern: Pattern;
  folder: ItemFolder | null;
  components: number;
  change: PendingChange | null;
}

const getPatternFolder = (id: string, folders: FolderData | undefined) => {
  const folder = getItemFolder('pattern', id, folders);
  return folder ? { id: folder.id, name: folder.name ?? '' } : null;
};

/**
 * Returns the patterns as Build lists them, sorted by name.
 *
 * While a headless frontend is set, only the patterns it can render are
 * listed, as in the Library.
 */
export const usePatternRows = () => {
  const headlessSettings = useCanvasHeadlessSettings();
  const { patterns, folders, error, isLoading } = useListedPatterns({
    frontendComponentsOnly: (headlessSettings?.frontends.length ?? 0) > 0,
    includeHidden: true,
  });
  const { refetch } = useGetPatternsQuery();
  const changes = usePendingChanges('pattern');
  const rows = useMemo(
    () =>
      Object.values(patterns ?? {})
        .map((pattern): PatternRow => ({
          id: pattern.id,
          name: pattern.name,
          pattern,
          folder: getPatternFolder(pattern.id, folders),
          components: countComponents(pattern.layoutModel?.layout ?? []),
          change: changes[pattern.id] ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [patterns, folders, changes],
  );
  return {
    rows,
    isLoading: isLoading && !patterns,
    isError: !!error,
    refetch,
  };
};

const asMovable = (row: PatternRow): MovableItem => ({
  type: 'pattern',
  itemId: row.id,
  name: row.name,
  folder: row.folder,
});

/**
 * Returns a function that lists a pattern's actions: Overview · Edit layout,
 * then Rename… · Move to folder, then Delete….
 *
 * The row's "⋯", the item page's "⋯" and the editor's breadcrumb "⋯" offer
 * them, without the place the user is in. A pattern can always be deleted:
 * pages keep their own copy.
 */
const usePatternRowActions = () => {
  const actions = usePatternActions();
  const moveToFolder = useMoveToFolderAction();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return useCallback(
    (
      row: PatternRow,
      { overview = true, edit = true } = {},
    ): BuildItemAction[] => [
      ...(overview
        ? [
            {
              id: 'overview',
              label: 'Overview',
              icon: <InfoCircledIcon />,
              group: 'go' as const,
              onSelect: () =>
                navigate(withFrom(getPatternItemPath(row.id), from)),
            },
          ]
        : []),
      ...(edit
        ? [
            {
              id: 'edit',
              label: 'Edit layout',
              icon: <Pencil1Icon />,
              group: 'go' as const,
              onSelect: () => actions.edit(row.pattern),
            },
          ]
        : []),
      {
        id: 'rename',
        label: 'Rename…',
        icon: <CursorTextIcon />,
        group: 'manage',
        onSelect: () => actions.rename(row.pattern),
      },
      ...moveToFolder(asMovable(row)),
      {
        id: 'delete',
        label: 'Delete…',
        icon: <TrashIcon />,
        group: 'danger',
        onSelect: () => actions.remove(row.pattern),
      },
    ],
    [actions, moveToFolder, navigate, from],
  );
};

const PatternShownInEdit = ({
  row,
  detailed = false,
}: {
  row: PatternRow;
  detailed?: boolean;
}) => (
  <ShownInEditSwitch
    kind="pattern"
    item={row.pattern}
    name={row.name}
    detailed={detailed}
  />
);

const getRowId = (row: PatternRow) => row.id;
const getRowLabel = (row: PatternRow) => row.name;
const getItemPath = (row: PatternRow) => getPatternItemPath(row.id);
const getEditorPath = (row: PatternRow) => `/pattern/${row.id}`;

/**
 * The Patterns list, /build/patterns.
 *
 * Its toolbar filters by name, folder and unpublished changes. "Shown in
 * Edit" switches whether editors are offered the pattern, with the same
 * mutation as the Library, so the two always agree. There is no "Used on":
 * pages keep their own copy of a pattern.
 */
export const PatternsSection = () => {
  const { rows, isLoading, isError } = usePatternRows();
  const rowActions = usePatternRowActions();
  const { searchParams, setParam } = useBuildListParams();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const folderId = searchParams.get('folder');
  const unpublishedOnly = searchParams.get('unpublished') === '1';

  const folders = useMemo(
    () =>
      [
        ...new Map(
          rows.flatMap((row) =>
            row.folder ? [[row.folder.id, row.folder]] : [],
          ),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name)),
    [rows],
  );
  const shown = rows.filter(
    (row) =>
      (!query ||
        row.name.toLowerCase().includes(query) ||
        row.id.toLowerCase().includes(query)) &&
      (!folderId || row.folder?.id === folderId) &&
      (!unpublishedOnly || !!row.change),
  );

  if (isError) {
    return (
      <Text as="p" size="2" color="red" m="5">
        Could not load the patterns. Reload the page to try again.
      </Text>
    );
  }

  return (
    <BuildSectionPage<PatternRow>
      section="patterns"
      description="Groups of components editors add as a starting point. Pages get a copy, so changes here don't update pages already using one."
      searchLabel="Search patterns"
      filters={
        <>
          <Select.Root
            size="2"
            value={folderId ?? 'all'}
            onValueChange={(value) =>
              setParam('folder', value === 'all' ? null : value)
            }
          >
            <Select.Trigger aria-label="Folder" />
            <Select.Content>
              <Select.Item value="all">Folder: All</Select.Item>
              {folders.map((folder) => (
                <Select.Item key={folder.id} value={folder.id}>
                  Folder: {folder.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
          <ToolbarToggle
            label="Unpublished only"
            isOn={unpublishedOnly}
            onChange={(isOn) => setParam('unpublished', isOn ? '1' : null)}
          />
          <Text size="1" color="gray">
            To make one, select components on a page and choose Save as pattern.
          </Text>
        </>
      }
      rows={shown}
      total={rows.length}
      isLoading={isLoading}
      getRowId={getRowId}
      getRowLabel={getRowLabel}
      getItemPath={getItemPath}
      getEditorPath={getEditorPath}
      rowActions={rowActions}
      empty="Patterns are groups of components editors add as a starting point. To make one, select components on a page and choose Save as pattern."
      columns={[
        {
          id: 'name',
          header: 'Name',
          width: '32%',
          cell: (row) => (
            <RowName
              icon={<SectionIcon />}
              name={row.name}
              machineName={row.id}
            />
          ),
        },
        {
          id: 'folder',
          header: 'Folder',
          width: '16%',
          cell: (row) => (
            <Text
              size="2"
              color={row.folder ? undefined : 'gray'}
              truncate
              title={row.folder?.name}
              className={styles.truncateCell}
            >
              {row.folder?.name || '—'}
            </Text>
          ),
        },
        {
          id: 'contains',
          header: 'Contains',
          width: '14%',
          cell: (row) => (
            <Text size="2">
              {count(row.components, 'component', 'components')}
            </Text>
          ),
        },
        {
          id: 'edit',
          header: 'Shown in Edit',
          width: '18%',
          cell: (row) => <PatternShownInEdit row={row} />,
        },
        {
          id: 'changes',
          header: 'Changes',
          width: '20%',
          cell: (row) => <ChangeCell change={row.change} />,
        },
      ]}
    />
  );
};

/**
 * A pattern's components, as an outline: each component, then its slots and
 * what they hold. Code components link to their item pages, for users who
 * may use Code components.
 */
const ComponentOutline = ({ nodes }: { nodes: ComponentNode[] }) => {
  const { data: components } = useGetComponentsQuery();
  const { from } = useWorkspaceReturn();
  const canOpenCodeComponents = useBuildSectionAccess()('components');
  const renderNodes = (list: ComponentNode[]): ReactNode => (
    <ul className={styles.outline}>
      {list.map((node) => {
        const componentId = node.type.split('@')[0];
        const name = components?.[componentId]?.name ?? componentId;
        const machineName =
          canOpenCodeComponents && componentId.startsWith('js.')
            ? componentId.slice(3)
            : null;
        return (
          <li key={node.uuid}>
            <Flex align="center" gap="2" className={styles.outlineRow}>
              <ComponentInstanceIcon />
              {machineName ? (
                <Link
                  to={withFrom(getCodeComponentItemPath(machineName), from)}
                  className={styles.outlineLink}
                >
                  {name}
                </Link>
              ) : (
                <Text size="2">{name}</Text>
              )}
            </Flex>
            {node.slots
              .filter((slot) => slot.components.length > 0)
              .map((slot) => (
                <Box key={slot.id} className={styles.outlineSlot}>
                  <Text size="1" color="gray">
                    {slot.name}
                  </Text>
                  {renderNodes(slot.components)}
                </Box>
              ))}
          </li>
        );
      })}
    </ul>
  );
  return <>{renderNodes(nodes)}</>;
};

/**
 * A pattern's item page, /build/patterns/:itemId.
 *
 * Its components as an outline, and the facts: status, folder, whether
 * editors are offered it, and its machine name.
 */
export const PatternItemPage = () => {
  const { itemId = '' } = useParams();
  const { rows, isLoading, isError, refetch } = usePatternRows();
  const actions = usePatternActions();
  const rowActions = usePatternRowActions();
  const row = rows.find((candidate) => candidate.id === itemId);

  if (!row) {
    return (
      <BuildItemPage
        section="patterns"
        icon={<SectionIcon />}
        name={itemId}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        isMissing={!isLoading}
        facts={null}
      >
        {null}
      </BuildItemPage>
    );
  }

  return (
    <BuildItemPage
      section="patterns"
      icon={<SectionIcon />}
      name={row.name}
      machineName={row.id}
      badges={row.change && <Badge color="amber">Draft</Badge>}
      action={
        <Button onClick={() => actions.edit(row.pattern)}>
          <Pencil1Icon />
          Edit layout
        </Button>
      }
      actions={rowActions(row, { overview: false, edit: false })}
      facts={
        <>
          <StatusFact change={row.change} />
          <Fact label="Shown in Edit">
            <PatternShownInEdit row={row} detailed />
          </Fact>
          <Fact label="Folder">
            <FolderSelect item={asMovable(row)} />
          </Fact>
          <Fact label="Machine name">
            <Text className={styles.mono}>{row.id}</Text>
          </Fact>
        </>
      }
    >
      <ItemCard
        title="Contains"
        aside={count(row.components, 'component', 'components')}
        testId="canvas-build-item-contains"
      >
        {row.components > 0 ? (
          <ComponentOutline nodes={row.pattern.layoutModel.layout} />
        ) : (
          <Text as="p" size="2" color="gray">
            Nothing yet. Edit the layout to add components.
          </Text>
        )}
      </ItemCard>
      <Text as="p" size="2" color="gray">
        Pages that used this pattern keep their own copy.
      </Text>
    </BuildItemPage>
  );
};

/**
 * The pattern in Build's breadcrumb, on its item page and in the pattern
 * editor.
 *
 * Its switcher lists the patterns by folder: to their editors from the
 * editor, to their item pages from an item page.
 */
export const PatternCrumb = () => {
  const { patternId, itemId } = useParams();
  const list = usePatternItems();
  return (
    <ItemCrumb
      section="patterns"
      currentId={patternId ?? itemId ?? ''}
      fallbackLabel="Pattern"
      list={list}
      toItemPages={!patternId}
      grouped
    />
  );
};

/**
 * The pattern's "⋯" in the pattern editor's top bar: Overview and its
 * actions.
 */
export const PatternEditorActions = () => {
  const { patternId = '' } = useParams();
  const { rows } = usePatternRows();
  const rowActions = usePatternRowActions();
  const row = rows.find((candidate) => candidate.id === patternId);
  return (
    <ItemActionsMenu
      trigger="crumb"
      label={row?.name ?? 'Pattern'}
      disabled={!row}
      testId="canvas-build-item-actions"
      actions={row ? rowActions(row, { edit: false }) : []}
    />
  );
};
