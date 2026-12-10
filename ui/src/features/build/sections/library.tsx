import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import parse from 'html-react-parser';
import { Link, useNavigate } from 'react-router';
import FolderIcon from '@assets/icons/folder.svg?react';
import {
  ChevronRightIcon,
  CodeIcon,
  Component1Icon,
  CursorTextIcon,
  EyeOpenIcon,
  FileTextIcon,
  LockClosedIcon,
  Pencil1Icon,
  PlusIcon,
  SectionIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Flex,
  IconButton,
  Link as RadixLink,
  Skeleton,
  Strong,
  Table,
  Tabs,
  Text,
  TextField,
  Theme,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import FormDialog, { DialogField } from '@/components/Dialog';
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
import {
  SEE_AS_EDITORS_TOOLTIP,
  useSeeAsEditors,
} from '@/components/sidePanel/LibraryPreviewAsEditor';
import {
  BuildEmptyState,
  BuildSearchField,
  BuildSectionHeader,
  FilterSelect,
  INTERACTIVE,
  LoadError,
  NoMatch,
  TruncatedText,
  useBuildListParams,
} from '@/features/build/BuildSectionPage';
import BuildSheet from '@/features/build/BuildSheet';
import {
  canChooseEditModeKit,
  countInEditMode,
  describeItemInEditMode,
  getItemFolder,
  summarizeEditorsLibrary,
} from '@/features/build/editModeKit';
import {
  describeUsageDetail,
  NO_FOLDER_LABEL,
  useMoveToFolderAction,
} from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import {
  getCodeComponentEditorPath,
  getCodeComponentItemPath,
} from '@/features/build/sections/components';
import { getPatternItemPath } from '@/features/build/sections/patterns';
import { useBuildSectionAccess } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import {
  buildToast,
  buildToastError,
  toastWithUndo,
} from '@/features/build/toast';
import { count } from '@/features/build/usage';
import WhereUsedSheet from '@/features/build/WhereUsedSheet';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import usePatternActions from '@/features/pattern/usePatternActions';
import { setLibraryTab } from '@/features/ui/primaryPanelSlice';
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
  useGetComponentUsageDetailsQuery,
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
import type { BuildItemAction } from '@/features/build/itemActions';
import type { ComponentUsageResult } from '@/features/build/useComponentUsages';
import type { CanvasComponent, FolderInList } from '@/types/Component';
import type { Pattern } from '@/types/Pattern';

import styles from '../BuildSection.module.css';

/**
 * Build's Editors' library section, /build/library: what editors can add.
 *
 * Builders choose which components and patterns Edit's Add offers, folder by
 * folder, and item by item where an item differs from its folder. Each change
 * saves at once, with a toast and Undo. An item's "⋯" has Build's other
 * lists' actions: Edit code or Edit layout, Where it's used, Move to folder.
 * It uses the same mutations and cache as the Patterns section and Edit's
 * Library, so they always agree, and the navigation's count ("14 of 37")
 * follows.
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
    // Loads again what failed to load.
    refetch: () => {
      [components, patterns, folders].forEach(
        (query) => query.error && void query.refetch(),
      );
    },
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
 * The navigation entry's count, e.g. 14 shown of 37: the components editors
 * can add, or the patterns for users who only manage patterns.
 */
export const useEditorsLibraryNavCount = ({ skip = false } = {}):
  { shown: number; total: number } | undefined => {
  const { counts, isLoading } = useEditorsLibraryCounts({ skip });
  if (skip || isLoading || counts.length === 0) {
    return undefined;
  }
  const [{ shown, total }] = counts;
  return { shown, total };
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
 * Returns an item's page in Build, if it has one: patterns and code
 * components do.
 */
const getItemPath = (kind: EditModeKitKind, item: LibraryItem) => {
  if (kind === 'pattern') {
    return getPatternItemPath(item.id);
  }
  const { source } = item as CanvasComponent;
  return source === 'Code component' && item.id.startsWith('js.')
    ? getCodeComponentItemPath(item.id.slice(3))
    : null;
};

/**
 * Returns a code component's machine name, or null for other components.
 */
const getCodeComponentName = (kind: EditModeKitKind, item: LibraryItem) =>
  kind === 'component' &&
  (item as CanvasComponent).source === 'Code component' &&
  item.id.startsWith('js.')
    ? item.id.slice(3)
    : null;

/**
 * An item that "Where it's used" is open for, with the "⋯" button that
 * opened it.
 */
interface UsageTarget {
  kind: EditModeKitKind;
  item: LibraryItem;
  trigger: HTMLElement | null;
}

/**
 * Returns a function that lists an item row's "⋯" actions, as Build's other
 * lists do: Edit code (code components) or Edit layout (patterns), and
 * Where it's used (components), then Move to folder. Its name opens its
 * page, so there is no Overview.
 *
 * Patterns have no "Where it's used": pages keep their own copy.
 *
 * @param onShowUsage
 *   Opens "Where it's used" for an item.
 */
const useLibraryItemActions = (onShowUsage: (target: UsageTarget) => void) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const patternActions = usePatternActions();
  const moveToFolderAction = useMoveToFolderAction();
  return (
    kind: EditModeKitKind,
    item: LibraryItem,
    folder: { id: string; name: string } | null,
    // Where it is used, once its menu asked for it.
    usage?: ComponentUsageResult,
  ): BuildItemAction[] => {
    const actions: BuildItemAction[] = [];
    const codeComponent = getCodeComponentName(kind, item);
    if (codeComponent && isPermitted('components')) {
      actions.push({
        id: 'edit',
        label: 'Edit code',
        icon: <CodeIcon />,
        group: 'go',
        onSelect: () =>
          navigate(withFrom(getCodeComponentEditorPath(codeComponent), from)),
      });
    }
    if (kind === 'pattern' && isPermitted('patterns')) {
      actions.push({
        id: 'edit',
        label: 'Edit layout',
        icon: <Pencil1Icon />,
        group: 'go',
        onSelect: () => patternActions.edit(item as Pattern),
      });
    }
    if (kind === 'component') {
      actions.push({
        id: 'usage',
        label: "Where it's used",
        icon: <FileTextIcon />,
        group: 'go',
        detail: describeUsageDetail(usage),
        onSelect: (trigger) => onShowUsage({ kind, item, trigger }),
      });
    }
    return [
      ...actions,
      ...moveToFolderAction({
        type: kind,
        itemId: item.id,
        name: item.name,
        folder,
      }),
    ];
  };
};

/**
 * "Where it's used" for a component, in a sheet. Its usage is fetched once
 * it opens.
 */
const LibraryUsageSheet = ({
  target,
  open,
  onOpenChange,
}: {
  target: UsageTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const { from } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const {
    data: usage,
    isFetching,
    isError,
    refetch,
  } = useGetComponentUsageDetailsQuery(target?.item.id ?? '', {
    skip: !target || !open,
  });
  if (!target) {
    return null;
  }
  const { kind, item, trigger } = target;
  const path = getItemPath(kind, item);
  return (
    <WhereUsedSheet
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={trigger}
      name={item.name}
      itemPath={
        path && isPermitted(kind === 'pattern' ? 'patterns' : 'components')
          ? withFrom(path, from)
          : undefined
      }
      usage={usage}
      isLoading={isFetching}
      isError={isError}
      onRetry={() => void refetch()}
    />
  );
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
 * What provides an item: "Code component", or a module or theme, locked.
 *
 * A locked source says why in a tooltip, over the lock and the name only,
 * and to screen readers in the same text: "Blocks. Provided by…".
 */
const SourceCell = ({ item }: { item: LibraryItem }) => {
  const { source } = item as CanvasComponent;
  if (source === 'Code component') {
    return <Text size="2">{source}</Text>;
  }
  return (
    <Tooltip content={LOCKED_SOURCE}>
      <Flex
        display="inline-flex"
        align="center"
        gap="1"
        minWidth="0"
        maxWidth="100%"
      >
        <LockClosedIcon
          width="12"
          height="12"
          color="var(--gray-10)"
          aria-hidden="true"
        />
        <Text size="2" color="gray" truncate>
          {source}
          <VisuallyHidden>. {LOCKED_SOURCE}</VisuallyHidden>
        </Text>
      </Flex>
    </Tooltip>
  );
};

const LOCKED_SOURCE =
  "Provided by a module or theme. It can't be changed in Canvas.";

type FolderDialogState =
  | { mode: 'create'; type: EditModeKitKind }
  | { mode: 'rename'; id: string; name: string }
  | { mode: 'delete'; id: string; name: string }
  | null;

/**
 * Returns a function that renames a folder, as the folders are when it is
 * called: an Undo clicked after a move keeps it.
 */
const useRenameFolder = () => {
  const { data: folders } = useGetFoldersQuery();
  const latestFolders = useRef(folders);
  useEffect(() => {
    latestFolders.current = folders;
  }, [folders]);
  const [updateFolder, result] = useUpdateFolderMutation();
  const rename = useCallback(
    (id: string, name: string) => {
      const folder = latestFolders.current?.folders[id];
      return updateFolder({
        id,
        changes: {
          name,
          weight: folder?.weight,
          items: folder?.items ?? [],
        },
      }).unwrap();
    },
    [updateFolder],
  );
  return [rename, result] as const;
};

/**
 * Names a new folder, or renames one, in the dialog Build's other Rename…
 * dialogs use.
 *
 * It validates the name as the side panel's inline field (FolderNameInput)
 * does. Enter saves.
 *
 * @see validateFolderNameClientSide()
 */
const FolderNameDialog = ({
  state,
  onClose,
  onSaved,
}: {
  state: Extract<FolderDialogState, { mode: 'create' | 'rename' }>;
  onClose: () => void;
  // Gets the folder's new name, once saved, and a new folder's id.
  onSaved: (name: string, id?: string) => void;
}) => {
  const fieldId = useId();
  const [name, setName] = useState(state.mode === 'rename' ? state.name : '');
  const [createFolder, created] = useCreateFolderMutation();
  const [renameFolder, updated] = useRenameFolder();
  const trimmed = name.trim();
  const validationError = trimmed ? validateFolderNameClientSide(name) : '';
  const apiError = created.error ?? updated.error;
  const isSaving = created.isLoading || updated.isLoading;
  const isUnchanged = state.mode === 'rename' && trimmed === state.name;

  const submit = async () => {
    if (!trimmed || validationError || isSaving) {
      return;
    }
    try {
      let id: string | undefined;
      if (state.mode === 'create') {
        const folder = await createFolder({
          name: trimmed,
          type: state.type,
        }).unwrap();
        id = folder?.id;
      } else if (!isUnchanged) {
        await renameFolder(state.id, trimmed);
      }
      onClose();
      onSaved(trimmed, id);
    } catch {
      // The error shows under the field.
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={state.mode === 'create' ? 'New folder' : 'Rename folder'}
      description={
        state.mode === 'create'
          ? `Folders group ${state.type === 'pattern' ? 'patterns' : 'components'} in Edit's Add panel.`
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: state.mode === 'create' ? 'Create' : 'Rename',
        onConfirm: () => void submit(),
        isConfirmDisabled: !trimmed || !!validationError || isUnchanged,
        isConfirmLoading: isSaving,
      }}
    >
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit();
        }}
      >
        <DialogField
          label="Name"
          htmlFor={fieldId}
          error={
            validationError ||
            (apiError && parse(extractErrorMessageFromApiResponse(apiError)))
          }
        >
          <TextField.Root
            id={fieldId}
            size="1"
            autoFocus
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            // The current name is selected, to type over.
            onFocus={(event) => event.currentTarget.select()}
            aria-invalid={!!(validationError || apiError)}
          />
        </DialogField>
      </form>
    </FormDialog>
  );
};

/**
 * Confirms deleting a folder. Only an empty folder can be deleted: its "⋯"
 * says so otherwise.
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
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Delete folder"
      description={
        <>
          <Strong>{state.name}</Strong> will be deleted. It's empty, so nothing
          else changes.
        </>
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: 'Delete',
        isDanger: true,
        isConfirmLoading: isLoading,
        onConfirm: async () => {
          try {
            await deleteFolder(state.id).unwrap();
            buildToast(`${state.name} folder deleted`);
          } catch {
            buildToastError(
              `Couldn't delete the ${state.name} folder. Try again.`,
            );
          }
          onClose();
        },
      }}
    />
  );
};

/**
 * Edit's Add panel in a sheet, as people who only edit pages get it, as
 * wide as Edit's side panel.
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
    <BuildSheet
      open={open}
      onOpenChange={onOpenChange}
      title="See as editors"
      description="The Add panel, as people who only edit pages see it."
      width={360}
      padded
      testId="canvas-build-see-as-editors"
      footer={
        seeAsEditors && (
          <Button
            size="2"
            variant="soft"
            className={styles.sheetFooterButton}
            onClick={() => {
              onOpenChange(false);
              seeAsEditors();
            }}
          >
            <EyeOpenIcon />
            Open {editReturnLabel ?? 'the page'} as editors
          </Button>
        )
      }
    >
      {/* Edit's accent, as in Edit. */}
      <Theme accentColor="blue">
        <PreviewAsEditorScope.Provider value={true}>
          <ErrorBoundary>
            <Library />
          </ErrorBoundary>
        </PreviewAsEditorScope.Provider>
      </Theme>
    </BuildSheet>
  );
};

/**
 * A folder row's chevron, in a slot of its own: it turns as the folder opens
 * and closes.
 */
const TreeToggle = ({
  isOpen,
  label,
  onToggle,
}: {
  isOpen: boolean;
  // What it opens, e.g. "Menus".
  label: string;
  onToggle: () => void;
}) => (
  <span className={styles.treeToggle}>
    <IconButton
      size="1"
      variant="ghost"
      color="gray"
      aria-expanded={isOpen}
      aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${label}`}
      onClick={onToggle}
    >
      <ChevronRightIcon
        className={clsx(styles.treeChevron, isOpen && styles.isOpen)}
      />
    </IconButton>
  </span>
);

/**
 * A group's row: its chevron, a folder icon and its name. A click anywhere
 * but on a control opens or closes it.
 *
 * On the Components tab, the name also takes the Source column, which a
 * folder has none of, before it ends in "…".
 */
const GroupRow = ({
  isOpen,
  onToggle,
  name,
  toggleLabel,
  icon,
  isQuietIcon = false,
  note,
  cells,
  folderId,
  nameColSpan = 1,
  isRevealed = false,
}: {
  isOpen: boolean;
  onToggle: () => void;
  name: string;
  toggleLabel: string;
  // The folder icon.
  icon: ReactNode;
  // Whether the icon is quieter, for the items in no folder.
  isQuietIcon?: boolean;
  // Quiet text after the name, e.g. "Empty".
  note?: string;
  // The row's other cells.
  cells: ReactNode;
  folderId?: string;
  // How many columns the name takes.
  nameColSpan?: number;
  // Whether it was just created: it lights up briefly.
  isRevealed?: boolean;
}) => (
  <Table.Row
    align="center"
    className={clsx(styles.folderRow, isRevealed && styles.revealedRow)}
    data-folder-id={folderId}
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
    <Table.RowHeaderCell colSpan={nameColSpan}>
      <Flex align="center" gap="2" wrap="nowrap" minWidth="0">
        <TreeToggle isOpen={isOpen} label={toggleLabel} onToggle={onToggle} />
        <span
          className={clsx(
            styles.treeFolderIcon,
            isQuietIcon && styles.treeFolderIconQuiet,
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
        <TruncatedText size="2" weight="medium">
          {name}
        </TruncatedText>
        {note && (
          <Text size="1" color="gray" wrap="nowrap">
            {note}
          </Text>
        )}
      </Flex>
    </Table.RowHeaderCell>
    {cells}
  </Table.Row>
);

/**
 * How many of the items in no folder Edit offers, where a folder row has its
 * switch and count: the count only, as each item has its own setting. It
 * lines up with the folders' counts.
 */
const NoFolderInEdit = ({
  kind,
  items,
  folders,
}: {
  kind: EditModeKitKind;
  items: LibraryItem[];
  folders: FolderData | undefined;
}) => {
  const { shown, total } = countInEditMode(kind, items, folders);
  return (
    <Flex align="center" gap="2" minWidth="0">
      <span className={styles.switchSpace} aria-hidden="true" />
      <Text size="2" color="gray" wrap="nowrap">
        {shown} of {total} shown
      </Text>
    </Flex>
  );
};

const FolderRow = ({
  kind,
  folder,
  items,
  isOpen,
  onToggle,
  onRename,
  onDelete,
  folders,
  isRevealed,
}: {
  kind: EditModeKitKind;
  folder: FolderInList;
  items: LibraryItem[];
  isOpen: boolean;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
  folders: FolderData | undefined;
  isRevealed?: boolean;
}) => {
  // The folder's own record says whether it is empty: the listing may leave
  // out some of its items.
  const isEmpty = (folders?.folders[folder.id]?.items ?? []).length === 0;
  return (
    <GroupRow
      isOpen={isOpen}
      onToggle={onToggle}
      name={folder.name}
      toggleLabel={folder.name}
      icon={<FolderIcon />}
      note={isEmpty ? 'Empty' : undefined}
      folderId={folder.id}
      isRevealed={isRevealed}
      nameColSpan={kind === 'component' ? 2 : 1}
      cells={
        <>
          <Table.Cell>
            <FolderInEditSwitch folder={folder} items={items} />
          </Table.Cell>
          <Table.Cell>
            {hasPermission('folders') && (
              <Flex justify="end">
                <ItemActionsMenu
                  trigger="row"
                  label={folder.name}
                  actions={[
                    {
                      id: 'rename',
                      label: 'Rename…',
                      icon: <CursorTextIcon />,
                      group: 'manage',
                      onSelect: onRename,
                    },
                    {
                      id: 'delete',
                      label: 'Delete…',
                      icon: <TrashIcon />,
                      group: 'danger',
                      disabled: !isEmpty,
                      reason: isEmpty
                        ? undefined
                        : 'Move its items to another folder first.',
                      onSelect: onDelete,
                    },
                  ]}
                />
              </Flex>
            )}
          </Table.Cell>
        </>
      }
    />
  );
};

const ItemRow = ({
  kind,
  item,
  folders,
  onShowUsage,
}: {
  kind: EditModeKitKind;
  item: LibraryItem;
  folders: FolderData | undefined;
  onShowUsage: (target: UsageTarget) => void;
}) => {
  const { from } = useWorkspaceReturn();
  const isPermitted = useBuildSectionAccess();
  const itemActions = useLibraryItemActions(onShowUsage);
  const folder = getItemFolder(kind, item.id, folders);
  // A component's usage loads as its menu opens, for "Where it's used" to
  // say it, as the other lists' menus do. It stays cached for the sheet.
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const usageQuery = useGetComponentUsageDetailsQuery(item.id, {
    skip: kind !== 'component' || !isMenuOpen,
  });
  let usage: ComponentUsageResult = { status: 'loading' };
  if (usageQuery.isSuccess) {
    usage = { status: 'done', usage: usageQuery.data ?? null };
  } else if (usageQuery.isError) {
    usage = { status: 'error' };
  }
  const path = getItemPath(kind, item);
  const name =
    path && isPermitted(kind === 'pattern' ? 'patterns' : 'components') ? (
      <RadixLink
        asChild
        size="2"
        color="gray"
        highContrast
        underline="hover"
        className={styles.treeItemLink}
      >
        <Link to={withFrom(path, from)}>{item.name}</Link>
      </RadixLink>
    ) : (
      item.name
    );
  return (
    <Table.Row align="center" data-row-id={item.id} className={styles.treeItem}>
      <Table.RowHeaderCell>
        <Flex
          align="center"
          gap="2"
          wrap="nowrap"
          minWidth="0"
          className={styles.treeIndent}
        >
          <span className={styles.rowIcon} aria-hidden="true">
            <ItemIcon kind={kind} item={item} />
          </span>
          <TruncatedText size="2" tooltip={item.name}>
            {name}
          </TruncatedText>
        </Flex>
      </Table.RowHeaderCell>
      {kind === 'component' && (
        <Table.Cell>
          <SourceCell item={item} />
        </Table.Cell>
      )}
      <Table.Cell>
        <ShownInEditSwitch kind={kind} item={item} name={item.name} />
      </Table.Cell>
      <Table.Cell>
        <Flex justify="end">
          <ItemActionsMenu
            trigger="row"
            label={item.name}
            onOpenChange={setIsMenuOpen}
            actions={itemActions(
              kind,
              item,
              folder ? { id: folder.id, name: folder.name ?? '' } : null,
              usage,
            )}
          />
        </Flex>
      </Table.Cell>
    </Table.Row>
  );
};

// The group of items in no folder.
const NO_FOLDER = '';

/**
 * Whether an item matches the search (its name or id) and the Show filter.
 */
const matchesFilters = (
  kind: EditModeKitKind,
  item: LibraryItem,
  folders: FolderData | undefined,
  query: string,
  show: ShowFilter,
) => {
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

// How many rows a loading tree shows.
const SKELETON_ROWS = 4;

/**
 * One kind of item, components or patterns, as a tree: each folder, then its
 * items when it is open. An item's icon starts where its folder's name does.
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
  onShowUsage,
  revealFolderId = null,
  onRevealed,
  isLoading = false,
}: {
  kind: EditModeKitKind;
  items: LibraryItem[];
  folders: FolderData | undefined;
  query: string;
  show: ShowFilter;
  onRenameFolder: (folder: FolderInList) => void;
  onDeleteFolder: (folder: FolderInList) => void;
  onShowUsage: (target: UsageTarget) => void;
  // A folder just created: once listed, it opens, scrolls into view, takes
  // focus on its chevron and lights up briefly.
  revealFolderId?: string | null;
  onRevealed?: () => void;
  // Whether the items are loading: the table shows, with rows of bars, so
  // nothing moves when they arrive.
  isLoading?: boolean;
}) => {
  const isFiltering = !!query || show !== 'all';
  const noun = KIND_TABS[kind].toLowerCase();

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

  const matches = (item: LibraryItem) =>
    matchesFilters(kind, item, folders, query, show);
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

  // A new folder, once listed: open it, and show where it is.
  const tableRef = useRef<HTMLTableElement>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const isRevealListed =
    !!revealFolderId && groups.some((group) => group.id === revealFolderId);
  useEffect(() => {
    if (!revealFolderId || !isRevealListed) {
      return;
    }
    setToggled((current) => {
      const next = new Set(current);
      // Open, whether folders start open or closed.
      if (startOpen) {
        next.delete(revealFolderId);
      } else {
        next.add(revealFolderId);
      }
      return next;
    });
    setRevealedId(revealFolderId);
    const frame = window.requestAnimationFrame(() => {
      const row = Array.from(
        tableRef.current?.querySelectorAll<HTMLElement>('[data-folder-id]') ??
          [],
      ).find((element) => element.dataset.folderId === revealFolderId);
      row?.scrollIntoView?.({ block: 'nearest' });
      row?.querySelector<HTMLElement>('button[aria-expanded]')?.focus();
      onRevealed?.();
    });
    return () => window.cancelAnimationFrame(frame);
    // Once per folder to reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealFolderId, isRevealListed]);
  // It lights up for a moment.
  useEffect(() => {
    if (!revealedId) {
      return;
    }
    const timer = window.setTimeout(() => setRevealedId(null), 2000);
    return () => window.clearTimeout(timer);
  }, [revealedId]);

  const columnCount = kind === 'component' ? 4 : 3;
  // The table's columns. Code components and blocks say what provides them;
  // every pattern is made in Canvas.
  const header = (
    <Table.Header>
      <Table.Row>
        {/* Patterns have no Source: their name takes its width, so Shown in
            Edit stays in place between the tabs. */}
        <Table.ColumnHeaderCell width={kind === 'component' ? '42%' : '62%'}>
          Name
        </Table.ColumnHeaderCell>
        {kind === 'component' && (
          <Table.ColumnHeaderCell width="20%">Source</Table.ColumnHeaderCell>
        )}
        <Table.ColumnHeaderCell>Shown in Edit</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell width="48px">
          <VisuallyHidden>Actions</VisuallyHidden>
        </Table.ColumnHeaderCell>
      </Table.Row>
    </Table.Header>
  );

  if (isLoading) {
    return (
      <Table.Root
        size="1"
        variant="surface"
        className={clsx(styles.table, styles.fixedTable, styles.tree)}
        aria-busy="true"
      >
        {header}
        <Table.Body>
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <Table.Row key={index} align="center">
              <Table.Cell>
                <Flex align="center" gap="2">
                  <span className={styles.treeToggle} />
                  <Skeleton width="16px" height="16px" />
                  <Skeleton width="160px" height="12px" />
                </Flex>
              </Table.Cell>
              {kind === 'component' && (
                <Table.Cell>
                  <Skeleton width="80px" height="12px" />
                </Table.Cell>
              )}
              <Table.Cell>
                <Skeleton width="120px" height="12px" />
              </Table.Cell>
              <Table.Cell />
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    );
  }

  if (groups.length === 0 && !isFiltering) {
    return (
      <BuildEmptyState
        icon={kind === 'pattern' ? <SectionIcon /> : <Component1Icon />}
        title={`No ${noun} yet`}
        description={
          kind === 'pattern'
            ? 'Save part of a page as a pattern in Edit, and it shows here.'
            : 'Components from code, modules and themes show here.'
        }
      />
    );
  }

  return (
    <Table.Root
      ref={tableRef}
      size="1"
      variant="surface"
      className={clsx(styles.table, styles.fixedTable, styles.tree)}
    >
      <VisuallyHidden asChild>
        <caption>{KIND_TABS[kind]} editors can add</caption>
      </VisuallyHidden>
      {header}
      <Table.Body>
        {groups.length === 0 && (
          <Table.Row>
            <Table.Cell colSpan={columnCount}>
              <NoMatch itemNoun={noun} />
            </Table.Cell>
          </Table.Row>
        )}
        {groups.map((group) => {
          const isOpen = startOpen !== toggled.has(group.id);
          return (
            <Fragment key={group.id || 'none'}>
              {group.folder ? (
                <FolderRow
                  kind={kind}
                  folder={group.folder}
                  items={group.all}
                  folders={folders}
                  isOpen={isOpen}
                  onToggle={() => toggle(group.id)}
                  onRename={() => onRenameFolder(group.folder!)}
                  onDelete={() => onDeleteFolder(group.folder!)}
                  isRevealed={revealedId === group.id}
                />
              ) : (
                <GroupRow
                  isOpen={isOpen}
                  onToggle={() => toggle(group.id)}
                  name={NO_FOLDER_LABEL}
                  toggleLabel={`${noun} in no folder`}
                  icon={<FolderIcon />}
                  isQuietIcon
                  nameColSpan={kind === 'component' ? 2 : 1}
                  cells={
                    <>
                      <Table.Cell>
                        <NoFolderInEdit
                          kind={kind}
                          items={group.all}
                          folders={folders}
                        />
                      </Table.Cell>
                      <Table.Cell />
                    </>
                  }
                />
              )}
              {isOpen &&
                group.shown.map((item) => (
                  <ItemRow
                    key={item.id}
                    kind={kind}
                    item={item}
                    folders={folders}
                    onShowUsage={onShowUsage}
                  />
                ))}
              {isOpen && group.folder && group.all.length === 0 && (
                <Table.Row className={styles.treeItem}>
                  <Table.Cell colSpan={columnCount}>
                    <Text
                      as="p"
                      size="2"
                      color="gray"
                      className={styles.treeIndent}
                    >
                      {/* Its row already says "Empty". */}
                      {hasPermission('folders')
                        ? `Use Move to folder on any ${kind} to add it here.`
                        : `No ${noun} here yet.`}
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
 * "See as editors" shows Edit's Add panel in a sheet. The tabs, Components
 * and Patterns, list the kinds the user manages, each with how many editors
 * can add ("14 of 18"), as a tree of folders and items; a hidden live region
 * sums it up for screen readers. The toolbar has the search and the "Show"
 * filter. "New folder", in the header after "See as editors", adds a folder
 * to the open tab, as other sections' create actions do. The tab, the
 * search and the filter are in the query string (?tab=, ?q=, ?show=).
 */
export const EditorsLibrarySection = () => {
  const { kinds, folders, isLoading, isError, refetch } =
    useEditorsLibraryItems();
  const dispatch = useAppDispatch();
  const { searchParams, setParam } = useBuildListParams();
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [dialog, setDialog] = useState<FolderDialogState>(null);
  // "Where it's used": kept while the sheet slides out.
  const [usageTarget, setUsageTarget] = useState<UsageTarget | null>(null);
  const [isUsageOpen, setIsUsageOpen] = useState(false);
  // A folder just created, to reveal in the tree.
  const [revealFolderId, setRevealFolderId] = useState<string | null>(null);
  // Renames a folder back, from the toast after a rename.
  const [renameFolder] = useRenameFolder();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const showParam = searchParams.get('show');
  const show: ShowFilter =
    showParam === 'shown' || showParam === 'hidden' ? showParam : 'all';
  const tabParam = searchParams.get('tab');
  const current =
    kinds.find(({ kind }) => TAB_PARAM[kind] === tabParam) ?? kinds[0];

  const counts = useMemo(
    () =>
      kinds.map(({ kind, items }) => ({
        kind,
        ...countInEditMode(kind, items, folders),
      })),
    [kinds, folders],
  );
  const isFiltering = !!query || show !== 'all';
  const matched = current
    ? current.items.filter((item) =>
        matchesFilters(current.kind, item, folders, query, show),
      ).length
    : 0;

  const header = (
    <BuildSectionHeader
      section="library"
      description="Choose what editors can add to pages. Who can use what is still set by permissions."
      action={
        kinds.length > 0 && (
          <Flex gap="2">
            <Tooltip content={SEE_AS_EDITORS_TOOLTIP}>
              <Button
                variant="soft"
                color="gray"
                onClick={() => {
                  // The sheet opens on the tab the page is on.
                  if (current) {
                    dispatch(setLibraryTab(TAB_PARAM[current.kind]));
                  }
                  setIsSheetOpen(true);
                }}
              >
                <EyeOpenIcon />
                See as editors
              </Button>
            </Tooltip>
            {/* As other sections' create actions: it adds a folder to the
                open tab. */}
            {current && hasPermission('folders') && (
              <Button
                disabled={isLoading}
                onClick={() =>
                  setDialog({ mode: 'create', type: current.kind })
                }
              >
                <PlusIcon aria-hidden="true" />
                New folder
              </Button>
            )}
          </Flex>
        )
      }
    />
  );

  let body: ReactNode;
  if (kinds.length === 0) {
    body = (
      <BuildEmptyState
        icon={<LockClosedIcon />}
        title="You can't change what editors can add"
        description="Ask a site administrator for permission to manage components or patterns."
      />
    );
  } else if (current) {
    const noun = KIND_TABS[current.kind].toLowerCase();
    body = (
      <>
        {/* Read out as switches change what editors can add. */}
        <VisuallyHidden
          role="status"
          aria-live="polite"
          data-testid="canvas-editors-library-summary"
        >
          {isLoading || isError ? '' : summarizeEditorsLibrary(counts)}
        </VisuallyHidden>
        <Tabs.Root
          value={TAB_PARAM[current.kind]}
          onValueChange={(value) => setParam('tab', value)}
        >
          <Tabs.List size="2">
            {counts.map(({ kind, shown, total }) => (
              <Tabs.Trigger key={kind} value={TAB_PARAM[kind]}>
                {KIND_TABS[kind]}
                {/* Nothing to count after an error. */}
                {!isError && (
                  <Skeleton loading={isLoading}>
                    <Text
                      size="1"
                      color="gray"
                      ml="2"
                      className={styles.tabCount}
                    >
                      {isLoading ? '00 of 00' : `${shown} of ${total}`}
                    </Text>
                  </Skeleton>
                )}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value={TAB_PARAM[current.kind]}>
            {/* After an error, the tabs stay, and the error takes the
                toolbar's and the tree's place, as in Build's other lists. */}
            {isError ? (
              <Box mt="3">
                <LoadError
                  message={`Couldn't load ${noun}.`}
                  onRetry={refetch}
                />
              </Box>
            ) : (
              <>
                {/* Disabled while the items load. */}
                <Flex asChild align="center" gap="2" mt="3" mb="3">
                  <fieldset
                    disabled={isLoading}
                    aria-label="Filters"
                    className={styles.toolbar}
                  >
                    <BuildSearchField
                      label={`Search ${noun}`}
                      disabled={isLoading}
                    />
                    <FilterSelect
                      label="Show"
                      value={show === 'all' ? null : show}
                      options={[
                        { value: 'shown', label: 'In Edit' },
                        { value: 'hidden', label: 'Hidden in Edit' },
                      ]}
                      allLabel={`All ${noun}`}
                      onChange={(value) => setParam('show', value)}
                    />
                    {/* How many match, while searching or filtering. Mounted
                    while empty too, so it is announced as it changes. */}
                    <Text
                      size="1"
                      color="gray"
                      role="status"
                      className={styles.shown}
                    >
                      {!isLoading &&
                        isFiltering &&
                        count(matched, 'match', 'matches')}
                    </Text>
                  </fieldset>
                </Flex>
                <KindTree
                  key={current.kind}
                  kind={current.kind}
                  items={current.items}
                  folders={folders}
                  query={query}
                  show={show}
                  isLoading={isLoading}
                  onRenameFolder={(folder) =>
                    setDialog({
                      mode: 'rename',
                      id: folder.id,
                      name: folder.name,
                    })
                  }
                  onDeleteFolder={(folder) =>
                    setDialog({
                      mode: 'delete',
                      id: folder.id,
                      name: folder.name,
                    })
                  }
                  onShowUsage={(target) => {
                    setUsageTarget(target);
                    setIsUsageOpen(true);
                  }}
                  revealFolderId={revealFolderId}
                  onRevealed={() => setRevealFolderId(null)}
                />
              </>
            )}
          </Tabs.Content>
        </Tabs.Root>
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
      <LibraryUsageSheet
        target={usageTarget}
        open={isUsageOpen}
        onOpenChange={setIsUsageOpen}
      />
      {(dialog?.mode === 'create' || dialog?.mode === 'rename') && (
        <FolderNameDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={(name, newId) => {
            if (dialog.mode === 'create') {
              buildToast(`${name} folder created`);
              setRevealFolderId(newId ?? null);
              return;
            }
            const { id, name: previous } = dialog;
            toastWithUndo(
              `Folder renamed to ${name}`,
              () =>
                void renameFolder(id, previous).catch(() =>
                  buildToastError(
                    `Couldn't rename the ${name} folder back. Try again.`,
                  ),
                ),
            );
          }}
        />
      )}
      {dialog?.mode === 'delete' && (
        <DeleteFolderDialog state={dialog} onClose={() => setDialog(null)} />
      )}
    </Box>
  );
};
