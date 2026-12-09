import { useMemo } from 'react';
import { Skeleton } from '@radix-ui/themes';

import EmptyStateCallout from '@/components/EmptyStateCallout';
import { FolderInEditModeToggle } from '@/components/list/EditModeVisibility';

import FolderList, { folderfyComponents, sortFolderList } from './FolderList';
import List from './List';
import UncategorizedDropZone from './UncategorizedDropZone';

import type {
  EditModeKitItem,
  EditModeKitKind,
} from '@/features/build/editModeKit';
import type { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import type { CodeComponentSerialized } from '@/types/CodeComponent';
import type { ComponentsList } from '@/types/Component';
import type { PatternsList } from '@/types/Pattern';
import type { FolderData } from './FolderList';

type AllowedItemTypes =
  ComponentsList | PatternsList | Record<string, CodeComponentSerialized>;

type AllowedLayoutType =
  LayoutItemType.PATTERN | LayoutItemType.COMPONENT | LayoutItemType.CODE;

interface LibraryItemListProps<T extends { id: string; name: string }> {
  items: AllowedItemTypes | undefined;
  folders: FolderData | undefined;
  isLoading: boolean;
  searchTerm: string;
  layoutType: AllowedLayoutType;
  topLevelLabel: string;
  itemType: string;
  renderItem: (item: T, extra?: any) => React.ReactNode;
  // Folders only group items: they can't be managed, and nothing can be
  // dropped on them. Edit's Library ("Add") is insert only.
  readOnlyFolders?: boolean;
  // Where the Edit-mode kit is chosen: each folder says how many of its items
  // Edit offers, with a toggle for the whole folder.
  // @see FolderInEditModeToggle
  editModeKind?: EditModeKitKind | null;
}

function LibraryItemList<T extends { id: string; name: string }>({
  items,
  folders,
  isLoading,
  searchTerm,
  layoutType,
  topLevelLabel,
  itemType,
  renderItem,
  readOnlyFolders = false,
  editModeKind = null,
}: LibraryItemListProps<T>) {
  const { topLevelComponents, folderComponents } = useMemo(
    () => folderfyComponents(items, folders, isLoading, false, itemType),
    [items, folders, isLoading, itemType],
  );
  const folderEntries = useMemo(
    () => sortFolderList(folderComponents),
    [folderComponents],
  );

  const filterBySearch = (item: T) => {
    if (!searchTerm) return true;
    return item.name?.toLowerCase().includes(searchTerm.toLowerCase());
  };

  // Sort top-level items alphabetically by name
  const filteredTopLevelArray: T[] = Object.values(topLevelComponents || {});
  const filteredTopLevelFilteredArray = filteredTopLevelArray
    .filter(filterBySearch)
    .sort((a, b) => a.name.localeCompare(b.name));
  const filteredTopLevel = Object.fromEntries(
    filteredTopLevelFilteredArray.map((item) => [item.id, item]),
  ) as unknown as AllowedItemTypes;

  // Sort folder items alphabetically by name
  const filteredFolderEntries = folderEntries
    .map((folder) => {
      const filteredArray = Object.values(folder.items)
        .filter(filterBySearch)
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        ...folder,
        items: Object.fromEntries(
          filteredArray.map((item) => [item.id, item]),
        ) as unknown as AllowedItemTypes,
      };
    })
    // Leave out folders with nothing to show: those with no match for the
    // search, and in Edit's insert-only Library, any empty folder. Edit leaves
    // out items hidden in Edit mode, and nothing can be dropped on its folders.
    .filter(
      (folder) =>
        (!searchTerm && !readOnlyFolders) ||
        Object.keys(folder.items).length > 0,
    );

  // Only show Callout if there are no items to show and loading is done.
  const showCallout =
    !isLoading &&
    filteredFolderEntries.length === 0 &&
    filteredTopLevelFilteredArray.length === 0;

  if (isLoading) {
    return (
      <>
        <Skeleton
          data-testid="canvas-components-library-loading"
          loading={isLoading}
          height="1.2rem"
          width="100%"
          my="3"
        />
        <Skeleton loading={isLoading} height="1.2rem" width="100%" my="3" />
        <Skeleton loading={isLoading} height="1.2rem" width="100%" my="3" />
      </>
    );
  }

  if (showCallout) {
    return (
      <EmptyStateCallout
        title={
          searchTerm ? (
            <>
              No results for "<strong>{searchTerm}</strong>" in {topLevelLabel}
            </>
          ) : (
            <>No items to show in {topLevelLabel}</>
          )
        }
      />
    );
  }

  return (
    <>
      {/* Render folders with filtered items */}
      {filteredFolderEntries.length > 0 &&
        filteredFolderEntries.map((folder) => (
          <FolderList
            key={folder.id}
            folder={folder}
            readOnly={readOnlyFolders}
            trailingSlot={
              editModeKind ? (
                <FolderInEditModeToggle
                  folder={folder}
                  // Count every item of the folder, not only search matches.
                  items={
                    Object.values(
                      folderComponents[folder.id]?.items ?? {},
                    ) as EditModeKitItem[]
                  }
                />
              ) : undefined
            }
          >
            <List
              items={folder.items as ComponentsList | PatternsList}
              type={
                layoutType as
                  | LayoutItemType.COMPONENT
                  | LayoutItemType.PATTERN
                  | LayoutItemType.DYNAMIC
              }
              renderItem={renderItem}
              key={folder.id}
              indent={2.5}
            />
          </FolderList>
        ))}
      {/* Render top-level items not in folders */}
      <UncategorizedDropZone
        itemType={itemType}
        hasItems={filteredTopLevelFilteredArray.length > 0}
        disabled={readOnlyFolders}
      >
        <List
          items={filteredTopLevel as ComponentsList | PatternsList}
          type={
            layoutType as
              | LayoutItemType.COMPONENT
              | LayoutItemType.PATTERN
              | LayoutItemType.DYNAMIC
          }
          renderItem={renderItem}
        />
      </UncategorizedDropZone>
    </>
  );
}

export default LibraryItemList;
