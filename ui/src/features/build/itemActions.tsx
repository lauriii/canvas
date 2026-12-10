import { useCallback, useEffect, useRef } from 'react';
import FolderIcon from '@assets/icons/folder.svg?react';
import { Select, Skeleton, Text } from '@radix-ui/themes';

import { buildToastError, toastWithUndo } from '@/features/build/toast';
import { summarizeComponentUsage } from '@/features/build/usage';
import { useDropOnFolderHandler } from '@/hooks/useDropOnFolderHandler';
import {
  useGetComponentsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';
import type { ComponentUsageResult } from '@/features/build/useComponentUsages';
import type { FolderType } from '@/types/Component';

/**
 * The actions of a Build item, as its "⋯" menus offer them.
 *
 * A section lists an item's actions once. The row's "⋯", the item page's
 * "⋯" and the editor's breadcrumb "⋯" render that list with ItemActionsMenu,
 * so they are the same everywhere.
 *
 * Every action has a 15px icon. The menu renders the groups in order ("go",
 * "manage", "danger") with a separator between them. Within a group, actions
 * keep the order they are listed in:
 * - go: Overview · Edit code / Edit layout · Where it's used
 * - manage: Rename… · Move to folder · Page template · Add to / Remove from
 *   Library… · Duplicate · Set as default · Enable / Disable · Edit fields
 * - danger: Delete…
 *
 * A label ends in "…" only when a dialog follows. Leave out the action for
 * the place the user is already in, e.g. Overview on the item page, and
 * what a list row already does: a click on the row opens the item page, so
 * row menus have no Overview. An item page's "⋯" also leaves out what the
 * page has a control for, e.g. its Folder select: see omitActions().
 *
 * @see ItemActionsMenu
 */
export interface BuildItemAction {
  id: string;
  label: string;
  // A 15px icon, e.g. a Radix icon.
  icon: ReactNode;
  group: 'go' | 'manage' | 'danger';
  // Gets the "⋯" button the menu was opened with, e.g. for a dialog to give
  // focus back to when it closes: the menu item is gone by then.
  onSelect?: (trigger: HTMLElement | null) => void;
  disabled?: boolean;
  // Why it is disabled: shown in a tooltip. A disabled action always says
  // why.
  reason?: string;
  // Quiet text on the right, e.g. "2 pages · 1 pattern".
  detail?: ReactNode;
  // Whether it opens a page outside Canvas, in a new tab.
  external?: boolean;
  // Chooses one of a few values, as a submenu, e.g. the folder.
  choice?: BuildItemChoice;
}

/**
 * The values an action chooses from, e.g. the folders of Move to folder.
 */
export interface BuildItemChoice {
  // The current value's label, e.g. "Forms", or noneLabel.
  label: string;
  // The current value, or null when there is none.
  value: string | null;
  // The values, in the order the submenu lists them.
  options: { value: string; label: string }[];
  // The label of choosing none, e.g. "No folder": listed first, apart from
  // the values. Without it, none can't be chosen.
  noneLabel?: string;
  // Gets the chosen value, or null for none.
  onChange: (value: string | null) => void;
}

/**
 * What "Where it's used" says on its right, in every menu: "12 pages · 1
 * pattern" once the usage is known, a quiet bar while it loads, so the row
 * doesn't change, and nothing when it can't be known.
 */
export const describeUsageDetail = (
  result: ComponentUsageResult | undefined,
): ReactNode => {
  if (!result || result.status === 'loading') {
    return <Skeleton width="64px" height="10px" />;
  }
  return result.status === 'error'
    ? null
    : summarizeComponentUsage(result.usage);
};

// The order of the groups in a menu.
export const ACTION_GROUPS: BuildItemAction['group'][] = [
  'go',
  'manage',
  'danger',
];

/**
 * A folder that holds an item.
 */
export interface ItemFolder {
  id: string;
  name: string;
}

/**
 * An item that can be moved to another folder of its type.
 */
export interface MovableItem {
  // The folder type, e.g. "pattern", or "js_component" for code components
  // that are not in the Library.
  type: FolderType;
  // The item's id in its folder, e.g. "js.card" for a code component in the
  // Library.
  itemId: string;
  name: string;
  folder: ItemFolder | null;
}

/**
 * Returns the folders of a type, by name, and a function that moves an item
 * to one of them.
 *
 * The folders are those the Editors' library lists: a component or pattern
 * folder that holds only items the listing leaves out, such as disabled
 * blocks, is left out, so nothing moves where the user can't see it. Empty
 * folders, such as a new one, are listed.
 *
 * A move says so in a toast with Undo, which moves it back. Moving to no
 * folder takes the item out of its folder. A failed move restores the
 * folders, with a message.
 */
export const useMoveToFolder = () => {
  const { data: folders } = useGetFoldersQuery();
  // From the query cache: Build's navigation counts load both.
  const { data: components } = useGetComponentsQuery();
  const { data: patterns } = useGetPatternsQuery();
  const { moveToFolder } = useDropOnFolderHandler();
  // Undo moves the item as the folders are when it is clicked, not as they
  // were when it moved.
  const latestMoveToFolder = useRef(moveToFolder);
  useEffect(() => {
    latestMoveToFolder.current = moveToFolder;
  });
  const foldersOf = useCallback(
    (type: FolderType): ItemFolder[] => {
      const listed =
        (type === 'component' && components) ||
        (type === 'pattern' && patterns) ||
        null;
      return Object.entries(folders?.folders ?? {})
        .filter(([, folder]) => {
          const items: string[] = folder.items ?? [];
          return (
            folder.type === type &&
            (!listed ||
              items.length === 0 ||
              items.some((itemId) => itemId in listed))
          );
        })
        .map(([id, folder]) => ({ id, name: String(folder.name ?? '') }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    [folders, components, patterns],
  );
  const move = useCallback(
    async (item: MovableItem, folderId: string | null) => {
      const previousId = item.folder?.id ?? null;
      if (folderId === previousId) {
        return;
      }
      try {
        await moveToFolder(item.itemId, previousId, folderId);
        const name = folderId ? folders?.folders[folderId]?.name : null;
        let message = `${item.name} moved`;
        if (name) {
          message = `${item.name} moved to ${name}`;
        } else if (!folderId && item.folder?.name) {
          message = `${item.name} moved out of ${item.folder.name}`;
        }
        toastWithUndo(
          message,
          () =>
            void latestMoveToFolder
              .current(item.itemId, folderId, previousId)
              .catch(() =>
                buildToastError(`Couldn't move ${item.name} back. Try again.`),
              ),
        );
      } catch {
        buildToastError(`Couldn't move ${item.name}. Try again.`);
      }
    },
    [moveToFolder, folders],
  );
  return { foldersOf, move };
};

/**
 * An item's folder, with a select to move it: the item page's Folder fact.
 *
 * Users who may not change folders see the folder's name only.
 */
export const FolderSelect = ({ item }: { item: MovableItem }) => {
  const { foldersOf, move } = useMoveToFolder();
  const folders = foldersOf(item.type);
  if (!hasPermission('folders') || folders.length === 0) {
    return <Text size="2">{item.folder?.name || '—'}</Text>;
  }
  return (
    <Select.Root
      size="1"
      value={item.folder?.id}
      onValueChange={(folderId) => void move(item, folderId)}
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

// What an item in no folder is in, as Build's lists and the Editors'
// library's tree say it.
export const NO_FOLDER_LABEL = 'No folder';

/**
 * Returns a function that gives an item's "Move to folder" action, a submenu
 * of "No folder" and its type's folders, or none when the user may not
 * change folders or there is no folder of its type.
 */
export const useMoveToFolderAction = () => {
  const { foldersOf, move } = useMoveToFolder();
  return useCallback(
    (item: MovableItem): BuildItemAction[] => {
      const folders = foldersOf(item.type);
      return hasPermission('folders') && folders.length > 0
        ? [
            {
              id: 'move',
              label: 'Move to folder',
              icon: <FolderIcon width="15" height="15" />,
              group: 'manage',
              choice: {
                label: item.folder?.name || NO_FOLDER_LABEL,
                value: item.folder?.id ?? null,
                options: [...folders]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((folder) => ({ value: folder.id, label: folder.name })),
                noneLabel: NO_FOLDER_LABEL,
                onChange: (folderId) => void move(item, folderId),
              },
            },
          ]
        : [];
    },
    [foldersOf, move],
  );
};

/**
 * Returns the actions without the given ones, e.g. an item page's "⋯"
 * without Move to folder, as the page has a Folder select: an action shows
 * in one place on a screen.
 */
export const omitActions = (
  actions: BuildItemAction[],
  ids: string[],
): BuildItemAction[] => actions.filter((action) => !ids.includes(action.id));
