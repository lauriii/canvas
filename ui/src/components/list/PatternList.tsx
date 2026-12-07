import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';

import ListItem from '@/components/list/ListItem';
import { findUnavailableComponentType } from '@/features/layout/layoutUtils';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import {
  useGetComponentsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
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
}

/** Whether every component in the tree is one of the given components. */
const usesOnlyComponents = (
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
  const {
    data: components,
    error: componentsError,
    isLoading: componentsLoading,
  } = useGetComponentsQuery();
  const patterns = useMemo(() => {
    if (!allPatterns || !components) {
      return allPatterns;
    }
    // Inserting a pattern adds new instances of all its components, so a
    // pattern that contains a disabled or unknown component is not offered.
    const addablePatterns = Object.fromEntries(
      Object.entries(allPatterns).filter(
        ([, pattern]) =>
          findUnavailableComponentType(
            pattern.layoutModel.layout,
            components,
          ) === null,
      ),
    );
    if (!frontendComponentsOnly || !frontendComponentIds) {
      return addablePatterns;
    }
    return Object.fromEntries(
      Object.entries(addablePatterns).filter(([, pattern]) =>
        usesOnlyComponents(pattern.layoutModel.layout, frontendComponentIds),
      ),
    );
  }, [allPatterns, components, frontendComponentIds, frontendComponentsOnly]);
  const {
    data: folders,
    error: foldersError,
    isLoading: foldersLoading,
  } = useGetFoldersQuery();
  const { showBoundary } = useErrorBoundary();

  useEffect(() => {
    if (error || foldersError || frontendsError || componentsError) {
      showBoundary(error || foldersError || frontendsError || componentsError);
    }
  }, [error, showBoundary, foldersError, frontendsError, componentsError]);

  const renderItem = (item: Pattern) => {
    return <ListItem item={item} type={LayoutItemType.PATTERN} />;
  };

  return (
    <LibraryItemList<Pattern>
      items={patterns as PatternsList}
      folders={folders as FolderData}
      isLoading={
        isLoading ||
        isFetching ||
        foldersLoading ||
        frontendsLoading ||
        componentsLoading
      }
      searchTerm={searchTerm}
      layoutType={LayoutItemType.PATTERN}
      topLevelLabel="Patterns"
      itemType="pattern"
      renderItem={renderItem}
    />
  );
};

export default PatternList;
