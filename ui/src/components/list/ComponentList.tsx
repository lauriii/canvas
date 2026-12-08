import { useEffect, useMemo } from 'react';
import { useErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';
import { Box, Text } from '@radix-ui/themes';

import List from '@/components/list/List';
import ListItem from '@/components/list/ListItem';
import {
  getNoCodePatternId,
  getPatternsContainingComponent,
} from '@/features/pattern/noCodeComponentId';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { useActiveFrontendComponentIds } from '@/hooks/useActiveFrontendComponentIds';
import {
  useGetComponentsQuery,
  useGetFoldersQuery,
} from '@/services/componentAndLayout';
import { isMarkerComponentType } from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';

import LibraryItemList from './LibraryItemList';

import type { CanvasComponent, ComponentsList } from '@/types/Component';
import type { FolderData } from './FolderList';

interface ComponentListProps {
  searchTerm: string;
  visibility: ComponentVisibility;
}

export type ComponentVisibility =
  | 'all'
  | 'external-only'
  | 'non-external-only'
  | 'non-external-and-fallback-external';

const ComponentList = ({ searchTerm, visibility }: ComponentListProps) => {
  const { data: allComponents, error, isLoading } = useGetComponentsQuery();
  const {
    componentIds: activeFrontendComponentIds,
    error: frontendsError,
    isLoading: frontendsLoading,
  } = useActiveFrontendComponentIds();
  // The pattern editor must not offer its pattern's own no-code component, or
  // a component that contains it: a component cannot contain itself.
  const { patternId } = useParams();
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !patternId,
  });
  const excludedPatternIds = useMemo(
    () =>
      patternId
        ? getPatternsContainingComponent(patternId, patterns ?? {})
        : null,
    [patternId, patterns],
  );
  // Markers (e.g. the page variant "Page content" marker) are intrinsic
  // placeholders managed by Canvas: they are never offered in the library.
  // Memoized: a fresh object on every render would remount the whole list on
  // unrelated re-renders, dropping in-flight clicks on its menu items.
  const components = useMemo(
    () =>
      allComponents
        ? Object.fromEntries(
            Object.entries(allComponents).filter(
              ([id]) =>
                !isMarkerComponentType(id) &&
                !excludedPatternIds?.has(getNoCodePatternId(id) ?? ''),
            ),
          )
        : allComponents,
    [allComponents, excludedPatternIds],
  );
  const {
    data: folders,
    error: foldersError,
    isLoading: foldersLoading,
  } = useGetFoldersQuery();
  const { showBoundary } = useErrorBoundary();
  const visibleComponents = useMemo(() => {
    if (visibility === 'all') {
      return components;
    }

    return Object.fromEntries(
      Object.entries(components ?? {}).filter(([, component]) => {
        if (visibility === 'external-only') {
          return (
            component.library === 'primary_components' &&
            component.type === 'external' &&
            (activeFrontendComponentIds === null ||
              activeFrontendComponentIds.has(component.id))
          );
        }
        if (visibility === 'non-external-only') {
          return (
            component.library !== 'primary_components' ||
            component.type !== 'external'
          );
        }
        return (
          component.library !== 'primary_components' ||
          component.type !== 'external' ||
          component.hasFallbackImplementation === true
        );
      }),
    );
  }, [activeFrontendComponentIds, components, visibility]);

  // Elements are built into Canvas, such as the grid. They are listed apart
  // from the site's components, above its folders.
  const [elements, siteComponents] = useMemo(() => {
    const isElement = ([, component]: [string, CanvasComponent]) =>
      component.library === 'elements';
    const entries = Object.entries(visibleComponents ?? {});
    const term = searchTerm.toLowerCase();
    return [
      Object.fromEntries(
        entries
          .filter(isElement)
          .filter(([, c]) => c.name.toLowerCase().includes(term)),
      ),
      Object.fromEntries(entries.filter((entry) => !isElement(entry))),
    ];
  }, [searchTerm, visibleComponents]);

  useEffect(() => {
    if (error || foldersError || frontendsError) {
      showBoundary(error || foldersError || frontendsError);
    }
  }, [error, foldersError, frontendsError, showBoundary]);

  const renderItem = (item: CanvasComponent) => {
    return <ListItem item={item} type={LayoutItemType.COMPONENT} />;
  };

  return (
    <>
      {Object.keys(elements).length > 0 && (
        <Box mb="2" data-testid="canvas-library-elements">
          <Text as="div" size="1" weight="medium" color="gray" mx="2" my="1">
            Elements
          </Text>
          <List
            items={elements as ComponentsList}
            type={LayoutItemType.COMPONENT}
            renderItem={renderItem}
          />
        </Box>
      )}
      <LibraryItemList<CanvasComponent>
        items={siteComponents as ComponentsList}
        folders={folders as FolderData}
        isLoading={isLoading || foldersLoading || frontendsLoading}
        searchTerm={searchTerm}
        layoutType={LayoutItemType.COMPONENT}
        topLevelLabel="Components"
        itemType="component"
        renderItem={renderItem}
      />
    </>
  );
};

export default ComponentList;
