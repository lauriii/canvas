import { Fragment, useEffect, useMemo, useState } from 'react';
import parse from 'html-react-parser';
import { Link } from 'react-router';
import { toast } from 'sonner';
import FolderIcon from '@assets/icons/folder.svg?react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CodeIcon,
  Component1Icon,
  Cross2Icon,
  DotsHorizontalIcon,
  EyeOpenIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import {
  AlertDialog,
  Badge,
  Box,
  Button,
  Dialog,
  DropdownMenu,
  Flex,
  IconButton,
  Select,
  Spinner,
  Table,
  Tabs,
  Text,
  TextField,
  Theme,
  VisuallyHidden,
} from '@radix-ui/themes';

import ErrorBoundary from '@/components/error/ErrorBoundary';
import {
  FolderInEditSwitch,
  ShownInEditSwitch,
} from '@/components/list/EditModeVisibility';
import {
  folderfyComponents,
  sortFolderList,
} from '@/components/list/FolderList';
import { usesOnlyComponents } from '@/components/list/PatternList';
import Library from '@/components/sidePanel/Library';
import { useSeeAsEditors } from '@/components/sidePanel/LibraryPreviewAsEditor';
import {
  BuildSectionHeader,
  INTERACTIVE,
  useBuildListParams,
} from '@/features/build/BuildSectionPage';
import {
  canChooseEditModeKit,
  countInEditMode,
  describeFolderInEditMode,
  describeItemInEditMode,
  getItemFolder,
  summarizeEditorsLibrary,
} from '@/features/build/editModeKit';
import { FolderSelect } from '@/features/build/itemActions';
import { getCodeComponentItemPath } from '@/features/build/sections/components';
import { getPatternItemPath } from '@/features/build/sections/patterns';
import { useBuildSectionAccess } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { count } from '@/features/build/usage';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { validateFolderNameClientSide } from '@/features/validation/validation';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import {
  filterLibraryComponents,
  useLibraryComponentVisibility,
} from '@/hooks/useLibraryComponentVisibility';
import { PreviewAsEditorScope } from '@/hooks/usePreviewAsEditor';
import {
  useCreateFolderMutation,
  useDeleteFolderMutation,
  useGetComponentsQuery,
  useGetFoldersQuery,
  useUpdateFolderMutation,
} from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';
import { hasPermission } from '@/utils/permissions';

import type { FormEvent, MouseEvent, ReactNode } from 'react';
import type { FolderData } from '@/components/list/FolderList';
import type {
  EditModeKitItem,
  EditModeKitKind,
} from '@/features/build/editModeKit';
import type { CanvasComponent, FolderInList } from '@/types/Component';
import type { Pattern } from '@/types/Pattern';

import styles from '../BuildSection.module.css';

/**
 * Build's Editors' library section, /build/library: what editors can add.
 *
 * Builders choose which components and patterns Edit's Add offers, folder by
 * folder, and item by item where an item differs from its folder. Each change
 * saves at once, with a toast and Undo. It uses the same mutations and cache
 * as the Patterns section and Edit's Library, so they always agree, and the
 * navigation's count ("14 of 37") follows.
 *
 * "See as editors" shows Edit's Add panel in a sheet, as people who only edit
 * pages get it.
 *
 * @see ui/src/features/build/editModeKit.ts
 * @see build-workspace spec section 3, "Editors' library"
 */

/**
 * An item that editors can be offered: a component or a pattern.
 */
type LibraryItem = (CanvasComponent | Pattern) & EditModeKitItem;

interface KindItems {
  kind: EditModeKitKind;
  items: LibraryItem[];
}

/**
 * Returns the components and patterns the current user chooses for editors.
 *
 * They are the items Build's and Edit's Library list: with a headless
 * frontend set, its components and the patterns it can render. A kind the
 * user may not manage is left out.
 *
 * @param skip
 *   Whether to load nothing, e.g. for users who can't open the section.
 */
export const useEditorsLibraryItems = ({ skip = false } = {}) => {
  const canChooseComponents = !skip && canChooseEditModeKit('component');
  const canChoosePatterns = !skip && canChooseEditModeKit('pattern');
  const { visibility, externalComponentsOnly } =
    useLibraryComponentVisibility();
  const { componentIds: frontendComponentIds } =
    useActiveFrontendComponentIds();
  const components = useGetComponentsQuery(undefined, {
    skip: !canChooseComponents,
  });
  const patterns = useGetPatternsQuery(undefined, {
    skip: !canChoosePatterns,
  });
  const folders = useGetFoldersQuery(undefined, {
    skip: !canChooseComponents && !canChoosePatterns,
  });

  const kinds = useMemo(() => {
    const list: KindItems[] = [];
    if (canChooseComponents) {
      list.push({
        kind: 'component',
        items: Object.values(
          filterLibraryComponents(
            components.data ?? {},
            visibility,
            frontendComponentIds,
          ),
        ),
      });
    }
    if (canChoosePatterns) {
      list.push({
        kind: 'pattern',
        items: Object.values(patterns.data ?? {}).filter(
          (pattern) =>
            !externalComponentsOnly ||
            !frontendComponentIds ||
            usesOnlyComponents(
              pattern.layoutModel.layout,
              frontendComponentIds,
            ),
        ),
      });
    }
    return list;
  }, [
    canChooseComponents,
    canChoosePatterns,
    components.data,
    patterns.data,
    visibility,
    frontendComponentIds,
    externalComponentsOnly,
  ]);

  return {
    kinds,
    folders: folders.data,
    isLoading:
      folders.isLoading ||
      (canChooseComponents && components.isLoading) ||
      (canChoosePatterns && patterns.isLoading),
    isError: !!(components.error || patterns.error || folders.error),
  };
};

/**
 * Returns how many items of each kind Edit offers, out of how many.
 *
 * @param skip
 *   Whether to load nothing.
 */
export const useEditorsLibraryCounts = ({ skip = false } = {}) => {
  const { kinds, folders, isLoading } = useEditorsLibraryItems({ skip });
  const counts = useMemo(
    () =>
      kinds.map(({ kind, items }) => ({
        kind,
        ...countInEditMode(kind, items, folders),
      })),
    [kinds, folders],
  );
  return { counts, isLoading };
};

/**
 * The navigation entry's count, e.g. "14 of 37": the components editors can
 * add, or the patterns for users who only manage patterns.
 */
export const useEditorsLibraryNavCount = ({ skip = false } = {}) => {
  const { counts, isLoading } = useEditorsLibraryCounts({ skip });
  if (skip || isLoading || counts.length === 0) {
    return undefined;
  }
  const [{ shown, total }] = counts;
  return `${shown} of ${total}`;
};

const KIND_TABS: Record<EditModeKitKind, string> = {
  component: 'Components',
  pattern: 'Patterns',
};

// The tab of each kind, in the query string (?tab=).
const TAB_PARAM: Record<EditModeKitKind, string> = {
  component: 'components',
  pattern: 'patterns',
};

type ShowFilter = 'all' | 'shown' | 'hidden';

/**
 * Returns where an item is listed in Build, if it is listed there.
 */
const getItemSource = (
  kind: EditModeKitKind,
  item: LibraryItem,
): { label: string; path: string | null } => {
  if (kind === 'pattern') {
    return { label: 'Pattern', path: getPatternItemPath(item.id) };
  }
  const { source } = item as CanvasComponent;
  if (source === 'Code component' && item.id.startsWith('js.')) {
    return {
      label: 'Code component',
      path: getCodeComponentItemPath(item.id.slice(3)),
    };
  }
  return { label: source, path: null };
};

const ItemIcon = ({
  kind,
  item,
}: {
  kind: EditModeKitKind;
  item: LibraryItem;
}) => {
  if (kind === 'pattern') {
    return <SectionIcon />;
  }
  return (item as CanvasComponent).source === 'Code component' ? (
    <CodeIcon />
  ) : (
    <Component1Icon />
  );
};

/**
 * An item's source: a link to it in Build, or what provides it, locked.
 */
const SourceCell = ({
  kind,
  item,
}: {
  kind: EditModeKitKind;
  item: LibraryItem;
}) => {
  const { from } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const { label, path } = getItemSource(kind, item);
  const section = kind === 'pattern' ? 'patterns' : 'components';
  if (path && isPermitted(section)) {
    return (
      <Link to={withFrom(path, from)} className={styles.outlineLink}>
        {label}
      </Link>
    );
  }
  if (path) {
    return <Text size="2">{label}</Text>;
  }
  return (
    <Flex
      align="center"
      gap="1"
      title="Provided by a module or theme. It can't be changed in Canvas."
    >
      <LockClosedIcon color="var(--gray-10)" aria-hidden="true" />
      <Text size="2" color="gray">
        {label}
      </Text>
    </Flex>
  );
};

type FolderDialogState =
  | { mode: 'create'; type: EditModeKitKind }
  | { mode: 'rename'; id: string; name: string }
  | { mode: 'delete'; id: string; name: string }
  | null;

/**
 * Names a new folder, or renames one.
 *
 * A dialog, as a table row has no room for the side panel's inline field
 * (FolderNameInput). It validates the name the same way.
 *
 * @see validateFolderNameClientSide()
 */
const FolderNameDialog = ({
  state,
  onClose,
}: {
  state: Extract<FolderDialogState, { mode: 'create' | 'rename' }>;
  onClose: () => void;
}) => {
  const { data: folders } = useGetFoldersQuery();
  const [name, setName] = useState(state.mode === 'rename' ? state.name : '');
  const [createFolder, created] = useCreateFolderMutation();
  const [updateFolder, updated] = useUpdateFolderMutation();
  const trimmed = name.trim();
  const validationError = trimmed ? validateFolderNameClientSide(name) : '';
  const apiError = created.error ?? updated.error;
  const isSaving = created.isLoading || updated.isLoading;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed || validationError || isSaving) {
      return;
    }
    try {
      if (state.mode === 'create') {
        await createFolder({ name: trimmed, type: state.type }).unwrap();
      } else if (trimmed !== state.name) {
        const folder = folders?.folders[state.id];
        await updateFolder({
          id: state.id,
          changes: {
            name: trimmed,
            weight: folder?.weight,
            items: folder?.items ?? [],
          },
        }).unwrap();
      }
      onClose();
    } catch {
      // The error shows under the field.
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="400px" aria-describedby={undefined}>
        <Dialog.Title size="4">
          {state.mode === 'create' ? 'New folder' : `Rename ${state.name}`}
        </Dialog.Title>
        <form onSubmit={submit}>
          <Flex direction="column" gap="2">
            <TextField.Root
              autoFocus
              aria-label="Folder name"
              placeholder="Folder name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={!!(validationError || apiError)}
            />
            {validationError && (
              <Text size="1" color="red">
                {validationError}
              </Text>
            )}
            {apiError && (
              <Text size="1" color="red">
                {parse(extractErrorMessageFromApiResponse(apiError))}
              </Text>
            )}
          </Flex>
          <Flex justify="end" gap="3" mt="4">
            <Dialog.Close>
              <Button type="button" variant="soft" color="gray">
                Cancel
              </Button>
            </Dialog.Close>
            <Button
              type="submit"
              disabled={!trimmed || !!validationError}
              loading={isSaving}
            >
              {state.mode === 'create' ? 'Create folder' : 'Rename'}
            </Button>
          </Flex>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  );
};

/**
 * Confirms deleting an empty folder.
 */
const DeleteFolderDialog = ({
  state,
  onClose,
}: {
  state: Extract<FolderDialogState, { mode: 'delete' }>;
  onClose: () => void;
}) => {
  const [deleteFolder, { isLoading }] = useDeleteFolderMutation();
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Content maxWidth="400px">
        <AlertDialog.Title size="4">Delete {state.name}?</AlertDialog.Title>
        <AlertDialog.Description size="2">
          The folder is empty. Nothing else changes.
        </AlertDialog.Description>
        <Flex justify="end" gap="3" mt="4">
          <AlertDialog.Cancel>
            <Button variant="soft" color="gray">
              Cancel
            </Button>
          </AlertDialog.Cancel>
          <Button
            color="red"
            loading={isLoading}
            onClick={async () => {
              try {
                await deleteFolder(state.id).unwrap();
              } catch {
                toast.error(`Could not delete ${state.name}. Try again.`);
              }
              onClose();
            }}
          >
            Delete folder
          </Button>
        </Flex>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
};

/**
 * Edit's Add panel in a sheet, as people who only edit pages get it.
 *
 * It is Edit's own Library, insert only, previewed as an editor: hidden items
 * are left out, and so are the links to change shared parts. "Open <page> as
 * editors" shows it on the page Build was entered from.
 *
 * @see PreviewAsEditorScope
 * @see useSeeAsEditors()
 */
export const SeeAsEditorsSheet = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const seeAsEditors = useSeeAsEditors();
  const { editReturnLabel } = useWorkspaceReturn();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content
        className={styles.sheet}
        style={{ width: 'min(360px, 100vw)' }}
        data-testid="canvas-build-see-as-editors"
      >
        <Flex justify="between" align="start" gap="3" mb="1">
          <Dialog.Title size="4" mb="0">
            What editors can add
          </Dialog.Title>
          <Dialog.Close>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              aria-label="Close"
            >
              <Cross2Icon />
            </IconButton>
          </Dialog.Close>
        </Flex>
        <Dialog.Description size="2" color="gray" mb="4">
          Edit&apos;s Add panel, as people who only edit pages see it.
        </Dialog.Description>
        {seeAsEditors && (
          <Button
            size="1"
            variant="soft"
            mb="4"
            onClick={() => {
              onOpenChange(false);
              seeAsEditors();
            }}
          >
            <EyeOpenIcon />
            Open {editReturnLabel ?? 'the page'} as editors
          </Button>
        )}
        {/* Edit's accent, as in Edit. */}
        <Theme accentColor="blue">
          <PreviewAsEditorScope.Provider value={true}>
            <ErrorBoundary>
              <Library insertOnly />
            </ErrorBoundary>
          </PreviewAsEditorScope.Provider>
        </Theme>
      </Dialog.Content>
    </Dialog.Root>
  );
};

const FolderRow = ({
  folder,
  items,
  isOpen,
  onToggle,
  onRename,
  onDelete,
  folders,
}: {
  folder: FolderInList;
  items: LibraryItem[];
  isOpen: boolean;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
  folders: FolderData | undefined;
}) => {
  // The folder's own record says whether it is empty: the listing may leave
  // out some of its items.
  const isEmpty = (folders?.folders[folder.id]?.items ?? []).length === 0;
  // Unchanged, and hiding its items only because each is hidden by default,
  // such as Drupal's System blocks.
  const isHiddenByDefault =
    folder.hiddenInEditMode == null &&
    describeFolderInEditMode(folder, items).hidden;
  return (
    <Table.Row
      align="center"
      className={styles.folderRow}
      data-folder-id={folder.id}
      onClick={(event: MouseEvent) => {
        const target = event.target as HTMLElement;
        if (
          event.currentTarget.contains(target) &&
          !target.closest(INTERACTIVE)
        ) {
          onToggle();
        }
      }}
    >
      <Table.RowHeaderCell>
        <Flex align="center" gap="2">
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${folder.name}`}
            onClick={onToggle}
          >
            {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </IconButton>
          <FolderIcon width="16" height="16" aria-hidden="true" />
          <Text size="2" weight="medium">
            {folder.name}
          </Text>
          <Text size="2" color="gray">
            {count(items.length, 'item', 'items')}
          </Text>
          {isHiddenByDefault && (
            <Badge size="1" color="gray">
              Hidden by default
            </Badge>
          )}
        </Flex>
      </Table.RowHeaderCell>
      <Table.Cell />
      <Table.Cell>
        <FolderInEditSwitch folder={folder} items={items} />
      </Table.Cell>
      <Table.Cell />
      <Table.Cell>
        {hasPermission('folders') && (
          <Flex justify="end">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <IconButton
                  size="1"
                  variant="ghost"
                  color="gray"
                  aria-label={`More for ${folder.name}`}
                >
                  <DotsHorizontalIcon />
                </IconButton>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content size="1" align="end">
                <DropdownMenu.Item onSelect={onRename}>
                  Rename…
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  color="red"
                  disabled={!isEmpty}
                  onSelect={onDelete}
                >
                  Delete…
                </DropdownMenu.Item>
                {!isEmpty && (
                  <Text as="p" size="1" color="gray" mx="3" mb="1">
                    Move its items to another folder first.
                  </Text>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Flex>
        )}
      </Table.Cell>
    </Table.Row>
  );
};

const ItemRow = ({
  kind,
  item,
  folders,
}: {
  kind: EditModeKitKind;
  item: LibraryItem;
  folders: FolderData | undefined;
}) => {
  const folder = getItemFolder(kind, item.id, folders);
  return (
    <Table.Row align="center" data-row-id={item.id}>
      <Table.RowHeaderCell>
        <Flex align="center" gap="2" className={styles.libraryItemName}>
          <span className={styles.rowIcon} aria-hidden="true">
            <ItemIcon kind={kind} item={item} />
          </span>
          <Text size="2" truncate>
            {item.name}
          </Text>
        </Flex>
      </Table.RowHeaderCell>
      <Table.Cell>
        <SourceCell kind={kind} item={item} />
      </Table.Cell>
      <Table.Cell>
        <ShownInEditSwitch kind={kind} item={item} name={item.name} />
      </Table.Cell>
      <Table.Cell>
        <FolderSelect
          item={{
            type: kind,
            itemId: item.id,
            name: item.name,
            folder: folder ? { id: folder.id, name: folder.name ?? '' } : null,
          }}
        />
      </Table.Cell>
      <Table.Cell />
    </Table.Row>
  );
};

// The group of items in no folder.
const NO_FOLDER = '';

/**
 * One kind of item, components or patterns, as a tree: each folder, then its
 * items when it is open.
 *
 * Folders start closed, unless there is only one group. While searching or
 * filtering, folders with a match start open, and those with none are left
 * out. So are folders that hold only items the listing leaves out, such as
 * disabled blocks: Edit's Add leaves them out too, and nothing in them can be
 * moved. Empty folders, such as a new one, are listed.
 */
const KindTree = ({
  kind,
  items,
  folders,
  query,
  show,
  onRenameFolder,
  onDeleteFolder,
}: {
  kind: EditModeKitKind;
  items: LibraryItem[];
  folders: FolderData | undefined;
  query: string;
  show: ShowFilter;
  onRenameFolder: (folder: FolderInList) => void;
  onDeleteFolder: (folder: FolderInList) => void;
}) => {
  const isFiltering = !!query || show !== 'all';

  const { folderEntries, topLevel } = useMemo(() => {
    const { folderComponents, topLevelComponents } = folderfyComponents(
      Object.fromEntries(items.map((item) => [item.id, item])) as Record<
        string,
        CanvasComponent
      >,
      folders,
      false,
      false,
      kind,
    );
    return {
      folderEntries: sortFolderList(folderComponents),
      topLevel: Object.values(topLevelComponents) as LibraryItem[],
    };
  }, [items, folders, kind]);

  const matches = (item: LibraryItem) => {
    if (
      query &&
      !item.name.toLowerCase().includes(query) &&
      !item.id.toLowerCase().includes(query)
    ) {
      return false;
    }
    if (show === 'all') {
      return true;
    }
    return (
      describeItemInEditMode(kind, item, folders).hidden === (show === 'hidden')
    );
  };
  const byName = (a: LibraryItem, b: LibraryItem) =>
    a.name.localeCompare(b.name);

  const groups = [
    ...folderEntries
      .map((folder) => ({
        id: folder.id,
        folder,
        all: Object.values(folder.items) as LibraryItem[],
      }))
      .filter(
        ({ id, all }) =>
          all.length > 0 || (folders?.folders[id]?.items ?? []).length === 0,
      ),
    ...(topLevel.length
      ? [{ id: NO_FOLDER, folder: null, all: topLevel }]
      : []),
  ]
    .map((group) => ({
      ...group,
      shown: group.all.filter(matches).sort(byName),
    }))
    .filter((group) => !isFiltering || group.shown.length > 0);

  const startOpen = isFiltering || groups.length === 1;
  // The folders toggled from how they start.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setToggled(new Set()), [startOpen]);
  const toggle = (id: string) =>
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  if (groups.length === 0) {
    return (
      <Text as="p" size="2" color="gray" my="4">
        {isFiltering
          ? 'Nothing matches.'
          : `There are no ${KIND_TABS[kind].toLowerCase()} yet.`}
      </Text>
    );
  }

  return (
    <Table.Root size="1" variant="surface" className={styles.table}>
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeaderCell width="34%">Name</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell width="18%">Source</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell>In Edit</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell width="16%">Folder</Table.ColumnHeaderCell>
          <Table.ColumnHeaderCell width="1%">
            <VisuallyHidden>Actions</VisuallyHidden>
          </Table.ColumnHeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {groups.map((group) => {
          const isOpen = startOpen !== toggled.has(group.id);
          return (
            <Fragment key={group.id || 'none'}>
              {group.folder ? (
                <FolderRow
                  folder={group.folder}
                  items={group.all}
                  folders={folders}
                  isOpen={isOpen}
                  onToggle={() => toggle(group.id)}
                  onRename={() => onRenameFolder(group.folder!)}
                  onDelete={() => onDeleteFolder(group.folder!)}
                />
              ) : (
                <Table.Row align="center" className={styles.folderRow}>
                  <Table.RowHeaderCell colSpan={5}>
                    <Flex align="center" gap="2">
                      <IconButton
                        size="1"
                        variant="ghost"
                        color="gray"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Collapse' : 'Expand'} items in no folder`}
                        onClick={() => toggle(group.id)}
                      >
                        {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                      </IconButton>
                      <Text size="2" weight="medium">
                        In no folder
                      </Text>
                      <Text size="2" color="gray">
                        {count(group.all.length, 'item', 'items')}
                      </Text>
                    </Flex>
                  </Table.RowHeaderCell>
                </Table.Row>
              )}
              {isOpen &&
                group.shown.map((item) => (
                  <ItemRow
                    key={item.id}
                    kind={kind}
                    item={item}
                    folders={folders}
                  />
                ))}
              {isOpen && group.folder && group.all.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={5}>
                    <Text
                      as="p"
                      size="2"
                      color="gray"
                      className={styles.libraryItemName}
                    >
                      No {KIND_TABS[kind].toLowerCase()} in this folder yet.
                    </Text>
                  </Table.Cell>
                </Table.Row>
              )}
            </Fragment>
          );
        })}
      </Table.Body>
    </Table.Root>
  );
};

/**
 * The Editors' library section, /build/library.
 *
 * A sentence sums up what editors can add. "See as editors" shows Edit's Add
 * panel in a sheet, and "New folder" adds a folder to the open tab. The tabs,
 * Components and Patterns, list the kinds the user manages, as a tree of
 * folders and items. The tab, the search and the "Show" filter are in the
 * query string (?tab=, ?q=, ?show=).
 */
export const EditorsLibrarySection = () => {
  const { kinds, folders, isLoading, isError } = useEditorsLibraryItems();
  const { searchParams, setParam } = useBuildListParams();
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [dialog, setDialog] = useState<FolderDialogState>(null);
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const showParam = searchParams.get('show');
  const show: ShowFilter =
    showParam === 'shown' || showParam === 'hidden' ? showParam : 'all';
  const tabParam = searchParams.get('tab');
  const current =
    kinds.find(({ kind }) => TAB_PARAM[kind] === tabParam) ?? kinds[0];

  const summary = useMemo(
    () =>
      summarizeEditorsLibrary(
        kinds.map(({ kind, items }) => ({
          kind,
          ...countInEditMode(kind, items, folders),
        })),
      ),
    [kinds, folders],
  );

  const header = (
    <BuildSectionHeader
      section="library"
      description="Choose what editors can add to pages. Who can use what is still set by permissions."
      action={
        kinds.length > 0 && (
          <Flex gap="2">
            {hasPermission('folders') && current && (
              <Button
                variant="outline"
                color="gray"
                onClick={() =>
                  setDialog({ mode: 'create', type: current.kind })
                }
              >
                <FolderIcon width="15" height="15" aria-hidden="true" />
                New folder
              </Button>
            )}
            <Button variant="soft" onClick={() => setIsSheetOpen(true)}>
              <EyeOpenIcon />
              See as editors
            </Button>
          </Flex>
        )
      }
    />
  );

  let body: ReactNode;
  if (kinds.length === 0) {
    body = (
      <Text as="p" size="2" color="gray">
        Choosing what editors can add needs permission to manage components or
        patterns.
      </Text>
    );
  } else if (isError) {
    body = (
      <Text as="p" size="2" color="red">
        Could not load the Library. Reload the page to try again.
      </Text>
    );
  } else if (isLoading || !current) {
    body = (
      <Flex justify="center" py="8">
        <Spinner />
      </Flex>
    );
  } else {
    body = (
      <>
        <Text as="p" size="2" mt="-3" mb="4">
          <Badge
            size="2"
            variant="soft"
            data-testid="canvas-editors-library-summary"
          >
            {summary}
          </Badge>
        </Text>
        <Tabs.Root
          value={TAB_PARAM[current.kind]}
          onValueChange={(value) => setParam('tab', value)}
        >
          <Tabs.List>
            {kinds.map(({ kind }) => (
              <Tabs.Trigger key={kind} value={TAB_PARAM[kind]}>
                {KIND_TABS[kind]}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>
        <Flex align="center" gap="2" wrap="wrap" my="3">
          <TextField.Root
            size="2"
            placeholder="Search…"
            aria-label={`Search ${KIND_TABS[current.kind].toLowerCase()}`}
            value={searchParams.get('q') ?? ''}
            onChange={(event) => setParam('q', event.target.value)}
            className={styles.search}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon />
            </TextField.Slot>
          </TextField.Root>
          <Select.Root
            size="2"
            value={show}
            onValueChange={(value) =>
              setParam('show', value === 'all' ? null : value)
            }
          >
            <Select.Trigger aria-label="Show" />
            <Select.Content>
              <Select.Item value="all">Show: All</Select.Item>
              <Select.Item value="shown">Show: Shown in Edit</Select.Item>
              <Select.Item value="hidden">Show: Hidden in Edit</Select.Item>
            </Select.Content>
          </Select.Root>
        </Flex>
        <KindTree
          key={current.kind}
          kind={current.kind}
          items={current.items}
          folders={folders}
          query={query}
          show={show}
          onRenameFolder={(folder) =>
            setDialog({ mode: 'rename', id: folder.id, name: folder.name })
          }
          onDeleteFolder={(folder) =>
            setDialog({ mode: 'delete', id: folder.id, name: folder.name })
          }
        />
      </>
    );
  }

  return (
    <Box className={styles.page} data-testid="canvas-build-section-library">
      <Box className={styles.content}>
        {header}
        {body}
      </Box>
      <SeeAsEditorsSheet open={isSheetOpen} onOpenChange={setIsSheetOpen} />
      {(dialog?.mode === 'create' || dialog?.mode === 'rename') && (
        <FolderNameDialog state={dialog} onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'delete' && (
        <DeleteFolderDialog state={dialog} onClose={() => setDialog(null)} />
      )}
    </Box>
  );
};
