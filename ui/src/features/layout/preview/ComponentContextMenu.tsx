import { useCallback, useEffect } from 'react';
import { ContextMenu } from '@radix-ui/themes';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import { UnifiedMenu } from '@/components/UnifiedMenu';
import { LayerMenuItems } from '@/features/layout/layers/layerFacts';
import {
  detachLinkedPatternInLayout,
  duplicateNode,
  selectNodeCapability,
  selectNodeRegionStructure,
  shiftNode,
} from '@/features/layout/layoutModelSlice';
import ComponentContextMenuMoveInto from '@/features/layout/preview/ComponentContextMenuMoveInto';
import { SlotMenuItems } from '@/features/layout/preview/SlotContextMenu';
import { useStyleClipboard } from '@/features/styles/useStyleClipboard';
import { setDialogOpen } from '@/features/ui/dialogSlice';
import {
  selectEditorViewPortScale,
  selectSelectedComponentUuid,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';
import useCopyPasteComponents from '@/hooks/useCopyPasteComponents';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useExposedSlotOwner from '@/hooks/useExposedSlotOwner';
import useGetComponentName from '@/hooks/useGetComponentName';
import useProtectedDeleteNode from '@/hooks/useProtectedDeleteNode';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { isMarkerComponentType } from '@/services/pageVariants';
import {
  isLinkedPatternComponentType,
  useGetPatternsQuery,
} from '@/services/patterns';

import type React from 'react';
import type { ReactNode } from 'react';
import type { UnifiedMenuType } from '@/components/UnifiedMenu';
import type {
  ComponentNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';

// Template editor: a submenu with a slot's actions.
const SlotSubmenu: React.FC<{ slot: SlotNode; component: ComponentNode }> = ({
  slot,
  component,
}) => {
  const slotTitle = useGetComponentName(slot, component);
  return (
    <UnifiedMenu.Sub>
      <UnifiedMenu.SubTrigger>{slotTitle}</UnifiedMenu.SubTrigger>
      <UnifiedMenu.SubContent>
        <SlotMenuItems slot={slot} parentComponent={component} />
      </UnifiedMenu.SubContent>
    </UnifiedMenu.Sub>
  );
};

interface ComponentContextMenuProps {
  children: ReactNode;
  component: ComponentNode;
}

export const ComponentContextMenuContent: React.FC<
  Pick<ComponentContextMenuProps, 'component'> & {
    menuType?: UnifiedMenuType;
  }
> = ({ component, menuType = 'context' }) => {
  const dispatch = useAppDispatch();
  const { data: components } = useGetComponentsQuery();
  const componentName = useGetComponentName(component);
  const editorViewPortScale = useAppSelector(selectEditorViewPortScale);
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const { setSelectedComponent, unsetSelectedComponent } =
    useComponentSelection();
  const protectedDeleteNode = useProtectedDeleteNode();
  const componentUuid = component.uuid;
  const { copySelectedComponent, pasteAfterSelectedComponent } =
    useCopyPasteComponents();
  const { navigateToCodeEditor, navigateToPatternEditor } =
    useEditorNavigation();
  const styleClipboard = useStyleClipboard();
  // Content templates and page variants expose slots.
  const canExposeSlots = useExposedSlotOwner() !== null;

  // Check if this is a code component
  const [componentType] = (component.type || '').split('@');
  const isCodeComponent =
    componentType &&
    components &&
    components[componentType]?.source === 'Code component';
  const isExternal = Boolean(
    componentType &&
    components?.[componentType] &&
    'type' in components[componentType] &&
    components[componentType].type === 'external',
  );
  // The server's capabilities decide which operations are offered. For
  // example, it refuses deleting, duplicating or copying a page variant's
  // "Page content" marker, or a component whose slots contain it.
  const canRemove = useAppSelector((state) =>
    selectNodeCapability(state, componentUuid, 'remove'),
  );
  const canDuplicate = useAppSelector((state) =>
    selectNodeCapability(state, componentUuid, 'duplicate'),
  );
  const canCopy = useAppSelector((state) =>
    selectNodeCapability(state, componentUuid, 'copy'),
  );
  // Pasting after the component and moving it change its region's structure,
  // which the server locks for example in a non-default translation of an
  // exposed slot whose layout all translations share.
  const canChangeStructure = useAppSelector((state) =>
    selectNodeRegionStructure(state, componentUuid),
  );
  // Presentation only: a marker renders no element of its own to style.
  const isMarker = isMarkerComponentType(component.type);
  // A linked pattern renders its pattern's current tree. It is edited in the
  // pattern editor, or detached into a copy that is edited in place.
  const isLinkedPattern = isLinkedPatternComponentType(componentType);
  const linkedPatternId = isLinkedPattern
    ? componentType.substring('pattern.'.length)
    : undefined;
  const { data: patterns } = useGetPatternsQuery(
    isLinkedPattern ? undefined : skipToken,
  );
  const linkedPattern = linkedPatternId ? patterns?.[linkedPatternId] : null;

  const handleDeleteClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      if (componentUuid) {
        // Shared delete protection: the exposed-slot confirmation dialog owns
        // the deletion (and exposed slot cleanup) when this component hosts one.
        const deferredToDialog = protectedDeleteNode(componentUuid);
        if (!deferredToDialog) {
          unsetSelectedComponent();
        }
      }
      dispatch(unsetHoveredComponent());
    },
    [componentUuid, dispatch, unsetSelectedComponent, protectedDeleteNode],
  );

  const handleDuplicateClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());

      if (componentUuid) {
        dispatch(duplicateNode({ uuid: componentUuid }));
      }
    },
    [dispatch, componentUuid],
  );

  const handleCopyClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());

      if (componentUuid) {
        copySelectedComponent(componentUuid);
      }
    },
    [dispatch, componentUuid, copySelectedComponent],
  );

  const handlePasteClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());

      if (componentUuid) {
        pasteAfterSelectedComponent(componentUuid);
      }
    },
    [dispatch, componentUuid, pasteAfterSelectedComponent],
  );

  const handleMoveUpClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());

      dispatch(shiftNode({ uuid: componentUuid, direction: 'up' }));
    },
    [dispatch, componentUuid],
  );

  const handleMoveDownClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());

      dispatch(shiftNode({ uuid: componentUuid, direction: 'down' }));
    },
    [dispatch, componentUuid],
  );

  const handleCreatePatternClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      if (componentUuid !== selectedComponent) {
        setSelectedComponent(componentUuid);
      }
      dispatch(setDialogOpen('saveAsPattern'));
    },
    [componentUuid, dispatch, selectedComponent, setSelectedComponent],
  );

  const handleEditCodeClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      if (component.type && component.type.startsWith('js.')) {
        const machineNameAndVersion = component.type.substring(3);
        const [machineName] = machineNameAndVersion.split('@');
        navigateToCodeEditor(machineName);
      }
    },
    [component.type, navigateToCodeEditor],
  );

  const handleDetachClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      dispatch(unsetHoveredComponent());
      if (linkedPattern) {
        dispatch(
          detachLinkedPatternInLayout(
            { uuid: componentUuid, layoutModel: linkedPattern.layoutModel },
            setSelectedComponent,
          ),
        );
      }
    },
    [componentUuid, dispatch, linkedPattern, setSelectedComponent],
  );

  const handleEditPatternClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      navigateToPatternEditor(linkedPatternId);
    },
    [linkedPatternId, navigateToPatternEditor],
  );

  const closeContextMenu = () => {
    // @todo https://www.drupal.org/i/3506657: There has to be a better way to close the context menu than firing an esc key press.
    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escapeEvent);
  };

  useEffect(() => {
    // If the user zooms, close the context menu. Panning is no problem as the context menu prevents scrolling with the
    // mouse wheel, and it is closed automatically when panning via clicking the mouse.
    closeContextMenu();
  }, [editorViewPortScale]);

  return (
    <UnifiedMenu.Content
      aria-label={`Context menu for ${componentName}`}
      menuType={menuType}
      align="start"
      side="right"
    >
      <UnifiedMenu.Label>{componentName}</UnifiedMenu.Label>
      {/* Features' and extensions' items come before the built-in verbs. */}
      <LayerMenuItems node={component} />
      {isCodeComponent && !isExternal && (
        <PermissionCheck hasPermission="codeComponents">
          <UnifiedMenu.Item onClick={handleEditCodeClick}>
            Edit code
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      {isLinkedPattern && (
        <PermissionCheck hasPermission="patterns">
          <UnifiedMenu.Item onClick={handleEditPatternClick}>
            Edit pattern
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      {/* Detaching replaces the linked pattern, so it needs Delete's
          capability. It waits for the pattern's tree to load. */}
      {isLinkedPattern && canRemove && (
        <UnifiedMenu.Item onClick={handleDetachClick} disabled={!linkedPattern}>
          Detach from pattern
        </UnifiedMenu.Item>
      )}
      <UnifiedMenu.Separator />

      {canDuplicate && (
        <UnifiedMenu.Item onClick={handleDuplicateClick} shortcut="⌘ D">
          Duplicate
        </UnifiedMenu.Item>
      )}
      {canCopy && (
        <UnifiedMenu.Item onClick={handleCopyClick} shortcut="⌘ C">
          Copy
        </UnifiedMenu.Item>
      )}
      {canChangeStructure && (
        <UnifiedMenu.Item onClick={handlePasteClick} shortcut="⌘ V">
          Paste
        </UnifiedMenu.Item>
      )}
      {styleClipboard.active && !isMarker && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Item
            onClick={() => styleClipboard.copyStyles(componentUuid)}
            shortcut="⌘ ⌥ C"
          >
            Copy styles
          </UnifiedMenu.Item>
          {styleClipboard.canChange && (
            <>
              <UnifiedMenu.Item
                disabled={!styleClipboard.hasCopied}
                onClick={() => styleClipboard.pasteStyles(componentUuid)}
                shortcut="⌘ ⌥ V"
              >
                Paste styles
              </UnifiedMenu.Item>
              <UnifiedMenu.Item
                disabled={!styleClipboard.hasCopied}
                onClick={() =>
                  styleClipboard.pasteAndMergeStyles(componentUuid)
                }
              >
                Paste and merge styles
              </UnifiedMenu.Item>
              <UnifiedMenu.Item
                disabled={!component.styles}
                onClick={() => styleClipboard.removeAllStyles(componentUuid)}
              >
                Remove all styles
              </UnifiedMenu.Item>
            </>
          )}
        </>
      )}
      {canCopy && (
        <PermissionCheck hasPermission="patterns">
          <UnifiedMenu.Separator />
          <UnifiedMenu.Item onClick={handleCreatePatternClick}>
            Create pattern
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      {/* Template and page variant editors: each slot's actions. */}
      {canExposeSlots && component.slots.length > 0 && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Label>Slots</UnifiedMenu.Label>
          {component.slots.map((slot) => (
            <SlotSubmenu key={slot.id} slot={slot} component={component} />
          ))}
        </>
      )}

      {canChangeStructure && <UnifiedMenu.Separator />}
      {canChangeStructure && (
        <UnifiedMenu.Sub>
          <UnifiedMenu.SubTrigger>Move</UnifiedMenu.SubTrigger>
          <UnifiedMenu.SubContent>
            <UnifiedMenu.Item onClick={handleMoveUpClick}>
              Move up
            </UnifiedMenu.Item>
            <UnifiedMenu.Item onClick={handleMoveDownClick}>
              Move down
            </UnifiedMenu.Item>

            <UnifiedMenu.Separator />
            {components && Object.keys(components).length > 0 && (
              <ComponentContextMenuMoveInto
                component={component}
                components={components}
              />
            )}
          </UnifiedMenu.SubContent>
        </UnifiedMenu.Sub>
      )}
      {canRemove && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Item
            shortcut="⌫"
            color="red"
            onClick={handleDeleteClick}
          >
            Delete
          </UnifiedMenu.Item>
        </>
      )}
    </UnifiedMenu.Content>
  );
};

const ComponentContextMenu: React.FC<ComponentContextMenuProps> = ({
  children,
  component,
}) => {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
      <ComponentContextMenuContent component={component} />
    </ContextMenu.Root>
  );
};

export default ComponentContextMenu;
