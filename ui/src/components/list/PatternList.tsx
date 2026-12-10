import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';

import ListItem from '@/components/list/ListItem';
import {
  canChooseEditModeKit,
  choosesEditModeKitInEdit,
  describeItemInEditMode,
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
  // Build's canvas editors: every pattern is listed, including those hidden in
  // Edit mode. Otherwise, as in Edit, those are left out, unless the user
  // chooses them there (see choosesEditModeKitInEdit()).
  includeHidden?: boolean;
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

/**
 * Returns the patterns a Library lists, and whether it chooses the kit.
 *
 * Edit's Library leaves out patterns hidden in Edit mode, for everyone, so
 * Edit shows exactly what editors get. Users who choose that in Edit's Library
 * keep hidden patterns listed, to show them again. Build's canvas editors list
 * them all.
 *
 * Also tells Edit's Library which tab to open on: how many patterns Edit
 * offers, hidden ones left out whoever lists them.
 *
 * @see Library
 */
export const useListedPatterns = ({
  frontendComponentsOnly = false,
  includeHidden = false,
}: {
  frontendComponentsOnly?: boolean;
  includeHidden?: boolean;
}) => {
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
    data: folders,
    error: foldersError,
    isLoading: foldersLoading,
  } = useGetFoldersQuery();
  const choosesInEdit =
    !includeHidden &&
    choosesEditModeKitInEdit() &&
    canChooseEditModeKit('pattern');
  const { patterns, offeredCount } = useMemo(() => {
    if (!allPatterns) {
      return { patterns: allPatterns, offeredCount: 0 };
    }
    const forFrontend = (list: PatternsList): PatternsList =>
      !frontendComponentsOnly || !frontendComponentIds
        ? list
        : Object.fromEntries(
            Object.entries(list).filter(([, pattern]) =>
              usesOnlyComponents(
                pattern.layoutModel.layout,
                frontendComponentIds,
              ),
            ),
          );
    const offeredPatterns = forFrontend(
      offeredInEditMode('pattern', allPatterns, folders),
    );
    return {
      patterns:
        includeHidden || choosesInEdit
          ? forFrontend(allPatterns)
          : offeredPatterns,
      offeredCount: Object.keys(offeredPatterns).length,
    };
  }, [
    allPatterns,
    choosesInEdit,
    folders,
    frontendComponentIds,
    frontendComponentsOnly,
    includeHidden,
  ]);

  return {
    patterns,
    // How many of the listed patterns Edit offers. Edit's Library opens on
    // Patterns by this, even when it also lists hidden patterns to choose
    // from.
    offeredCount,
    folders,
    // Edit's Library chooses the Edit-mode kit for users who choose it there.
    editModeKind: choosesInEdit ? ('pattern' as const) : null,
    error: error || foldersError || frontendsError,
    isLoading: isLoading || isFetching || foldersLoading || frontendsLoading,
  };
};

const PatternList = ({
  searchTerm,
  frontendComponentsOnly = false,
  includeHidden = false,
}: PatternListProps) => {
  const { patterns, folders, editModeKind, error, isLoading } =
    useListedPatterns({ frontendComponentsOnly, includeHidden });
  const { showBoundary } = useErrorBoundary();

  useEffect(() => {
    if (error) {
      showBoundary(error);
    }
  }, [error, showBoundary]);

  const renderItem = (item: Pattern) => {
    return (
      <ListItem
        item={item}
        type={LayoutItemType.PATTERN}
        inEditMode={
          editModeKind
            ? describeItemInEditMode(editModeKind, item, folders)
            : undefined
        }
        // Build lists what Edit doesn't offer too, and marks it.
        hiddenFromEditors={
          includeHidden &&
          describeItemInEditMode('pattern', item, folders).hidden
        }
      />
    );
  };

  return (
    <LibraryItemList<Pattern>
      items={patterns as PatternsList}
      folders={folders as FolderData}
      isLoading={isLoading}
      searchTerm={searchTerm}
      layoutType={LayoutItemType.PATTERN}
      topLevelLabel="Patterns"
      itemType="pattern"
      renderItem={renderItem}
      editModeKind={editModeKind}
    />
  );
};

export default PatternList;
