import { useCallback } from 'react';
import clsx from 'clsx';
import { useDraggable } from '@dnd-kit/core';
import { CollapsibleContent } from '@radix-ui/react-collapsible';
import * as Collapsible from '@radix-ui/react-collapsible';
import {
  ExclamationTriangleIcon,
  TriangleDownIcon,
  TriangleRightIcon,
} from '@radix-ui/react-icons';
import { Box, Flex, Tooltip } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import LayersDropZone from '@/features/layout/layers/LayersDropZone';
import SlotLayer from '@/features/layout/layers/SlotLayer';
import ComponentContextMenu, {
  ComponentContextMenuContent,
} from '@/features/layout/preview/ComponentContextMenu';
import { useHasDegradedStyles } from '@/features/styles/StylesPageNotice';
import {
  selectCollapsedLayers,
  selectComponentIsSelected,
  selectIsComponentHovered,
  setHoveredComponent,
  toggleCollapsedLayer,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';
import useGetComponentName from '@/hooks/useGetComponentName';
import { isMarkerComponentType } from '@/services/pageVariants';

import type React from 'react';
import type { CollapsibleTriggerProps } from '@radix-ui/react-collapsible';
import type {
  ComponentNode,
  LayoutNode,
} from '@/features/layout/layoutModelSlice';

import styles from './ComponentLayer.module.css';

interface ComponentLayerProps {
  component: ComponentNode;
  children?: false | React.ReactElement<CollapsibleTriggerProps>;
  indent: number;
  parentNode?: LayoutNode;
  index: number;
  disableDrop?: boolean;
  // The server locks the structure of the region that holds this component:
  // it may not be dragged, and nothing may be dropped next to or into it.
  structureLocked?: boolean;
}

const ComponentLayer: React.FC<ComponentLayerProps> = ({
  component,
  indent,
  index,
  disableDrop = false,
  structureLocked = false,
}) => {
  const dispatch = useAppDispatch();
  const isHovered = useAppSelector((state) => {
    return selectIsComponentHovered(state, component.uuid);
  });
  const collapsedLayers = useAppSelector(selectCollapsedLayers);
  const { handleComponentSelection } = useComponentSelection();

  const componentId = component.uuid;
  const isCollapsed = collapsedLayers.includes(componentId);
  const nodeName = useGetComponentName(component);
  const hasDegradedStyles = useHasDegradedStyles(component);
  const isSelected = useAppSelector((state) =>
    selectComponentIsSelected(state, componentId),
  );
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `${component.uuid}_layers`,
    disabled: structureLocked,
    data: {
      origin: 'layers',
      component: component,
      name: nodeName,
    },
  });

  const handleItemClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      handleComponentSelection(componentId, event.metaKey);
    },
    [handleComponentSelection, componentId],
  );

  const handleItemMouseEnter = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      if (!isDragging) {
        dispatch(setHoveredComponent(componentId));
      }
    },
    [dispatch, componentId, isDragging],
  );

  const handleItemMouseLeave = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      dispatch(unsetHoveredComponent());
    },
    [dispatch],
  );

  const handleItemDragStart = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.stopPropagation();
      dispatch(unsetHoveredComponent());
    },
    [dispatch],
  );

  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
    },
    [],
  );

  const handleOpenChange = () => {
    dispatch(toggleCollapsedLayer(componentId));
  };

  return (
    <Box
      {...listeners}
      {...attributes}
      ref={setNodeRef}
      role="treeitem"
      // A row that may not be dragged can still be selected: dnd-kit marks a
      // disabled draggable as aria-disabled, which would hide that.
      aria-disabled={false}
      aria-roledescription={
        structureLocked ? 'Component' : 'Draggable component'
      }
      data-canvas-uuid={componentId}
      data-canvas-type={component.nodeType}
      data-canvas-selected={isSelected}
      onClick={handleItemClick}
      onDragStart={handleItemDragStart}
      onContextMenu={handleContextMenu}
      aria-labelledby={`layer-${componentId}-name`}
      position="relative"
    >
      <ComponentContextMenu component={component}>
        <Collapsible.Root
          className="canvas--collapsible-root"
          open={!isCollapsed}
          onOpenChange={handleOpenChange}
          data-canvas-uuid={component.uuid}
        >
          <SidebarNode
            id={`layer-${componentId}-name`}
            onMouseEnter={handleItemMouseEnter}
            onMouseLeave={handleItemMouseLeave}
            className="canvas-drag-handle"
            title={nodeName}
            draggable={!structureLocked}
            variant={
              isMarkerComponentType(component.type) ? 'marker' : 'component'
            }
            hovered={isHovered}
            selected={isSelected}
            disabled={disableDrop || isDragging}
            open={component.slots.length ? !isCollapsed : false}
            dropdownMenuContent={
              <ComponentContextMenuContent
                component={component}
                menuType="dropdown"
              />
            }
            indent={indent}
            leadingContent={
              <Flex>
                <Box width="var(--space-4)" mr="1">
                  {component.slots.length > 0 ? (
                    <Collapsible.Trigger
                      asChild={true}
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <button
                        aria-label={
                          isCollapsed
                            ? `Expand component tree`
                            : `Collapse component tree`
                        }
                      >
                        {isCollapsed ? (
                          <TriangleRightIcon />
                        ) : (
                          <TriangleDownIcon />
                        )}
                      </button>
                    </Collapsible.Trigger>
                  ) : (
                    <Box />
                  )}
                </Box>
                {hasDegradedStyles && (
                  <Tooltip content="Uses styles that are no longer available">
                    <Flex
                      align="center"
                      mr="1"
                      data-testid="canvas-layer-style-warning"
                    >
                      <ExclamationTriangleIcon
                        color="var(--amber-10)"
                        aria-label="Uses styles that are no longer available"
                      />
                    </Flex>
                  </Tooltip>
                )}
              </Flex>
            }
          />
          {component.slots.length > 0 && (
            <CollapsibleContent
              className={clsx({
                [styles.componentChildrenSelected]: isSelected,
                [styles.componentChildrenDisabled]: disableDrop || isDragging,
              })}
            >
              {component.slots.map((slot) => (
                <SlotLayer
                  key={slot.id}
                  slot={slot}
                  indent={indent + 1}
                  parentNode={component}
                  disableDrop={disableDrop || isDragging}
                  structureLocked={structureLocked}
                />
              ))}
            </CollapsibleContent>
          )}
        </Collapsible.Root>
      </ComponentContextMenu>
      {!isDragging && !disableDrop && !structureLocked && (
        <>
          {index === 0 && (
            <LayersDropZone
              layer={component}
              position={'top'}
              indent={indent}
            />
          )}
          <LayersDropZone
            layer={component}
            position={'bottom'}
            indent={indent}
          />
        </>
      )}
    </Box>
  );
};

export default ComponentLayer;
