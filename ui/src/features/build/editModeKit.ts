import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

import { canBuild } from '@/hooks/useWorkspaceMode';
import {
  useGetFoldersQuery,
  useSetComponentHiddenInEditModeMutation,
  useSetFolderHiddenInEditModeMutation,
} from '@/services/componentAndLayout';
import { useSetPatternHiddenInEditModeMutation } from '@/services/patterns';
import { hasPermission } from '@/utils/permissions';

import type { FolderData } from '@/components/list/FolderList';
import type {
  EditModeVisibility,
  FolderInList,
  FolderType,
} from '@/types/Component';

import toastStyles from './BuildToast.module.css';

/**
 * The Edit-mode kit: which components and patterns editors can add.
 *
 * Site builders choose it in Build's Editors' library, folder by folder, and
 * item by item where an item differs from its folder. An item's visibility
 * resolves from its own setting, then its folder's, then its source's
 * default: Drupal's "System" blocks are hidden by default, and page template
 * components and the "Page content" marker are never offered on pages. So a
 * site that was never set up already offers a sensible kit.
 *
 * Build's Editors' library section sums it up, and its navigation entry
 * counts it ("14 of 37"). Edit's Library ("Add") and the Edit home's "Start
 * from a pattern" leave hidden items out for everyone, builders included, so
 * Edit shows exactly what editors get.
 * Users who may administer components but can't reach Build choose the kit in
 * Edit's Library instead, where hidden items then stay listed and marked.
 *
 * @see choosesEditModeKitInEdit()
 * @see resolveEditModeVisibility()
 *
 * It only guides the UI: the server keeps listing and accepting hidden items.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
 */

export type EditModeKitKind = 'component' | 'pattern';

export const HIDE_IN_EDIT_MODE = 'Hide in Edit mode';
export const SHOW_IN_EDIT_MODE = 'Show in Edit mode';
export const HIDDEN_IN_EDIT_MODE = 'Hidden in Edit mode';
export const NEVER_IN_EDIT_MODE = 'Only in page templates';
export const OVERRIDES_FOLDER = 'Overrides folder';
export const OVERRIDES_DEFAULT = 'Overrides default';

// The permission that manages each kind of item.
const PERMISSIONS: Record<EditModeKitKind, string> = {
  component: 'components',
  pattern: 'patterns',
};

export interface EditModeKitItem {
  id: string;
  hiddenInEditMode?: boolean | null;
  editModeVisibility?: EditModeVisibility;
}

/**
 * Whether the current user may choose if items of a kind are offered in Edit.
 */
export const canChooseEditModeKit = (kind: EditModeKitKind): boolean =>
  hasPermission(PERMISSIONS[kind]);

/**
 * Whether the current user may choose if a folder's items are offered in Edit.
 *
 * Like any other change to a folder, this needs the folders permission.
 */
export const canChooseFolderInEditMode = (): boolean =>
  hasPermission('folders');

/**
 * Whether the current user chooses the Edit-mode kit in Edit's Library.
 *
 * True for users who may administer components but can't reach Build, where
 * the kit is chosen otherwise. Each toggle still follows
 * canChooseEditModeKit() or canChooseFolderInEditMode().
 *
 * @see canBuild()
 */
export const choosesEditModeKitInEdit = (): boolean =>
  hasPermission('components') && !canBuild();

/**
 * Whether an item is never offered in Edit mode, whatever anyone chooses.
 */
export const isNeverInEditMode = (item: EditModeKitItem): boolean =>
  item.editModeVisibility?.default === 'never';

/**
 * Resolves whether an item is offered in Edit mode, and why.
 *
 * The same order as the server: the item's own setting, then its folder's,
 * then its source's default. Items whose default is "never" stay hidden.
 *
 * @param item
 *   The item, as listed.
 * @param folderHidden
 *   The setting of the folder that holds the item, if any.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibility::resolve()
 */
export const resolveEditModeVisibility = (
  item: EditModeKitItem,
  folderHidden: boolean | null | undefined,
): EditModeVisibility => {
  const sourceDefault = item.editModeVisibility?.default ?? 'shown';
  if (sourceDefault === 'never') {
    return { hidden: true, from: 'default', default: sourceDefault };
  }
  if (item.hiddenInEditMode != null) {
    return {
      hidden: item.hiddenInEditMode,
      from: 'item',
      default: sourceDefault,
    };
  }
  if (folderHidden != null) {
    return { hidden: folderHidden, from: 'folder', default: sourceDefault };
  }
  return {
    hidden: sourceDefault === 'hidden',
    from: 'default',
    default: sourceDefault,
  };
};

/**
 * Returns the folder of a type that holds an item, if any.
 *
 * @param kind
 *   The folder type, e.g. "component", or "js_component" for code components
 *   that are not in the Library.
 */
export const getItemFolder = (
  kind: EditModeKitKind | FolderType,
  itemId: string,
  folders: FolderData | undefined,
): (FolderData['folders'][string] & { id: string }) | null => {
  // Folder item ids are only unique per folder type, so the listing's
  // componentIndexedFolders, which spans all types, can't be used here.
  // @see \Drupal\canvas\Entity\Folder::loadByItemAndConfigEntityTypeId()
  const found = Object.entries(folders?.folders ?? {}).find(
    ([, folder]) => folder.type === kind && !!folder.items?.includes(itemId),
  );
  return found ? { ...found[1], id: found[0] } : null;
};

/**
 * Resolves whether a listed item is offered in Edit mode, with its folder.
 */
export const resolveInEditMode = (
  kind: EditModeKitKind,
  item: EditModeKitItem,
  folders: FolderData | undefined,
): EditModeVisibility =>
  resolveEditModeVisibility(
    item,
    getItemFolder(kind, item.id, folders)?.hiddenInEditMode,
  );

/**
 * Leaves out the items that are hidden in Edit mode.
 */
export const offeredInEditMode = <T extends EditModeKitItem>(
  kind: EditModeKitKind,
  items: Record<string, T>,
  folders: FolderData | undefined,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(items).filter(
      ([, item]) => !resolveInEditMode(kind, item, folders).hidden,
    ),
  );

/**
 * Leaves out the items that are never offered in Edit mode.
 *
 * Users who choose the kit in Edit's Library see hidden items, but not these:
 * they can't be offered on a page.
 */
export const withoutNeverInEditMode = <T extends EditModeKitItem>(
  items: Record<string, T>,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(items).filter(([, item]) => !isNeverInEditMode(item)),
  );

/**
 * How a Library row shows and changes an item's visibility in Edit mode.
 */
export interface ItemInEditMode {
  hidden: boolean;
  never: boolean;
  // Set when the item's own setting differs from what its folder, or its
  // source's default outside a folder, would give it.
  overrides: 'folder' | 'default' | null;
  // The setting that flips whether the item is offered. Null when flipping it
  // matches what it would get without a setting of its own: it then follows
  // its folder again, and nothing is stored.
  next: boolean | null;
}

/**
 * Describes an item's visibility in Edit mode for its Library row.
 */
export const describeItemInEditMode = (
  kind: EditModeKitKind,
  item: EditModeKitItem,
  folders: FolderData | undefined,
): ItemInEditMode => {
  const folder = getItemFolder(kind, item.id, folders);
  const resolved = resolveEditModeVisibility(item, folder?.hiddenInEditMode);
  const inherited = resolveEditModeVisibility(
    { ...item, hiddenInEditMode: null },
    folder?.hiddenInEditMode,
  ).hidden;
  const never = resolved.default === 'never';
  const overrides =
    !never &&
    item.hiddenInEditMode != null &&
    item.hiddenInEditMode !== inherited
      ? folder
        ? 'folder'
        : 'default'
      : null;
  const flipped = !resolved.hidden;
  return {
    hidden: resolved.hidden,
    never,
    overrides,
    next: flipped === inherited ? null : flipped,
  };
};

/**
 * How a Library folder row shows and changes its items' visibility in Edit.
 */
export interface FolderInEditMode {
  // How many of its items Edit offers, out of how many it can offer: items
  // that are never offered are not counted.
  shown: number;
  total: number;
  // How many of its items are never offered, e.g. page template components.
  never: number;
  // Whether the folder hides its items, by its own setting or, without one,
  // because each item that can be offered is hidden by default.
  hidden: boolean;
  // The setting that flips the folder. Null when its items' defaults alone
  // give each of them what the flip asks for, or when the flip shows a folder
  // with no item Edit can offer: nothing is stored then.
  next: boolean | null;
}

/**
 * Describes a folder's visibility in Edit mode for its Library row.
 */
export const describeFolderInEditMode = (
  folder: Pick<FolderInList, 'hiddenInEditMode'>,
  items: EditModeKitItem[],
): FolderInEditMode => {
  const offerable = items.filter((item) => !isNeverInEditMode(item));
  const isHiddenByDefault = (item: EditModeKitItem) =>
    item.editModeVisibility?.default === 'hidden';
  const hidden =
    folder.hiddenInEditMode ??
    (offerable.length > 0 && offerable.every(isHiddenByDefault));
  const flipped = !hidden;
  return {
    shown: offerable.filter(
      (item) =>
        !resolveEditModeVisibility(item, folder.hiddenInEditMode).hidden,
    ).length,
    total: offerable.length,
    never: items.length - offerable.length,
    hidden,
    // A folder whose items' defaults differ stores the flip, so that it shows
    // or hides each of them. A folder with no item Edit can offer, such as a
    // new one, stores a hide, so that the items put in it later follow it.
    next: (
      offerable.length > 0
        ? offerable.every((item) => isHiddenByDefault(item) === flipped)
        : !flipped
    )
      ? null
      : flipped,
  };
};

/**
 * Counts how many items Edit offers, out of how many it can offer.
 *
 * Items that are never offered on a page, such as page template components,
 * are not counted.
 */
export const countInEditMode = (
  kind: EditModeKitKind,
  items: EditModeKitItem[],
  folders: FolderData | undefined,
): { shown: number; total: number } => {
  const offerable = items.filter((item) => !isNeverInEditMode(item));
  return {
    shown: offerable.filter(
      (item) => !resolveInEditMode(kind, item, folders).hidden,
    ).length,
    total: offerable.length,
  };
};

const NOUNS: Record<EditModeKitKind, [singular: string, plural: string]> = {
  component: ['component', 'components'],
  pattern: ['pattern', 'patterns'],
};

/**
 * Says in one sentence what Edit's Add offers editors.
 *
 * For example "Editors can add 14 of 37 components and 1 of 1 pattern."
 *
 * @param counts
 *   For each kind of item the user chooses, how many Edit offers, out of how
 *   many it can offer.
 *
 * @see countInEditMode()
 */
export const summarizeEditorsLibrary = (
  counts: Array<{ kind: EditModeKitKind; shown: number; total: number }>,
): string => {
  const parts = counts.map(({ kind, shown, total }) => {
    const [singular, plural] = NOUNS[kind];
    return total === 0
      ? `no ${plural}`
      : `${shown} of ${total} ${total === 1 ? singular : plural}`;
  });
  return `Editors can add ${parts.join(' and ')}.`;
};

/**
 * Says that a change made in Build was saved, with Undo when it can be
 * undone: Build saves every change at once.
 *
 * The default toast is sized for a word or two, in Edit's blue. Build's is
 * as wide as its message, up to 480px, neutral as Build's other chrome, and
 * its Undo is the accent's light shade. A long message, e.g. with a long
 * folder name, wraps to two lines and then ends in "…"; Undo stays inside,
 * at the end.
 *
 * @param message
 *   What changed, without a period, e.g. "Footer moved to Menus".
 * @param undo
 *   Puts back what it was, if it can be undone.
 */
export const toastWithUndo = (message: string, undo?: () => void) =>
  toast(message, {
    ...(undo && { action: { label: 'Undo', onClick: undo } }),
    style: {
      background: 'var(--gray-12)',
      color: 'var(--gray-1)',
      width: 'max-content',
      maxWidth: 'min(480px, calc(100vw - 32px))',
      height: 'auto',
      minHeight: '36px',
      padding: undo
        ? 'var(--space-1) var(--space-2) var(--space-1) var(--space-3)'
        : 'var(--space-1) var(--space-3)',
      gap: 'var(--space-4)',
      justifyContent: 'space-between',
      whiteSpace: 'normal',
      borderRadius: 'var(--radius-3)',
      fontSize: 'var(--font-size-2)',
    },
    classNames: {
      content: toastStyles.content,
      title: toastStyles.title,
      actionButton: toastStyles.undo,
    },
    actionButtonStyle: {
      height: '28px',
      padding: '0 var(--space-2)',
      background: 'transparent',
      color: 'var(--violet-7)',
      fontSize: 'var(--font-size-2)',
      fontWeight: 500,
    },
  });

/**
 * Says that a change to what editors can add was saved, with Undo.
 *
 * @param name
 *   The item or folder, e.g. "Footer" or "System folder".
 * @param hidden
 *   Whether editors no longer get it, or get it again.
 * @param undo
 *   Puts back the setting it had.
 */
export const toastInEditModeChange = (
  name: string,
  hidden: boolean,
  undo: () => void,
) =>
  toastWithUndo(`${name} ${hidden ? 'hidden from' : 'shown to'} editors`, undo);

/**
 * Returns a function that changes an item's own setting.
 *
 * The listing updates at once, and is restored with an error message if the
 * server rejects the change. The function resolves to whether it was saved.
 */
export const useSetHiddenInEditMode = () => {
  const [setComponentHidden] = useSetComponentHiddenInEditModeMutation();
  const [setPatternHidden] = useSetPatternHiddenInEditModeMutation();

  return useCallback(
    async (
      kind: EditModeKitKind,
      id: string,
      hidden: boolean | null,
    ): Promise<boolean> => {
      const setHidden =
        kind === 'component' ? setComponentHidden : setPatternHidden;
      try {
        await setHidden({ id, hidden }).unwrap();
        return true;
      } catch {
        toast.error('Could not change it in Edit mode. Try again.');
        return false;
      }
    },
    [setComponentHidden, setPatternHidden],
  );
};

/**
 * Returns a function that changes a folder's setting.
 *
 * The folder updates at once, and is restored with an error message if the
 * server rejects the change. The function resolves to whether it was saved.
 */
export const useSetFolderHiddenInEditMode = () => {
  const { data: folders } = useGetFoldersQuery();
  // The save sends the whole folder, so the function reads the folders as
  // they are when it is called, not when it was returned: an Undo clicked
  // after a rename or a move keeps them.
  const latestFolders = useRef(folders);
  useEffect(() => {
    latestFolders.current = folders;
  }, [folders]);
  const [setFolderHidden] = useSetFolderHiddenInEditModeMutation();

  return useCallback(
    async (id: string, hidden: boolean | null): Promise<boolean> => {
      // The listing's folders may show only some of their items, so the
      // folder's own record says what it holds.
      const folder = latestFolders.current?.folders[id];
      if (!folder) {
        return false;
      }
      try {
        await setFolderHidden({
          id,
          name: folder.name,
          weight: folder.weight ?? 0,
          items: folder.items ?? [],
          hidden,
        }).unwrap();
        return true;
      } catch {
        toast.error('Could not change the folder in Edit mode. Try again.');
        return false;
      }
    },
    [setFolderHidden],
  );
};
