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
  // Build's canvas editors: every component is listed, including those hidden
  // in Edit mode. Otherwise, as in Edit, those are left out, unless the user
  // chooses them there (see choosesEditModeKitInEdit()).
  includeHidden?: boolean;
}

const ComponentList = ({
  searchTerm,
  visibility,
  includeHidden = false,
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
  const choosesInEdit = !includeHidden && choosesEditModeKitInEdit();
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
    if (includeHidden) {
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
    includeHidden,
    visibility,
  ]);
  // Edit's Library chooses the Edit-mode kit for users who choose it there.
  const editModeKind = choosesInEdit ? 'component' : null;
  const { showBoundary } = useErrorBoundary();

  useEffect(() => {
    if (error || foldersError || frontendsError) {
      showBoundary(error || foldersError || frontendsError);
    }
  }, [error, foldersError, frontendsError, showBoundary]);

  const renderItem = (item: CanvasComponent) => {
    // Build lists what Edit doesn't offer too, and marks it.
    const builtInEdit = includeHidden
      ? describeItemInEditMode('component', item, folders)
      : null;
    return (
      <ListItem
        item={item}
        type={LayoutItemType.COMPONENT}
        inEditMode={
          editModeKind
            ? describeItemInEditMode(editModeKind, item, folders)
            : undefined
        }
        hiddenFromEditors={!!builtInEdit && builtInEdit.hidden}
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
      editModeKind={editModeKind}
    />
  );
};

export default ComponentList;
