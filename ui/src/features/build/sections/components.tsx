import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import {
  BoxIcon,
  CodeIcon,
  CursorTextIcon,
  FileTextIcon,
  InfoCircledIcon,
  MinusCircledIcon,
  PlusCircledIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  Callout,
  Flex,
  Skeleton,
  Spinner,
  Table,
  Text,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { ShownInEditSwitch } from '@/components/list/EditModeVisibility';
import BuildItemPage, {
  ChangesFact,
  Fact,
  FolderFact,
  HeaderBadge,
  ItemCard,
  ItemCardEmpty,
  ItemRow,
  ItemRows,
  ShowMoreButton,
} from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  FilterSelect,
  FilterToggle,
  OnPageChip,
  QuietDash,
  RowName,
  TruncatedText,
  useBuildListParams,
  useOnPageFilter,
  usePendingChanges,
  useSeenRows,
} from '@/features/build/BuildSectionPage';
import { getItemFolder } from '@/features/build/editModeKit';
import {
  omitActions,
  useMoveToFolderAction,
} from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import {
  ItemCrumb,
  useCodeComponentItems,
} from '@/features/build/shell/BuildItemCrumbs';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { buildToastInfo } from '@/features/build/toast';
import {
  groupComponentUsage,
  isUsedOnEntity,
  summarizeComponentUsage,
} from '@/features/build/usage';
import { useComponentUsages } from '@/features/build/useComponentUsages';
import WhereUsedSheet, {
  summarizeWhereUsed,
  WhereUsedList,
} from '@/features/build/WhereUsedSheet';
import AddCodeComponentButton from '@/features/code-editor/AddCodeComponentButton';
import derivedPropTypes from '@/features/code-editor/component-data/derivedPropTypes';
import {
  openAddToComponentsDialog,
  openDeleteDialog,
  openRemoveFromComponentsDialog,
  openRenameDialog,
} from '@/features/ui/codeComponentDialogSlice';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import {
  useGetCodeComponentsQuery,
  useGetComponentsQuery,
  useGetComponentUsageDetailsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';

import type { ReactNode } from 'react';
import type { FolderData } from '@/components/list/FolderList';
import type { EditModeKitItem } from '@/features/build/editModeKit';
import type {
  BuildItemAction,
  MovableItem,
} from '@/features/build/itemActions';
import type { ComponentUsageResult } from '@/features/build/useComponentUsages';
import type { PendingChange } from '@/services/pendingChangesApi';
import type {
  CodeComponentPropSerialized,
  CodeComponentSerialized,
} from '@/types/CodeComponent';

import styles from '../BuildSection.module.css';

/**
 * Build's Code components section: the list, the item page, the breadcrumb's
 * item switcher, and the actions their "⋯" menus share.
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

const DELETE_IN_USE =
  "It's in use. Remove it from those pages and patterns first.";

/**
 * Says why a code component can't be deleted: where it is used, once that is
 * known, e.g. "Used on 1 page. Remove it there first."
 */
const describeDeleteReason = (usage: ComponentUsageResult | undefined) =>
  usage?.status === 'done' && groupComponentUsage(usage.usage).length > 0
    ? `Used on ${summarizeComponentUsage(usage.usage, ' and ')}. Remove it there first.`
    : DELETE_IN_USE;

export interface CodeComponentRow {
  id: string;
  name: string;
  component: CodeComponentSerialized;
  inLibrary: boolean;
  // Whether something may use it, so its usage is worth asking for.
  hasUsage: boolean;
  folder: { id: string; name: string } | null;
  // The component as Edit offers it: null while it is code only.
  editItem: EditModeKitItem | null;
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
    refetch,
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
            editItem:
              inLibrary && entity
                ? {
                    id: `js.${id}`,
                    hiddenInEditMode: entity.hiddenInEditMode,
                    editModeVisibility: entity.editModeVisibility,
                  }
                : null,
            change: changes[id] ?? null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    [codeComponents, components, folders, changes],
  );
  return { rows, isLoading, isError, refetch };
};

/**
 * Returns a code component as Move to folder moves it: in a component folder
 * once in the Library, in a code component folder until then.
 */
const asMovable = (row: CodeComponentRow): MovableItem => ({
  type: row.inLibrary ? 'component' : 'js_component',
  itemId: row.inLibrary ? `js.${row.id}` : row.id,
  name: row.name,
  folder: row.folder,
});

interface CodeComponentActionOptions {
  // Whether to lead to the item page: not on the item page itself.
  overview?: boolean;
  // Whether to lead to the editor: not in the editor, nor on the item page,
  // where "Edit code" is the primary action.
  edit?: boolean;
  // "Where it's used": what it shows on the right, and what it opens. Not on
  // the item page, which shows it.
  whereUsed?: {
    detail: ReactNode;
    onSelect: (trigger: HTMLElement | null) => void;
  } | null;
  // Where it is used, once known: says why Delete is unavailable.
  usage?: ComponentUsageResult;
}

/**
 * Says where a code component is used, on the right of "Where it's used":
 * "…" while it is checked, nothing when it can't be.
 */
const describeUsageDetail = (
  row: CodeComponentRow,
  result: ComponentUsageResult | undefined,
): ReactNode => {
  if (!row.hasUsage) {
    return summarizeComponentUsage(null);
  }
  if (!result || result.status === 'loading') {
    return '…';
  }
  return result.status === 'error'
    ? null
    : summarizeComponentUsage(result.usage);
};

/**
 * Returns a function that lists a code component's actions.
 *
 * The row's "⋯", the item page's "⋯" and the editor's breadcrumb "⋯" offer
 * the same actions: Overview · Edit code · Where it's used, then Rename… ·
 * Move to folder · Add to or Remove from Library…, then Delete…, without
 * the place the user is in: a row's click opens the item page, so its menu
 * has no Overview. Delete is
 * available only when the server says the component may be deleted
 * (links['delete-form']): it isn't used anywhere. Otherwise its tooltip says
 * why.
 *
 * @see features/build/itemActions.tsx
 */
const useCodeComponentActions = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const moveToFolder = useMoveToFolderAction();

  return useCallback(
    (
      row: CodeComponentRow,
      {
        overview = true,
        edit = true,
        whereUsed = null,
        usage,
      }: CodeComponentActionOptions = {},
    ): BuildItemAction[] => {
      const { component } = row;
      const canDelete = !!component.links?.['delete-form'];
      return [
        ...(overview
          ? [
              {
                id: 'overview',
                label: 'Overview',
                icon: <InfoCircledIcon />,
                group: 'go' as const,
                onSelect: () =>
                  navigate(withFrom(getCodeComponentItemPath(row.id), from)),
              },
            ]
          : []),
        ...(edit
          ? [
              {
                id: 'edit',
                label: 'Edit code',
                icon: <CodeIcon />,
                group: 'go' as const,
                onSelect: () =>
                  navigate(withFrom(getCodeComponentEditorPath(row.id), from)),
              },
            ]
          : []),
        ...(whereUsed
          ? [
              {
                id: 'usage',
                label: "Where it's used",
                icon: <FileTextIcon />,
                group: 'go' as const,
                detail: whereUsed.detail,
                onSelect: whereUsed.onSelect,
              },
            ]
          : []),
        {
          id: 'rename',
          label: 'Rename…',
          icon: <CursorTextIcon />,
          group: 'manage',
          onSelect: () => dispatch(openRenameDialog(component)),
        },
        ...moveToFolder(asMovable(row)),
        row.inLibrary
          ? {
              id: 'library',
              label: 'Remove from Library…',
              icon: <MinusCircledIcon />,
              group: 'manage',
              onSelect: () =>
                dispatch(openRemoveFromComponentsDialog(component)),
            }
          : {
              id: 'library',
              label: 'Add to Library…',
              icon: <PlusCircledIcon />,
              group: 'manage',
              onSelect: () => dispatch(openAddToComponentsDialog(component)),
            },
        {
          id: 'delete',
          label: 'Delete…',
          icon: <TrashIcon />,
          group: 'danger',
          disabled: !canDelete,
          reason: canDelete ? undefined : describeDeleteReason(usage),
          onSelect: () => dispatch(openDeleteDialog(component)),
        },
      ];
    },
    [dispatch, navigate, from, moveToFolder],
  );
};

/**
 * "Where it's used" for a code component, in a sheet. Its usage is fetched
 * once it opens.
 */
const CodeComponentUsageSheet = ({
  row,
  open,
  onOpenChange,
  returnFocusTo,
}: {
  row: CodeComponentRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The "⋯" button that opened it, which takes focus back.
  returnFocusTo: HTMLElement | null;
}) => {
  const {
    data: usage,
    isFetching,
    isError,
    refetch,
  } = useGetComponentUsageDetailsQuery(`js.${row?.id ?? ''}`, {
    skip: !row?.hasUsage || !open,
  });
  const { from } = useWorkspaceReturn();
  return row ? (
    <WhereUsedSheet
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      itemPath={withFrom(getCodeComponentItemPath(row.id), from)}
      name={row.name}
      usage={row.hasUsage ? usage : null}
      isLoading={row.hasUsage && isFetching}
      isError={row.hasUsage && isError}
      onRetry={() => void refetch()}
    />
  ) : null;
};

/**
 * Whether editors are offered the component in Add, as a switch, the same as
 * Patterns and Editors' library. A code only component isn't offered.
 */
const ShownInEditCell = ({ row }: { row: CodeComponentRow }) =>
  row.editItem ? (
    <ShownInEditSwitch kind="component" item={row.editItem} name={row.name} />
  ) : (
    <QuietDash reason="Add it to the Library first." />
  );

const UsageCell = ({
  row,
  result,
}: {
  row: CodeComponentRow;
  result: ComponentUsageResult | undefined;
}) => {
  if (!row.hasUsage) {
    return <QuietDash reason="Never in the Library, so not used." />;
  }
  if (!result || result.status === 'loading') {
    return <Skeleton width="72px" height="12px" />;
  }
  if (result.status === 'error') {
    return <QuietDash reason="Couldn't check where it's used." />;
  }
  return (
    <TruncatedText size="2" color={result.usage ? undefined : 'gray'}>
      {summarizeComponentUsage(result.usage)}
    </TruncatedText>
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
  const { rows, isLoading, isError, refetch } = useCodeComponentRows();
  const actions = useCodeComponentActions();
  const [usageRow, setUsageRow] = useState<CodeComponentRow | null>(null);
  const [isUsageOpen, setIsUsageOpen] = useState(false);
  const [usageTrigger, setUsageTrigger] = useState<HTMLElement | null>(null);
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
    (isLoading ||
      rows.some(
        (row) =>
          row.hasUsage && (!usageOf(row) || usageOf(row)?.status === 'loading'),
      ));
  const shown = onPage?.isSelected ? filtered.filter(isOnPage) : filtered;
  const notShown = filtered.length - shown.length;

  return (
    <>
      <BuildSectionPage<CodeComponentRow>
        section="components"
        description="React components written in Canvas. Add one to the Library so editors can use it on pages."
        action={<AddCodeComponentButton />}
        searchLabel="Search components"
        filters={
          <>
            <FilterSelect
              label="Folder"
              value={folderId}
              options={folders.map((folder) => ({
                value: folder.id,
                label: folder.name,
              }))}
              allLabel="All folders"
              onChange={(value) => setParam('folder', value)}
            />
            <FilterSelect
              label="Show"
              value={show}
              options={[
                { value: 'library', label: 'In Library' },
                { value: 'code', label: 'Code only' },
              ]}
              allLabel="All components"
              onChange={(value) => setParam('show', value)}
            />
            <FilterToggle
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
        isError={isError}
        onRetry={refetch}
        getRowId={getRowId}
        getRowLabel={getRowLabel}
        getItemPath={getItemPath}
        getEditorPath={getEditorPath}
        editorIcon={<CodeIcon />}
        isSettling={!!onPage?.isSelected && isCounting}
        onRowSeen={markSeen}
        rowActions={(row) =>
          // A click on the row opens the item page: no Overview.
          actions(row, {
            overview: false,
            usage: usageOf(row),
            whereUsed: {
              detail: describeUsageDetail(row, usageOf(row)),
              onSelect: (trigger) => {
                setUsageRow(row);
                setUsageTrigger(trigger);
                setIsUsageOpen(true);
              },
            },
          })
        }
        itemNoun="code components"
        empty="Write the first one in the code editor."
        footer={
          // With no row on the page, the list says so itself.
          onPage?.isSelected &&
          (isCounting || (notShown > 0 && shown.length > 0)) ? (
            <Flex align="center" gap="2">
              {isCounting ? (
                <>
                  <Spinner size="1" />
                  <Text size="2" color="gray">
                    Checking which components {onPage.label} uses…
                  </Text>
                </>
              ) : (
                <>
                  <Text size="2" color="gray">
                    {notShown === 1
                      ? `1 more component isn't on ${onPage.label}.`
                      : `${notShown} more components aren't on ${onPage.label}.`}
                  </Text>
                  <Button
                    size="2"
                    variant="ghost"
                    className={styles.footerButton}
                    onClick={() => onPage.setSelected(false)}
                  >
                    Show all {filtered.length}
                  </Button>
                </>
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
              <RowName icon={<CodeIcon />} name={row.name} secondary={row.id} />
            ),
          },
          {
            id: 'folder',
            header: 'Folder',
            width: '12%',
            hideBelow: 860,
            cell: (row) =>
              row.folder?.name ? (
                <TruncatedText size="2">{row.folder.name}</TruncatedText>
              ) : (
                <QuietDash reason="Not in a folder." />
              ),
          },
          {
            id: 'library',
            header: 'Library',
            width: '10%',
            // Shown in Edit's dash says when it isn't in the Library: Used on
            // keeps its room.
            hideBelow: 760,
            // The usual state in words, the exception as a badge.
            cell: (row) =>
              row.inLibrary ? (
                <Text size="2">In Library</Text>
              ) : (
                <Badge size="1" color="gray">
                  Code only
                </Badge>
              ),
          },
          {
            id: 'usage',
            header: 'Used on',
            width: '20%',
            cell: (row) => <UsageCell row={row} result={usageOf(row)} />,
          },
          {
            id: 'edit',
            header: 'Shown in Edit',
            width: '18%',
            cell: (row) => <ShownInEditCell row={row} />,
          },
          {
            id: 'changes',
            header: 'Changes',
            width: '18%',
            cell: (row) => <ChangeCell change={row.change} />,
          },
        ]}
      />
      <CodeComponentUsageSheet
        row={usageRow}
        open={isUsageOpen}
        onOpenChange={setIsUsageOpen}
        returnFocusTo={usageTrigger}
      />
    </>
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
  return ['string', 'number', 'boolean'].includes(typeof example)
    ? String(example)
    : null;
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
 * Only for a component in the Library: the Library fact says the rest.
 */
const ShownInEditFact = ({ row }: { row: CodeComponentRow }) => {
  const { data: components } = useGetComponentsQuery();
  const entity = components?.[`js.${row.id}`];
  if (!row.inLibrary || !entity) {
    return null;
  }
  return (
    <Fact label="Shown in Edit">
      <ShownInEditSwitch
        kind="component"
        item={{
          id: `js.${row.id}`,
          hiddenInEditMode: entity.hiddenInEditMode,
          editModeVisibility: entity.editModeVisibility,
        }}
        name={row.name}
        detailed
      />
    </Fact>
  );
};

// How many props show before "Show all N props".
const MAX_PROPS = 10;

/**
 * A code component's props: name (and machine name), type and default.
 *
 * Long values truncate, in full on hover. A badge marks the fewer of the
 * required and the optional props, and the card's description says which
 * it marks, or that all are required. Long lists show their first props and
 * "Show all N props".
 */
const PropsCard = ({ component }: { component: CodeComponentSerialized }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const props = Object.entries(component.props ?? {});
  const required = new Set<string>(component.required ?? []);
  const requiredCount = props.filter(([name]) => required.has(name)).length;
  const allRequired = props.length > 1 && requiredCount === props.length;
  // Mostly required: the optional ones are the exception.
  const marksOptional = !allRequired && requiredCount > props.length / 2;
  let description: string | undefined;
  if (allRequired) {
    description = 'All props are required.';
  } else if (marksOptional) {
    description = 'Props are required unless marked Optional.';
  }
  const badgeOf = (name: string) => {
    if (allRequired) {
      return null;
    }
    if (marksOptional) {
      return required.has(name) ? null : 'Optional';
    }
    return required.has(name) ? 'Required' : null;
  };
  const shown = isExpanded ? props : props.slice(0, MAX_PROPS);
  return (
    <ItemCard title="Props" count={props.length} description={description}>
      {props.length === 0 ? (
        <ItemCardEmpty>No props.</ItemCardEmpty>
      ) : (
        <>
          <Table.Root size="1" variant="ghost" className={styles.cardTable}>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeaderCell pl="4" width="40%">
                  Name
                </Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell width="25%">
                  Type
                </Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell pr="4" width="35%">
                  Default
                </Table.ColumnHeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {shown.map(([name, prop]) => {
                const value = describePropDefault(prop);
                return (
                  <Table.Row key={name}>
                    <Table.RowHeaderCell pl="4">
                      <Flex direction="column" minWidth="0">
                        <Flex align="center" gap="2" minWidth="0">
                          <TruncatedText size="2" weight="regular">
                            {prop.title || name}
                          </TruncatedText>
                          {badgeOf(name) && (
                            <Badge size="1" color="gray" variant="soft">
                              {badgeOf(name)}
                            </Badge>
                          )}
                        </Flex>
                        {prop.title && prop.title !== name && (
                          <TruncatedText
                            size="1"
                            color="gray"
                            className={styles.mono}
                          >
                            {name}
                          </TruncatedText>
                        )}
                      </Flex>
                    </Table.RowHeaderCell>
                    <Table.Cell>
                      <TruncatedText size="2">
                        {describePropType(prop)}
                      </TruncatedText>
                    </Table.Cell>
                    <Table.Cell pr="4">
                      {value === null ? (
                        <QuietDash reason="No default." />
                      ) : (
                        <TruncatedText size="1" className={styles.mono}>
                          {value}
                        </TruncatedText>
                      )}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Root>
          {props.length > MAX_PROPS && (
            <div className={styles.cardFooter}>
              <ShowMoreButton
                isExpanded={isExpanded}
                label={`Show all ${props.length} props`}
                onToggle={() => setIsExpanded(!isExpanded)}
              />
            </div>
          )}
        </>
      )}
    </ItemCard>
  );
};

/**
 * A code component's item page, /build/components/:itemId.
 *
 * Where it's used (grouped as the usage response lists it), its props and
 * slots, and the facts: changes, Library, whether editors see it in Add, its
 * folder and the data it fetches.
 */
export const CodeComponentItemPage = () => {
  const { itemId = '' } = useParams();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { from } = useWorkspaceReturn();
  const { rows, isLoading, isError, refetch } = useCodeComponentRows();
  const actions = useCodeComponentActions();
  const row = rows.find((candidate) => candidate.id === itemId);
  const {
    data: usage,
    isFetching: isUsageFetching,
    isError: isUsageError,
    refetch: refetchUsage,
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
        isError={isError}
        onRetry={refetch}
        isMissing={!isLoading}
        facts={null}
      >
        {null}
      </BuildItemPage>
    );
  }

  const { component } = row;
  const slots = Object.entries(component.slots ?? {});
  const isUsageLoaded = row.hasUsage && !isUsageFetching && !isUsageError;
  const summary = summarizeWhereUsed(usage);
  const isUsed = isUsageLoaded && summary.count > 0;

  return (
    <BuildItemPage
      section="components"
      icon={<CodeIcon />}
      name={row.name}
      machineName={row.id}
      badges={
        <>
          {row.change && <HeaderBadge color="amber">Draft</HeaderBadge>}
          {!row.inLibrary && <HeaderBadge color="gray">Code only</HeaderBadge>}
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
      // The page has a Folder select, and "Add to Library…" for a code only
      // component.
      actions={omitActions(
        actions(row, {
          overview: false,
          edit: false,
          usage: usage ? { status: 'done', usage } : undefined,
        }),
        row.inLibrary ? ['move'] : ['move', 'library'],
      )}
      facts={
        <>
          <ChangesFact change={row.change} />
          {row.inLibrary ? (
            <Fact label="Library" description="Editors can place it on pages.">
              In Library
            </Fact>
          ) : (
            <Fact
              label="Library"
              description="Editors can't place it yet."
              actions={
                <Button
                  size="1"
                  variant="soft"
                  onClick={() => dispatch(openAddToComponentsDialog(component))}
                >
                  Add to Library…
                </Button>
              }
            >
              Code only
            </Fact>
          )}
          <ShownInEditFact row={row} />
          <FolderFact item={asMovable(row)} />
          <Fact label="Data fetch">{describeDataFetch(component)}</Fact>
        </>
      }
    >
      <ItemCard
        title="Where it's used"
        count={isUsageLoaded ? summary.count : undefined}
        description={isUsageLoaded ? summary.breakdown : undefined}
        testId="canvas-build-item-usage"
      >
        {!row.inLibrary && isUsed && (
          <Box px="4" pt="3">
            <Callout.Root size="1" color="gray" variant="surface">
              <Callout.Icon>
                <InfoCircledIcon />
              </Callout.Icon>
              <Callout.Text>
                Not in the Library. Editors can&apos;t add it again, but these
                still use it.
              </Callout.Text>
            </Callout.Root>
          </Box>
        )}
        <WhereUsedList
          usage={row.hasUsage ? usage : null}
          isLoading={row.hasUsage && isUsageFetching}
          isError={row.hasUsage && isUsageError}
          onRetry={refetchUsage}
          emptyDescription={
            row.inLibrary
              ? undefined
              : 'Add it to the Library so editors can place it.'
          }
        />
      </ItemCard>
      <PropsCard component={component} />
      <ItemCard title="Slots" count={slots.length}>
        {slots.length > 0 ? (
          <ItemRows>
            {slots.map(([name, slot]) => (
              <ItemRow
                key={name}
                icon={<BoxIcon />}
                title={slot.title || name}
                meta={slot.title && slot.title !== name ? name : undefined}
              />
            ))}
          </ItemRows>
        ) : (
          <ItemCardEmpty>No slots.</ItemCardEmpty>
        )}
      </ItemCard>
    </BuildItemPage>
  );
};

/**
 * The code component in Build's breadcrumb, on its item page and in the code
 * editor.
 *
 * Its switcher lists the code components by folder: to their editors from
 * the editor, to their item pages from an item page.
 */
export const CodeComponentCrumb = () => {
  const { codeComponentId, itemId } = useParams();
  const id = codeComponentId ?? itemId ?? '';
  const list = useCodeComponentItems();
  return id ? (
    <ItemCrumb
      section="components"
      currentId={id}
      fallbackLabel={id}
      list={list}
      toItemPages={!codeComponentId}
      grouped
    />
  ) : null;
};

/**
 * The code component's "⋯" in the code editor's top bar: Overview, where it
 * is used (in a sheet) and its actions.
 */
export const CodeComponentEditorActions = () => {
  const { codeComponentId: id = '' } = useParams();
  const { rows } = useCodeComponentRows();
  const actions = useCodeComponentActions();
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [sheetTrigger, setSheetTrigger] = useState<HTMLElement | null>(null);
  const row = rows.find((candidate) => candidate.id === id);
  const { data, isFetching, isError } = useGetComponentUsageDetailsQuery(
    `js.${id}`,
    { skip: !row?.hasUsage },
  );
  const usage: ComponentUsageResult = isFetching
    ? { status: 'loading' }
    : isError
      ? { status: 'error' }
      : { status: 'done', usage: data ?? null };
  if (!id) {
    return null;
  }

  return (
    <>
      <ItemActionsMenu
        trigger="crumb"
        label={row?.name ?? id}
        disabled={!row}
        testId="canvas-build-item-actions"
        actions={
          row
            ? actions(row, {
                edit: false,
                usage,
                whereUsed: {
                  detail: describeUsageDetail(row, usage),
                  onSelect: (trigger) => {
                    setSheetTrigger(trigger);
                    setIsSheetOpen(true);
                  },
                },
              })
            : []
        }
      />
      <CodeComponentUsageSheet
        row={row ?? null}
        open={isSheetOpen}
        onOpenChange={setIsSheetOpen}
        returnFocusTo={sheetTrigger}
      />
    </>
  );
};

/**
 * Sends a deep link to Code components or Global CSS to Headless frontends,
 * with a message. Both are off while a headless frontend is set, as its
 * components come from the frontend.
 *
 * @see useBuildSectionAccess()
 */
export const CodeComponentsOffRedirect = () => {
  useEffect(() => {
    buildToastInfo(
      'Code components and Global CSS are off while a headless frontend is set.',
      'canvas-build-code-components-off',
    );
  }, []);
  return <Navigate to={`${BUILD_PATH}/headless`} replace />;
};
