import { useCallback, useEffect, useRef } from 'react';
import { ContextMenu } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import { UnifiedMenu } from '@/components/UnifiedMenu';
import { duplicateNode, shiftNode } from '@/features/layout/layoutModelSlice';
import { componentSubtreeMatchesType } from '@/features/layout/layoutUtils';
import ComponentContextMenuMoveInto from '@/features/layout/preview/ComponentContextMenuMoveInto';
import { SlotMenuItems } from '@/features/layout/preview/SlotContextMenu';
import useComponentSlotEntry from '@/features/no-code-component/useComponentSlotEntry';
import useIsNoCodeComponentContext from '@/features/no-code-component/useIsNoCodeComponentContext';
import { getNoCodePatternId } from '@/features/pattern/noCodeComponentId';
import { setDialogOpen } from '@/features/ui/dialogSlice';
import {
  EditorFrameContext,
  selectComponentIsSelected,
  selectEditorFrameContext,
  selectEditorViewPortScale,
  selectIsMultiSelect,
  selectSelectedComponentUuid,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';
import useCopyPasteComponents from '@/hooks/useCopyPasteComponents';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useGetComponentName from '@/hooks/useGetComponentName';
import useProtectedDeleteNode from '@/hooks/useProtectedDeleteNode';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { isMarkerComponentType } from '@/services/pageVariants';

import type React from 'react';
import type { ReactNode } from 'react';
import type { UnifiedMenuType } from '@/components/UnifiedMenu';
import type {
  ComponentNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';

// Template editor and synced pattern editor: a submenu with a slot's actions.
const SlotSubmenu: React.FC<{ slot: SlotNode; component: ComponentNode }> = ({
  slot,
  component,
}) => {
  const slotTitle = useGetComponentName(slot, component);
  const componentSlot = useComponentSlotEntry(slot, component);
  return (
    <UnifiedMenu.Sub>
      <UnifiedMenu.SubTrigger>
        {componentSlot?.definition.label ?? slotTitle}
      </UnifiedMenu.SubTrigger>
      <UnifiedMenu.SubContent>
        <SlotMenuItems slot={slot} parentComponent={component} />
      </UnifiedMenu.SubContent>
    </UnifiedMenu.Sub>
  );
};

// Rendered inside the menu, so it exists only while the menu is open. The
// Escape key press closes the topmost layer, which then is this menu, so it
// cannot close another popover or dialog.
const CloseOnZoom = () => {
  const editorViewPortScale = useAppSelector(selectEditorViewPortScale);
  const openedAtScale = useRef(editorViewPortScale);

  useEffect(() => {
    if (editorViewPortScale === openedAtScale.current) {
      return;
    }
    // If the user zooms, close the context menu. Panning is no problem as the context menu prevents scrolling with the
    // mouse wheel, and it is closed automatically when panning via clicking the mouse.
    // @todo https://www.drupal.org/i/3506657: There has to be a better way to close the context menu than firing an esc key press.
    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escapeEvent);
  }, [editorViewPortScale]);

  return null;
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
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  // Patterns and components are created from one component and its
  // descendants, so they cannot be created from a multi-selection.
  const isInMultiSelection = useAppSelector(
    (state) =>
      selectIsMultiSelect(state) &&
      selectComponentIsSelected(state, component.uuid),
  );
  const { setSelectedComponent, unsetSelectedComponent } =
    useComponentSelection();
  const protectedDeleteNode = useProtectedDeleteNode();
  const componentUuid = component.uuid;
  const { copySelectedComponent, pasteAfterSelectedComponent } =
    useCopyPasteComponents();
  const { navigateToCodeEditor, navigateToNoCodeComponentEditor } =
    useEditorNavigation();
  const isTemplateContext =
    useAppSelector(selectEditorFrameContext) === EditorFrameContext.TEMPLATE;
  const isNoCodeComponentContext = useIsNoCodeComponentContext();

  // Check if this is a code component
  const [componentType] = (component.type || '').split('@');
  const isCodeComponent =
    componentType &&
    components &&
    components[componentType]?.source === 'Code component';
  // A no-code component is a synced pattern, edited in the component editor.
  const noCodePatternId = getNoCodePatternId(componentType);
  const isExternal = Boolean(
    componentType &&
    components?.[componentType] &&
    'type' in components[componentType] &&
    components[componentType].type === 'external',
  );
  // Markers (e.g. a page variant's "Page content" marker) are intrinsic: they
  // can only be repositioned, so every other mutating operation is hidden.
  // The same applies to any ancestor whose slots contain a marker: deleting or
  // duplicating it would delete or duplicate the marker with it.
  const isMarker = componentSubtreeMatchesType(
    component,
    isMarkerComponentType,
  );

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

  const handleCreateComponentClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      if (componentUuid !== selectedComponent) {
        setSelectedComponent(componentUuid);
      }
      dispatch(setDialogOpen('saveAsComponent'));
    },
    [componentUuid, dispatch, selectedComponent, setSelectedComponent],
  );

  // Like "Edit code", this navigates directly: layout changes auto-save on the
  // server, so there is nothing to save first.
  const handleEditComponentClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      if (noCodePatternId) {
        navigateToNoCodeComponentEditor(noCodePatternId);
      }
    },
    [noCodePatternId, navigateToNoCodeComponentEditor],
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

  return (
    <UnifiedMenu.Content
      aria-label={`Context menu for ${componentName}`}
      menuType={menuType}
      align="start"
      side="right"
    >
      <CloseOnZoom />
      <UnifiedMenu.Label>{componentName}</UnifiedMenu.Label>
      {isCodeComponent && !isExternal && (
        <PermissionCheck hasPermission="codeComponents">
          <UnifiedMenu.Item onClick={handleEditCodeClick}>
            Edit code
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      {noCodePatternId && (
        <PermissionCheck hasPermission="patterns">
          <UnifiedMenu.Item onClick={handleEditComponentClick}>
            Edit component
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      <UnifiedMenu.Separator />

      {!isMarker && (
        <UnifiedMenu.Item onClick={handleDuplicateClick} shortcut="⌘ D">
          Duplicate
        </UnifiedMenu.Item>
      )}
      {!isMarker && (
        <UnifiedMenu.Item onClick={handleCopyClick} shortcut="⌘ C">
          Copy
        </UnifiedMenu.Item>
      )}
      <UnifiedMenu.Item onClick={handlePasteClick} shortcut="⌘ V">
        Paste
      </UnifiedMenu.Item>
      {!isMarker && (
        <PermissionCheck hasPermission="patterns">
          <UnifiedMenu.Separator />
          {isInMultiSelection ? (
            <>
              <UnifiedMenu.Item disabled>
                Create pattern (select one component)
              </UnifiedMenu.Item>
              <UnifiedMenu.Item disabled>
                Create component (select one component)
              </UnifiedMenu.Item>
            </>
          ) : (
            <>
              <UnifiedMenu.Item onClick={handleCreatePatternClick}>
                Create pattern
              </UnifiedMenu.Item>
              <UnifiedMenu.Item onClick={handleCreateComponentClick}>
                Create component
              </UnifiedMenu.Item>
            </>
          )}
        </PermissionCheck>
      )}
      <UnifiedMenu.Separator />

      {/* Template editor and synced pattern editor: each slot's actions. */}
      {(isTemplateContext || isNoCodeComponentContext) &&
        component.slots.length > 0 && (
          <>
            <UnifiedMenu.Label>Slots</UnifiedMenu.Label>
            {component.slots.map((slot) => (
              <SlotSubmenu key={slot.id} slot={slot} component={component} />
            ))}
            <UnifiedMenu.Separator />
          </>
        )}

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
      {!isMarker && (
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
