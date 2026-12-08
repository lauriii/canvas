import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';

import ListItem from '@/components/list/ListItem';
import { getPatternsContainingComponent } from '@/features/pattern/noCodeComponentId';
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
  // The pattern editor must not offer a pattern that contains the edited
  // pattern's component: a component cannot contain itself. A pattern that is
  // not a component can still be inserted into itself.
  const { patternId } = useParams();
  const patterns = useMemo(() => {
    if (!allPatterns) {
      return allPatterns;
    }
    const excludedPatternIds = patternId
      ? getPatternsContainingComponent(patternId, allPatterns)
      : null;
    return Object.fromEntries(
      Object.entries(allPatterns).filter(
        ([, pattern]) =>
          // Synced patterns are no-code components: they are listed with the
          // components instead.
          !pattern.synced &&
          (pattern.id === patternId || !excludedPatternIds?.has(pattern.id)) &&
          (!frontendComponentsOnly ||
            !frontendComponentIds ||
            usesOnlyComponents(
              pattern.layoutModel.layout,
              frontendComponentIds,
            )),
      ),
    );
  }, [allPatterns, frontendComponentIds, frontendComponentsOnly, patternId]);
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
    return <ListItem item={item} type={LayoutItemType.PATTERN} />;
  };

  return (
    <LibraryItemList<Pattern>
      items={patterns as PatternsList}
      folders={folders as FolderData}
      isLoading={isLoading || isFetching || foldersLoading || frontendsLoading}
      searchTerm={searchTerm}
      layoutType={LayoutItemType.PATTERN}
      topLevelLabel="Patterns"
      emptyMessage="No patterns yet. Right-click a component on a page and choose Create pattern."
      itemType="pattern"
      renderItem={renderItem}
    />
  );
};

export default PatternList;
