import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';

import ListItem from '@/components/list/ListItem';
import {
  choosesEditModeKitInEdit,
  offeredInEditMode,
} from '@/features/build/editModeKit';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import { useGetFoldersQuery } from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';

import LibraryItemList from './LibraryItemList';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { Pattern, PatternsList } from '@/types/Pattern';
import type { FolderData } from './FolderList';

interface PatternListProps {
  searchTerm: string;
  /**
   * Lists only patterns built entirely from the active headless frontend's
   * components, which are the only patterns that frontend can render.
   */
  frontendComponentsOnly?: boolean;
  // Edit's Library ("Add"): patterns can only be inserted, and those that
  // site builders hid in Edit mode are left out, unless the user chooses
  // them there (see choosesEditModeKitInEdit()).
  insertOnly?: boolean;
}

/** Whether every component in the tree is one of the given components. */
export const usesOnlyComponents = (
  nodes: ComponentNode[],
  componentIds: Set<string>,
): boolean =>
  nodes.every(
    (node) =>
      componentIds.has(node.type.split('@')[0]) &&
      node.slots.every((slot) =>
        usesOnlyComponents(slot.components, componentIds),
      ),
  );

const PatternList = ({
  searchTerm,
  frontendComponentsOnly = false,
  insertOnly = false,
}: PatternListProps) => {
  // While the listing is fetched again, for example after publishing a
  // pattern, it still holds the previous version. Listing that would let Insert
  // copy it while the frontend thumbnail shows the published version, so show
  // the listing as loading until it is current.
  const {
    data: allPatterns,
    error,
    isLoading,
    isFetching,
  } = useGetPatternsQuery();
  const {
    componentIds: frontendComponentIds,
    error: frontendsError,
    isLoading: frontendsLoading,
  } = useActiveFrontendComponentIds();
  // Edit's Library leaves out what site builders hid in Edit mode, for
  // everyone, so Edit shows exactly what editors get. Users who choose that in
  // Edit's Library keep hidden items listed, to show them again.
  const patterns = useMemo(() => {
    if (!allPatterns) {
      return allPatterns;
    }
    const offeredPatterns =
      insertOnly && !choosesEditModeKitInEdit()
        ? offeredInEditMode(allPatterns)
        : allPatterns;
    if (!frontendComponentsOnly || !frontendComponentIds) {
      return offeredPatterns;
    }
    return Object.fromEntries(
      Object.entries(offeredPatterns).filter(([, pattern]) =>
        usesOnlyComponents(pattern.layoutModel.layout, frontendComponentIds),
      ),
    );
  }, [allPatterns, frontendComponentIds, frontendComponentsOnly, insertOnly]);
  const {
    data: folders,
    error: foldersError,
    isLoading: foldersLoading,
  } = useGetFoldersQuery();
  const { showBoundary } = useErrorBoundary();

  useEffect(() => {
    if (error || foldersError || frontendsError) {
      showBoundary(error || foldersError || frontendsError);
    }
  }, [error, showBoundary, foldersError, frontendsError]);

  const renderItem = (item: Pattern) => {
    return (
      <ListItem
        item={item}
        type={LayoutItemType.PATTERN}
        insertOnly={insertOnly}
      />
    );
  };

  return (
    <LibraryItemList<Pattern>
      items={patterns as PatternsList}
      folders={folders as FolderData}
      isLoading={isLoading || isFetching || foldersLoading || frontendsLoading}
      searchTerm={searchTerm}
      layoutType={LayoutItemType.PATTERN}
      topLevelLabel="Patterns"
      itemType="pattern"
      renderItem={renderItem}
      readOnlyFolders={insertOnly}
    />
  );
};

export default PatternList;
