import { Fragment, useCallback } from 'react';
import { toast } from 'sonner';
import { ExternalLinkIcon } from '@radix-ui/react-icons';
import { DropdownMenu, Flex, Select, Text } from '@radix-ui/themes';

import { CrumbMenuItem } from '@/features/build/shell/BuildItemCrumbs';
import { useDropOnFolderHandler } from '@/hooks/useDropOnFolderHandler';
import { useGetFoldersQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';
import type { FolderType } from '@/types/Component';

/**
 * The actions of a Build item, as its menus offer them.
 *
 * A section lists an item's actions once. The row's "⋯" menu, the item
 * page's "⋯" and the breadcrumb's item menu each render that list: menu items
 * in the dropdowns, buttons in the breadcrumb's popover. A red action, such
 * as Delete…, comes after a separator, with why it is disabled under it.
 *
 * Actions that choose a value, such as Move to folder… or Change page
 * template…, render their own: a submenu in the dropdowns, a select in the
 * breadcrumb's popover.
 */
export interface BuildItemAction {
  id: string;
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  // Why it is disabled.
  hint?: string;
  color?: 'red';
  // Whether it opens a page outside Canvas, in a new tab.
  external?: boolean;
  // Rendered in place of a plain action: in a dropdown menu, and in the
  // breadcrumb's popover.
  render?: { dropdown: ReactNode; crumb: ReactNode };
}

/**
 * Why an action is disabled, under it in a menu.
 */
const ActionHint = ({ action }: { action: BuildItemAction }) =>
  action.disabled && action.hint ? (
    <Text as="p" size="1" color="gray" mx="3" mb="1">
      {action.hint}
    </Text>
  ) : null;

const ActionLabel = ({ action }: { action: BuildItemAction }) => (
  <>
    {action.label}
    {action.external && (
      <Flex ml="auto" align="center">
        <ExternalLinkIcon aria-label="Opens in a new tab" />
      </Flex>
    )}
  </>
);

/**
 * An item's actions as the items of a dropdown menu.
 */
export const ActionDropdownItems = ({
  actions,
}: {
  actions: BuildItemAction[];
}) => (
  <>
    {actions.map((action) => {
      if (action.render) {
        return <Fragment key={action.id}>{action.render.dropdown}</Fragment>;
      }
      const item = (
        <DropdownMenu.Item
          color={action.color}
          disabled={action.disabled}
          onSelect={action.onSelect}
          title={action.hint}
        >
          <ActionLabel action={action} />
        </DropdownMenu.Item>
      );
      return action.color === 'red' ? (
        <Fragment key={action.id}>
          <DropdownMenu.Separator />
          {item}
          <ActionHint action={action} />
        </Fragment>
      ) : (
        <Fragment key={action.id}>{item}</Fragment>
      );
    })}
  </>
);

/**
 * An item's actions as the entries of the breadcrumb's item menu.
 *
 * @param props.close
 *   Closes the menu, before an action runs.
 */
export const ActionCrumbItems = ({
  actions,
  close,
}: {
  actions: BuildItemAction[];
  close: () => void;
}) => (
  <>
    {actions.map((action) =>
      action.render ? (
        <Fragment key={action.id}>{action.render.crumb}</Fragment>
      ) : (
        <Fragment key={action.id}>
          <CrumbMenuItem
            color={action.color}
            disabled={action.disabled}
            title={action.hint}
            onClick={() => {
              close();
              action.onSelect?.();
            }}
          >
            <ActionLabel action={action} />
          </CrumbMenuItem>
          <ActionHint action={action} />
        </Fragment>
      ),
    )}
  </>
);

/**
 * An action that chooses a value in the breadcrumb's item menu: its label,
 * and a select.
 */
export const CrumbSelectRow = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <Flex align="center" justify="between" gap="2" px="2" py="1">
    <Text size="1">{label}</Text>
    {children}
  </Flex>
);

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
 * A failed move restores the folders, with a message.
 */
export const useMoveToFolder = () => {
  const { data: folders } = useGetFoldersQuery();
  const { moveToFolder } = useDropOnFolderHandler();
  const foldersOf = useCallback(
    (type: FolderType): ItemFolder[] =>
      Object.entries(folders?.folders ?? {})
        .filter(([, folder]) => folder.type === type)
        .map(([id, folder]) => ({ id, name: String(folder.name ?? '') }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [folders],
  );
  const move = useCallback(
    async (item: MovableItem, folderId: string) => {
      try {
        await moveToFolder(item.itemId, item.folder?.id ?? null, folderId);
      } catch {
        toast.error(`Could not move ${item.name}. Try again.`);
      }
    },
    [moveToFolder],
  );
  return { foldersOf, move };
};

/**
 * An item's folder, with a select to move it.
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

/**
 * "Move to folder…" in a dropdown menu: a submenu of the folders.
 */
const MoveToFolderSub = ({ item }: { item: MovableItem }) => {
  const { foldersOf, move } = useMoveToFolder();
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger>Move to folder…</DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent>
        {foldersOf(item.type).map((folder) => (
          <DropdownMenu.Item
            key={folder.id}
            disabled={folder.id === item.folder?.id}
            onSelect={() => void move(item, folder.id)}
          >
            {folder.name}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  );
};

/**
 * Returns a function that gives an item's "Move to folder…" action, or none
 * when the user may not change folders or there is no folder of its type.
 */
export const useMoveToFolderAction = () => {
  const { foldersOf } = useMoveToFolder();
  return useCallback(
    (item: MovableItem): BuildItemAction[] =>
      hasPermission('folders') && foldersOf(item.type).length > 0
        ? [
            {
              id: 'move',
              label: 'Move to folder…',
              render: {
                dropdown: <MoveToFolderSub item={item} />,
                crumb: (
                  <CrumbSelectRow label="Move to folder">
                    <FolderSelect item={item} />
                  </CrumbSelectRow>
                ),
              },
            },
          ]
        : [],
    [foldersOf],
  );
};
