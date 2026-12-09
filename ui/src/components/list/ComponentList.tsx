import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';

import ListItem from '@/components/list/ListItem';
import {
  choosesEditModeKitInEdit,
  describeItemInEditMode,
  offeredInEditMode,
  withoutNeverInEditMode,
} from '@/features/build/editModeKit';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import { filterLibraryComponents } from '@/hooks/useLibraryComponentVisibility';
import {
  useGetComponentsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';

import LibraryItemList from './LibraryItemList';

import type { ComponentVisibility } from '@/hooks/useLibraryComponentVisibility';
import type { CanvasComponent, ComponentsList } from '@/types/Component';
import type { FolderData } from './FolderList';

interface ComponentListProps {
  searchTerm: string;
  visibility: ComponentVisibility;
  // Edit's Library ("Add"): components can only be inserted, and those that
  // are hidden in Edit mode are left out, unless the user chooses them there
  // (see choosesEditModeKitInEdit()).
  insertOnly?: boolean;
}

const ComponentList = ({
  searchTerm,
  visibility,
  insertOnly = false,
}: ComponentListProps) => {
  const { data: allComponents, error, isLoading } = useGetComponentsQuery();
  const {
    componentIds: activeFrontendComponentIds,
    error: frontendsError,
    isLoading: frontendsLoading,
  } = useActiveFrontendComponentIds();
  const {
    data: folders,
    error: foldersError,
    isLoading: foldersLoading,
  } = useGetFoldersQuery();
  // Users who choose the Edit-mode kit in Edit's Library.
  const choosesInEdit = insertOnly && choosesEditModeKitInEdit();
  // Edit's Library leaves out what is hidden in Edit mode, for everyone, so
  // Edit shows exactly what editors get. Users who choose that in Edit's
  // Library keep hidden items listed, to show them again, except those that
  // are never offered on a page.
  // Memoized: a fresh object on every render would remount the whole list on
  // unrelated re-renders, dropping in-flight clicks on its menu items.
  const visibleComponents = useMemo(() => {
    if (!allComponents) {
      return allComponents;
    }
    const libraryComponents = filterLibraryComponents(
      allComponents,
      visibility,
      activeFrontendComponentIds,
    );
    if (!insertOnly) {
      return libraryComponents;
    }
    return choosesInEdit
      ? withoutNeverInEditMode(libraryComponents)
      : offeredInEditMode('component', libraryComponents, folders);
  }, [
    activeFrontendComponentIds,
    allComponents,
    choosesInEdit,
    folders,
    insertOnly,
    visibility,
  ]);
  // Build's Library chooses the Edit-mode kit, and so does Edit's for users
  // who choose it there.
  const editModeKind = !insertOnly || choosesInEdit ? 'component' : null;
  const { showBoundary } = useErrorBoundary();

  useEffect(() => {
    if (error || foldersError || frontendsError) {
      showBoundary(error || foldersError || frontendsError);
    }
  }, [error, foldersError, frontendsError, showBoundary]);

  const renderItem = (item: CanvasComponent) => {
    return (
      <ListItem
        item={item}
        type={LayoutItemType.COMPONENT}
        insertOnly={insertOnly}
        inEditMode={
          editModeKind
            ? describeItemInEditMode(editModeKind, item, folders)
            : undefined
        }
      />
    );
  };

  return (
    <LibraryItemList<CanvasComponent>
      items={visibleComponents as ComponentsList}
      folders={folders as FolderData}
      isLoading={isLoading || foldersLoading || frontendsLoading}
      searchTerm={searchTerm}
      layoutType={LayoutItemType.COMPONENT}
      topLevelLabel="Components"
      itemType="component"
      renderItem={renderItem}
      readOnlyFolders={insertOnly}
      editModeKind={editModeKind}
    />
  );
};

export default ComponentList;
