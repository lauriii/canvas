import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  CodeIcon,
  ComponentInstanceIcon,
  FileTextIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  DropdownMenu,
  Flex,
  Select,
  Spinner,
  Switch,
  Table,
  Text,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import BuildItemPage, { Fact, ItemCard } from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  describeChange,
  OnPageChip,
  RowName,
  ToolbarToggle,
  useBuildListParams,
  useOnPageFilter,
  usePendingChanges,
  useSeenRows,
} from '@/features/build/BuildSectionPage';
import {
  canChooseEditModeKit,
  describeItemInEditMode,
  getItemFolder,
  NEVER_IN_EDIT_MODE,
  resolveInEditMode,
  useSetHiddenInEditMode,
} from '@/features/build/editModeKit';
import {
  CrumbMenuItem,
  ItemCrumb,
  useCodeComponentItems,
} from '@/features/build/shell/BuildItemCrumbs';
import { BUILD_PATH } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
  isUsedOnEntity,
  summarizeComponentUsage,
} from '@/features/build/usage';
import { useComponentUsages } from '@/features/build/useComponentUsages';
import WhereUsedSheet, { WhereUsedList } from '@/features/build/WhereUsedSheet';
import AddCodeComponentButton from '@/features/code-editor/AddCodeComponentButton';
import derivedPropTypes from '@/features/code-editor/component-data/derivedPropTypes';
import {
  openAddToComponentsDialog,
  openDeleteDialog,
  openRemoveFromComponentsDialog,
  openRenameDialog,
} from '@/features/ui/codeComponentDialogSlice';
import { useDropOnFolderHandler } from '@/hooks/useDropOnFolderHandler';
import {
  useGetCodeComponentsQuery,
  useGetComponentsQuery,
  useGetComponentUsageDetailsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';
import type { FolderData } from '@/components/list/FolderList';
import type { ComponentUsageResult } from '@/features/build/useComponentUsages';
import type { PendingChange } from '@/services/pendingChangesApi';
import type {
  CodeComponentPropSerialized,
  CodeComponentSerialized,
} from '@/types/CodeComponent';
import type { EditModeVisibility } from '@/types/Component';

import styles from '../BuildSection.module.css';

/**
 * Build's Code components section: the list, the item page, the breadcrumb's
 * item menu, and the actions they share.
 *
 * A code component is "In Library" once it is exposed: it then has a
 * component entity ("js.<machine name>") that editors can add, sits in a
 * component folder and has usage. Until then it is "Code only", in a code
 * component folder. Removing it from the Library disables the component
 * entity but keeps it, with its usage: a code only component can still be on
 * pages.
 *
 * @see build-workspace spec section 3, "Code components"
 */

export const COMPONENTS_PATH = `${BUILD_PATH}/components`;

/**
 * Returns a code component's item page.
 */
export const getCodeComponentItemPath = (machineName: string) =>
  `${COMPONENTS_PATH}/${machineName}`;

/**
 * Returns a code component's editor.
 */
export const getCodeComponentEditorPath = (machineName: string) =>
  `/code-editor/component/${machineName}`;

const DELETE_DISABLED = 'Used on pages. Remove it from them first.';

export interface CodeComponentRow {
  id: string;
  name: string;
  component: CodeComponentSerialized;
  inLibrary: boolean;
  // Whether something may use it, so its usage is worth asking for.
  hasUsage: boolean;
  folder: { id: string; name: string } | null;
  // Whether editors can add it: null while it is code only.
  inEdit: EditModeVisibility | null;
  change: PendingChange | null;
}

/**
 * Returns the folder that holds a code component, if any.
 */
const getComponentFolder = (
  machineName: string,
  inLibrary: boolean,
  folders: FolderData | undefined,
) => {
  const folder = inLibrary
    ? getItemFolder('component', `js.${machineName}`, folders)
    : getItemFolder('js_component', machineName, folders);
  return folder ? { id: folder.id, name: folder.name ?? '' } : null;
};

/**
 * Whether a code component may be used somewhere.
 *
 * Components in the Library may be. A code only component may be too, if it
 * was in the Library before: its disabled component entity keeps its usage.
 * The server then won't let it be deleted (no links['delete-form']), while a
 * component that was never in the Library, or nothing uses, may be deleted.
 */
const mayBeUsed = (component: CodeComponentSerialized): boolean =>
  !!component.status || !component.links?.['delete-form'];

/**
 * Returns the code components as Build lists them, sorted by name.
 */
export const useCodeComponentRows = () => {
  const {
    data: codeComponents,
    isLoading,
    isError,
  } = useGetCodeComponentsQuery();
  const { data: components } = useGetComponentsQuery();
  const { data: folders } = useGetFoldersQuery();
  const changes = usePendingChanges('js_component');

  const rows = useMemo(
    () =>
      Object.values(codeComponents ?? {})
        // Components from a headless frontend can't be changed here.
        .filter((component) => component.type !== 'external')
        .map((component): CodeComponentRow => {
          const id = component.machineName;
          const inLibrary = !!component.status;
          const entity = components?.[`js.${id}`];
          return {
            id,
            name: component.name,
            component,
            inLibrary,
            hasUsage: mayBeUsed(component),
            folder: getComponentFolder(id, inLibrary, folders),
            inEdit:
              inLibrary && entity
                ? resolveInEditMode(
                    'component',
                    {
                      id: `js.${id}`,
                      hiddenInEditMode: entity.hiddenInEditMode,
                      editModeVisibility: entity.editModeVisibility,
                    },
                    folders,
                  )
                : null,
            change: changes[id] ?? null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    [codeComponents, components, folders, changes],
  );
  return { rows, isLoading, isError };
};

interface CodeComponentAction {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  // Why it is disabled.
  hint?: string;
  color?: 'red';
}

/**
 * Returns a function that lists a code component's actions.
 *
 * The row menu, the item page's "⋯" and the breadcrumb's item menu offer the
 * same actions: Edit code · Overview · Rename… · (Move to folder…) · Add to
 * or Remove from Library… · Delete…. Delete is enabled only when the server
 * says the component may be deleted (links['delete-form']): it isn't used
 * anywhere. Menus show why it is disabled under it.
 *
 * @see splitActions()
 */
const useCodeComponentActions = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();

  return useCallback(
    (
      row: CodeComponentRow,
      { edit = true, overview = true } = {},
    ): CodeComponentAction[] => {
      const { component } = row;
      const canDelete = !!component.links?.['delete-form'];
      return [
        ...(edit
          ? [
              {
                id: 'edit',
                label: 'Edit code',
                onSelect: () =>
                  navigate(withFrom(getCodeComponentEditorPath(row.id), from)),
              },
            ]
          : []),
        ...(overview
          ? [
              {
                id: 'overview',
                label: 'Overview',
                onSelect: () =>
                  navigate(withFrom(getCodeComponentItemPath(row.id), from)),
              },
            ]
          : []),
        {
          id: 'rename',
          label: 'Rename…',
          onSelect: () => dispatch(openRenameDialog(component)),
        },
        row.inLibrary
          ? {
              id: 'library',
              label: 'Remove from Library…',
              onSelect: () =>
                dispatch(openRemoveFromComponentsDialog(component)),
            }
          : {
              id: 'library',
              label: 'Add to Library…',
              onSelect: () => dispatch(openAddToComponentsDialog(component)),
            },
        {
          id: 'delete',
          label: 'Delete…',
          color: 'red',
          disabled: !canDelete,
          hint: canDelete ? undefined : DELETE_DISABLED,
          onSelect: () => dispatch(openDeleteDialog(component)),
        },
      ];
    },
    [dispatch, navigate, from],
  );
};

/**
 * Splits a code component's actions around "Move to folder…", which each menu
 * renders its own way, and Delete…, which comes after a separator.
 */
const splitActions = (actions: CodeComponentAction[]) => {
  const library = actions.findIndex((action) => action.id === 'library');
  const others = actions.filter((action) => action.id !== 'delete');
  return {
    beforeFolder: others.slice(0, library),
    afterFolder: others.slice(library),
    remove: actions.find((action) => action.id === 'delete'),
  };
};

/**
 * Why Delete… is disabled, under it in a menu.
 */
const DeleteHint = ({ action }: { action?: CodeComponentAction }) =>
  action?.disabled && action.hint ? (
    <Text as="p" size="1" color="gray" mx="3" mb="1">
      {action.hint}
    </Text>
  ) : null;

/**
 * Returns the folders a code component can be moved to, and a function that
 * moves it.
 */
const useMoveCodeComponent = () => {
  const { data: folders } = useGetFoldersQuery();
  const { moveToFolder } = useDropOnFolderHandler();
  const foldersFor = useCallback(
    (row: CodeComponentRow) =>
      Object.entries(folders?.folders ?? {})
        .filter(
          ([, folder]) =>
            folder.type === (row.inLibrary ? 'component' : 'js_component'),
        )
        .map(([id, folder]) => ({ id, name: String(folder.name ?? '') }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [folders],
  );
  const move = useCallback(
    async (row: CodeComponentRow, folderId: string) => {
      try {
        await moveToFolder(
          row.inLibrary ? `js.${row.id}` : row.id,
          row.folder?.id ?? null,
          folderId,
        );
      } catch {
        toast.error(`Could not move ${row.name}. Try again.`);
      }
    },
    [moveToFolder],
  );
  return { foldersFor, move };
};

/**
 * A code component's row menu.
 */
const CodeComponentRowMenu = ({
  row,
  isItemPage = false,
}: {
  row: CodeComponentRow;
  // On the item page, "Edit code" is its primary action and "Overview" is
  // the page itself.
  isItemPage?: boolean;
}) => {
  const actions = useCodeComponentActions()(row, {
    edit: !isItemPage,
    overview: !isItemPage,
  });
  const { foldersFor, move } = useMoveCodeComponent();
  const folders = foldersFor(row);
  const { beforeFolder, afterFolder, remove } = splitActions(actions);
  const renderItem = (action: CodeComponentAction) => (
    <DropdownMenu.Item
      key={action.id}
      color={action.color}
      disabled={action.disabled}
      onSelect={action.onSelect}
      title={action.hint}
    >
      {action.label}
    </DropdownMenu.Item>
  );
  return (
    <>
      {beforeFolder.map(renderItem)}
      {hasPermission('folders') && folders.length > 0 && (
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>Move to folder…</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent>
            {folders.map((folder) => (
              <DropdownMenu.Item
                key={folder.id}
                disabled={folder.id === row.folder?.id}
                onSelect={() => void move(row, folder.id)}
              >
                {folder.name}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
      )}
      {afterFolder.map(renderItem)}
      <DropdownMenu.Separator />
      {remove && renderItem(remove)}
      <DeleteHint action={remove} />
    </>
  );
};

/**
 * "Shown" or "Hidden" in Edit, with where that comes from.
 */
const InEditCell = ({ inEdit }: { inEdit: EditModeVisibility | null }) => {
  if (!inEdit) {
    return <Text color="gray">—</Text>;
  }
  if (inEdit.default === 'never') {
    return (
      <Text size="2" color="gray">
        {NEVER_IN_EDIT_MODE}
      </Text>
    );
  }
  return (
    <Text size="2">
      {inEdit.hidden ? 'Hidden' : 'Shown'}
      {inEdit.from !== 'item' && (
        <span className={styles.provenance}>({inEdit.from})</span>
      )}
    </Text>
  );
};

const UsageCell = ({
  row,
  result,
}: {
  row: CodeComponentRow;
  result: ComponentUsageResult | undefined;
}) => {
  if (!row.hasUsage) {
    return <Text color="gray">—</Text>;
  }
  if (!result || result.status === 'loading') {
    return (
      <Text size="2" color="gray">
        …
      </Text>
    );
  }
  if (result.status === 'error') {
    return (
      <Text size="2" color="gray">
        Could not check
      </Text>
    );
  }
  return (
    <Text size="2" color={result.usage ? undefined : 'gray'}>
      {summarizeComponentUsage(result.usage)}
    </Text>
  );
};

const getRowId = (row: CodeComponentRow) => row.id;
const getRowLabel = (row: CodeComponentRow) => row.name;
const getItemPath = (row: CodeComponentRow) => getCodeComponentItemPath(row.id);
const getEditorPath = (row: CodeComponentRow) =>
  getCodeComponentEditorPath(row.id);

type ShowFilter = 'library' | 'code';

/**
 * The Code components list, /build/components.
 *
 * Its toolbar filters by name, folder, Library and unpublished changes, and,
 * when Build was entered from a page, by the components that page uses. "Used
 * on" is fetched for the rows in view, a few at a time, as there is one
 * request per component. Narrowing to a page needs the usage of every
 * component that may be used.
 */
export const CodeComponentsSection = () => {
  const { rows, isLoading, isError } = useCodeComponentRows();
  const { searchParams, setParam } = useBuildListParams();
  const onPage = useOnPageFilter();
  const [seen, markSeen] = useSeenRows();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const folderId = searchParams.get('folder');
  const show = searchParams.get('show') as ShowFilter | null;
  const unpublishedOnly = searchParams.get('unpublished') === '1';

  // Narrowing to a page needs the usage of every component that may be used.
  const usageIds = useMemo(
    () =>
      rows
        .filter((row) => row.hasUsage && (onPage || seen.has(row.id)))
        .map((row) => `js.${row.id}`),
    [rows, onPage, seen],
  );
  const usages = useComponentUsages(usageIds);
  const usageOf = (row: CodeComponentRow) => usages[`js.${row.id}`];
  const isOnPage = (row: CodeComponentRow) => {
    const result = usageOf(row);
    return (
      !!onPage &&
      result?.status === 'done' &&
      isUsedOnEntity(result.usage, onPage.entityType, onPage.entityId)
    );
  };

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

  // Every filter but the page's.
  const filtered = rows.filter(
    (row) =>
      (!query ||
        row.name.toLowerCase().includes(query) ||
        row.id.toLowerCase().includes(query)) &&
      (!folderId || row.folder?.id === folderId) &&
      (!show || (show === 'library') === row.inLibrary) &&
      (!unpublishedOnly || !!row.change),
  );
  const onPageCount = rows.filter(isOnPage).length;
  const isCounting =
    !!onPage &&
    rows.some(
      (row) =>
        row.hasUsage && (!usageOf(row) || usageOf(row)?.status === 'loading'),
    );
  const shown = onPage?.isSelected ? filtered.filter(isOnPage) : filtered;
  const notShown = filtered.length - shown.length;

  if (isError) {
    return (
      <Text as="p" size="2" color="red" m="5">
        Could not load the code components. Reload the page to try again.
      </Text>
    );
  }

  return (
    <BuildSectionPage<CodeComponentRow>
      section="components"
      description="React components written in Canvas. Add one to the Library so editors can use it on pages."
      action={<AddCodeComponentButton variant="button" />}
      searchLabel="Search components"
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
          <Select.Root
            size="2"
            value={show ?? 'all'}
            onValueChange={(value) =>
              setParam('show', value === 'all' ? null : value)
            }
          >
            <Select.Trigger aria-label="Show" />
            <Select.Content>
              <Select.Item value="all">Show: All</Select.Item>
              <Select.Item value="library">Show: In Library</Select.Item>
              <Select.Item value="code">Show: Code only</Select.Item>
            </Select.Content>
          </Select.Root>
          <ToolbarToggle
            label="Unpublished only"
            isOn={unpublishedOnly}
            onChange={(isOn) => setParam('unpublished', isOn ? '1' : null)}
          />
          {onPage && (
            <OnPageChip
              filter={onPage}
              count={onPageCount}
              isCounting={isCounting}
            />
          )}
        </>
      }
      rows={shown}
      total={rows.length}
      isLoading={isLoading}
      getRowId={getRowId}
      getRowLabel={getRowLabel}
      getItemPath={getItemPath}
      getEditorPath={getEditorPath}
      editorIcon={<CodeIcon />}
      isSettling={!!onPage?.isSelected && isCounting}
      onRowSeen={markSeen}
      rowMenu={(row) => <CodeComponentRowMenu row={row} />}
      empty="Code components are React components written in Canvas. Make one, then add it to the Library so editors can use it."
      footer={
        onPage?.isSelected && (notShown > 0 || isCounting) ? (
          <Flex gap="1" align="center">
            <Text size="2" color="gray">
              {isCounting
                ? `Checking which components ${onPage.label} uses…`
                : `Not on ${onPage.label} · ${notShown} more ·`}
            </Text>
            {!isCounting && (
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => onPage.setSelected(false)}
              >
                Show all
              </button>
            )}
          </Flex>
        ) : undefined
      }
      columns={[
        {
          id: 'name',
          header: 'Name',
          width: '22%',
          cell: (row) => (
            <RowName
              icon={row.inLibrary ? <ComponentInstanceIcon /> : <CodeIcon />}
              name={row.name}
              machineName={row.id}
            />
          ),
        },
        {
          id: 'folder',
          header: 'Folder',
          cell: (row) => (
            <Text size="2" color={row.folder ? undefined : 'gray'}>
              {row.folder?.name || '—'}
            </Text>
          ),
        },
        {
          id: 'library',
          header: 'Library',
          cell: (row) =>
            row.inLibrary ? (
              <Badge size="1">In Library</Badge>
            ) : (
              <Badge size="1" color="gray">
                Code only
              </Badge>
            ),
        },
        {
          id: 'usage',
          header: 'Used on',
          cell: (row) => <UsageCell row={row} result={usageOf(row)} />,
        },
        {
          id: 'edit',
          header: 'Shown in Edit',
          cell: (row) => <InEditCell inEdit={row.inEdit} />,
        },
        {
          id: 'changes',
          header: 'Changes',
          cell: (row) => <ChangeCell change={row.change} />,
        },
      ]}
    />
  );
};

/**
 * Returns a prop's type as the code editor names it, e.g. "Formatted text"
 * or "List: body, eyebrow".
 */
const describePropType = (prop: CodeComponentPropSerialized): string =>
  prop.enum?.length
    ? `List: ${prop.enum.join(', ')}`
    : (derivedPropTypes.find((propType) => propType.derive(prop))
        ?.displayName ?? prop.type);

/**
 * Returns a prop's example value, if it can be shown as text.
 */
const describePropDefault = (prop: CodeComponentPropSerialized) => {
  const [example] = prop.examples ?? [];
  if (!['string', 'number', 'boolean'].includes(typeof example)) {
    return null;
  }
  const text = String(example);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};

/**
 * Describes the data a code component fetches, e.g. "2 URLs".
 */
const describeDataFetch = (component: CodeComponentSerialized): string => {
  const {
    urls = [],
    drupalSettings = [],
    entityFields = {},
  } = component.dataDependencies ?? {};
  const parts = [
    urls.length ? `${urls.length} ${urls.length === 1 ? 'URL' : 'URLs'}` : '',
    drupalSettings.length
      ? `${drupalSettings.length} Drupal ${drupalSettings.length === 1 ? 'setting' : 'settings'}`
      : '',
    Object.keys(entityFields).length
      ? `Fields of ${Object.keys(entityFields).length} ${Object.keys(entityFields).length === 1 ? 'entity type' : 'entity types'}`
      : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'None';
};

/**
 * Whether editors see the component in Add, with a switch to change it.
 */
const ShownInEditFact = ({ row }: { row: CodeComponentRow }) => {
  const { data: folders } = useGetFoldersQuery();
  const { data: components } = useGetComponentsQuery();
  const setHidden = useSetHiddenInEditMode();
  const entity = components?.[`js.${row.id}`];
  if (!row.inLibrary || !entity) {
    return (
      <Text size="2" color="gray">
        Not in Add: add it to the Library first.
      </Text>
    );
  }
  const itemId = `js.${row.id}`;
  const inEditMode = describeItemInEditMode(
    'component',
    {
      id: itemId,
      hiddenInEditMode: entity.hiddenInEditMode,
      editModeVisibility: entity.editModeVisibility,
    },
    folders,
  );
  let provenance: string;
  if (inEditMode.never) {
    provenance = NEVER_IN_EDIT_MODE;
  } else if (inEditMode.overrides) {
    provenance = `overrides ${inEditMode.overrides}`;
  } else if (row.inEdit?.from === 'folder' && row.folder) {
    provenance = `from folder "${row.folder.name}"`;
  } else {
    provenance = 'by default';
  }
  return (
    <Flex direction="column" gap="1">
      <Text as="label" size="2">
        <Flex gap="2" align="center">
          <Switch
            size="1"
            checked={!inEditMode.hidden}
            disabled={inEditMode.never || !canChooseEditModeKit('component')}
            onCheckedChange={() =>
              void setHidden('component', itemId, inEditMode.next)
            }
          />
          {inEditMode.hidden ? 'Hidden' : 'Shown'}
        </Flex>
      </Text>
      <Text size="1" color="gray">
        {provenance} ·{' '}
        {inEditMode.hidden
          ? "editors don't see it in Add"
          : 'editors find it in Add'}
      </Text>
    </Flex>
  );
};

/**
 * The component's folder, with a select to move it.
 */
const FolderFact = ({ row }: { row: CodeComponentRow }) => {
  const { foldersFor, move } = useMoveCodeComponent();
  const folders = foldersFor(row);
  if (!hasPermission('folders') || folders.length === 0) {
    return <Text size="2">{row.folder?.name || '—'}</Text>;
  }
  return (
    <Select.Root
      size="1"
      value={row.folder?.id}
      onValueChange={(folderId) => void move(row, folderId)}
    >
      <Select.Trigger aria-label="Folder" placeholder="No folder" />
      <Select.Content>
        {folders.map((folder) => (
          <Select.Item key={folder.id} value={folder.id}>
            {folder.name}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
  );
};

/**
 * A code component's item page, /build/components/:itemId.
 *
 * Where it's used (grouped as the usage response lists it), its props and
 * slots, and the facts: status, Library, whether editors see it in Add, its
 * folder, the data it fetches and its machine name.
 */
export const CodeComponentItemPage = () => {
  const { itemId = '' } = useParams();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { rows, isLoading } = useCodeComponentRows();
  const { data: changes } = useGetAllPendingChangesQuery();
  const row = rows.find((candidate) => candidate.id === itemId);
  const {
    data: usage,
    isFetching: isUsageFetching,
    isError: isUsageError,
  } = useGetComponentUsageDetailsQuery(`js.${itemId}`, {
    skip: !row?.hasUsage,
  });

  if (!row) {
    return (
      <BuildItemPage
        section="components"
        icon={<CodeIcon />}
        name={itemId}
        isLoading={isLoading}
        isMissing={!isLoading}
        facts={null}
      >
        {null}
      </BuildItemPage>
    );
  }

  const { component } = row;
  const props = Object.entries(component.props ?? {});
  const slots = Object.entries(component.slots ?? {});
  const required = new Set<string>(component.required ?? []);
  const changeCount = Object.keys(changes ?? {}).length;

  return (
    <BuildItemPage
      section="components"
      icon={row.inLibrary ? <ComponentInstanceIcon /> : <CodeIcon />}
      name={row.name}
      machineName={row.id}
      badges={
        <>
          {row.inLibrary ? (
            <Badge>In Library</Badge>
          ) : (
            <Badge color="gray">Code only</Badge>
          )}
          {row.change && <Badge color="amber">Draft</Badge>}
        </>
      }
      action={
        <Button
          onClick={() =>
            navigate(withFrom(getCodeComponentEditorPath(row.id), from))
          }
        >
          <CodeIcon />
          Edit code
        </Button>
      }
      menu={<CodeComponentRowMenu row={row} isItemPage />}
      facts={
        <>
          <Fact label="Status">
            {row.change ? (
              <Flex direction="column" gap="1">
                <Flex gap="2" align="center">
                  <Badge color="amber">Draft</Badge>
                  <Text size="2">{describeChange(row.change)}</Text>
                </Flex>
                <Text size="1" color="gray">
                  Publish with &quot;Review {changeCount}{' '}
                  {changeCount === 1 ? 'change' : 'changes'}&quot; in the top
                  bar.
                </Text>
              </Flex>
            ) : (
              'Published'
            )}
          </Fact>
          <Fact label="Library">
            {row.inLibrary
              ? 'In Library · editors can place it'
              : 'Code only · editors can’t place it yet'}
          </Fact>
          <Fact label="Shown in Edit">
            <ShownInEditFact row={row} />
          </Fact>
          <Fact label="Folder">
            <FolderFact row={row} />
          </Fact>
          <Fact label="Data fetch">{describeDataFetch(component)}</Fact>
          <Fact label="Machine name">
            <Text className={styles.mono}>{row.id}</Text>
          </Fact>
        </>
      }
    >
      <ItemCard
        title="Where it's used"
        aside={
          row.hasUsage && !isUsageFetching && !isUsageError
            ? summarizeComponentUsage(usage)
            : undefined
        }
        testId="canvas-build-item-usage"
      >
        {row.hasUsage ? (
          <>
            {!row.inLibrary && (
              <Text as="p" size="2" color="gray" mb="2">
                It is no longer in the Library, so editors can&apos;t add it
                again, but these still use it.
              </Text>
            )}
            <WhereUsedList
              usage={usage}
              isLoading={isUsageFetching}
              isError={isUsageError}
            />
          </>
        ) : (
          <Text as="p" size="2" color="gray">
            Not used anywhere. Add it to the Library so editors can use it.
          </Text>
        )}
      </ItemCard>
      <ItemCard
        title="Props"
        aside={props.length || 'None'}
        flush={props.length > 0}
      >
        {props.length > 0 && (
          <Table.Root size="1" className={styles.cardTable}>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeaderCell>Prop</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Type</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Required</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Default</Table.ColumnHeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {props.map(([name, prop]) => (
                <Table.Row key={name}>
                  <Table.Cell>{prop.title || name}</Table.Cell>
                  <Table.Cell>{describePropType(prop)}</Table.Cell>
                  <Table.Cell>{required.has(name) ? 'Yes' : 'No'}</Table.Cell>
                  <Table.Cell>
                    {describePropDefault(prop) ? (
                      <Text className={styles.mono} size="1">
                        {describePropDefault(prop)}
                      </Text>
                    ) : (
                      <Text color="gray">—</Text>
                    )}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </ItemCard>
      <ItemCard title="Slots" aside={slots.length || 'None'}>
        {slots.length > 0 && (
          <Flex direction="column" gap="1">
            {slots.map(([name, slot]) => (
              <Text key={name} size="2">
                {slot.title || name}{' '}
                <Text color="gray" className={styles.mono} size="1">
                  {name}
                </Text>
              </Text>
            ))}
          </Flex>
        )}
      </ItemCard>
    </BuildItemPage>
  );
};

/**
 * The code component in Build's breadcrumb, on its item page and in the code
 * editor.
 *
 * Its menu leads to the item page ("Overview"), shows where it is used in a
 * sheet, offers its actions, then lists the other code components: to their
 * editors from the editor, to their item pages from an item page.
 */
export const CodeComponentCrumb = () => {
  const { codeComponentId, itemId } = useParams();
  const isEditor = !!codeComponentId;
  const id = codeComponentId ?? itemId ?? '';
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const items = useCodeComponentItems();
  const { rows } = useCodeComponentRows();
  const actions = useCodeComponentActions();
  const { foldersFor } = useMoveCodeComponent();
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const row = rows.find((candidate) => candidate.id === id);
  const {
    data: usage,
    isFetching,
    isError,
  } = useGetComponentUsageDetailsQuery(`js.${id}`, {
    skip: !row?.hasUsage,
  });
  const siblings = useMemo(
    () =>
      isEditor
        ? items
        : items.map((item) => ({ ...item, path: item.itemPath ?? item.path })),
    [items, isEditor],
  );
  if (!id) {
    return null;
  }

  const { beforeFolder, afterFolder, remove } = splitActions(
    row ? actions(row, { edit: !isEditor, overview: false }) : [],
  );
  const menu = (close: () => void): ReactNode => {
    const renderItem = (action: CodeComponentAction) => (
      <CrumbMenuItem
        key={action.id}
        color={action.color}
        disabled={action.disabled}
        onClick={() => {
          close();
          action.onSelect();
        }}
      >
        {action.label}
      </CrumbMenuItem>
    );
    return (
      row && (
        <>
          {isEditor && (
            <CrumbMenuItem
              onClick={() => {
                close();
                navigate(withFrom(getCodeComponentItemPath(id), from));
              }}
            >
              <ComponentInstanceIcon />
              Overview
            </CrumbMenuItem>
          )}
          {row.hasUsage && (
            <CrumbMenuItem
              onClick={() => {
                close();
                setIsSheetOpen(true);
              }}
            >
              <FileTextIcon />
              Where it&apos;s used
              <Text size="1" color="gray" ml="auto">
                {isFetching ? (
                  <Spinner size="1" />
                ) : isError ? (
                  ''
                ) : (
                  summarizeComponentUsage(usage)
                )}
              </Text>
            </CrumbMenuItem>
          )}
          {beforeFolder.map(renderItem)}
          {hasPermission('folders') && foldersFor(row).length > 0 && (
            <Flex align="center" justify="between" gap="2" px="2" py="1">
              <Text size="1">Move to folder</Text>
              <FolderFact row={row} />
            </Flex>
          )}
          {afterFolder.map(renderItem)}
          {remove && renderItem(remove)}
          <DeleteHint action={remove} />
        </>
      )
    );
  };

  return (
    <>
      <ItemCrumb
        section="components"
        currentId={id}
        fallbackLabel={id}
        items={siblings}
        menu={menu}
      />
      {row && (
        <WhereUsedSheet
          open={isSheetOpen}
          onOpenChange={setIsSheetOpen}
          name={row.name}
          usage={usage}
          isLoading={isFetching}
          isError={isError}
        />
      )}
    </>
  );
};

/**
 * Sends a deep link to Code components to Headless frontends, with a
 * message. Code components are off while a headless frontend is set, as its
 * components come from the frontend.
 *
 * @see useBuildSectionAccess()
 */
export const CodeComponentsOffRedirect = () => {
  useEffect(() => {
    toast.info('Code components are off while a headless frontend is set.', {
      id: 'canvas-build-code-components-off',
    });
  }, []);
  return <Navigate to={`${BUILD_PATH}/headless`} replace />;
};
