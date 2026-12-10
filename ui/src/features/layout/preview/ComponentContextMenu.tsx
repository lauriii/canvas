import { useCallback, useEffect, useRef } from 'react';
import { ContextMenu } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import { UnifiedMenu } from '@/components/UnifiedMenu';
import { duplicateNode, shiftNode } from '@/features/layout/layoutModelSlice';
import { componentSubtreeMatchesType } from '@/features/layout/layoutUtils';
import ComponentContextMenuMoveInto from '@/features/layout/preview/ComponentContextMenuMoveInto';
import { SlotMenuItems } from '@/features/layout/preview/SlotContextMenu';
import { setDialogOpen } from '@/features/ui/dialogSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
  selectEditorViewPortScale,
  selectSelectedComponentUuid,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import useComponentSelection from '@/hooks/useComponentSelection';
import useCopyPasteComponents from '@/hooks/useCopyPasteComponents';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useGetComponentName from '@/hooks/useGetComponentName';
import useOpenSharedPart, {
  CHANGE_FOR_ALL_PAGES,
} from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useProtectedDeleteNode from '@/hooks/useProtectedDeleteNode';
import useWorkspaceMode from '@/hooks/useWorkspaceMode';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { isMarkerComponentType } from '@/services/pageVariants';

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

/**
 * The menu of a component in the preview and in Layers.
 *
 * In Edit it lists content actions, then, for users who may change them, the
 * shared parts the component uses under "Change for all pages", e.g. "Edit
 * code component", then Delete, which ends the menu as everywhere else.
 * "Edit code component" opens Build's code editor with ?from= set to the
 * page and this component, so "Back to <page>" selects it again. In Build
 * (templates, patterns and page templates) it is the full menu, with "Edit
 * code" first and each slot's actions.
 */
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
  const { urlForCodeEditor } = useEditorNavigation();
  const openSharedPart = useOpenSharedPart();
  const isTemplateContext =
    useAppSelector(selectEditorFrameContext) === EditorFrameContext.TEMPLATE;
  // Edit: content actions, then the shared parts this component uses, set
  // apart under "Change for all pages". Build: the full menu. Previewing Edit
  // as an editor hides what changes shared parts, such as "Create pattern".
  const isEditMode = useWorkspaceMode().mode === 'edit';
  const { hasPermission: hasEditPermission } = usePreviewAsEditor();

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

  const handleEditCodeClick = useCallback(
    (ev: React.MouseEvent<HTMLElement>) => {
      ev.stopPropagation();
      if (component.type && component.type.startsWith('js.')) {
        const machineNameAndVersion = component.type.substring(3);
        const [machineName] = machineNameAndVersion.split('@');
        // Back on the page, this component is selected.
        openSharedPart(urlForCodeEditor(machineName), componentUuid);
      }
    },
    [component.type, componentUuid, openSharedPart, urlForCodeEditor],
  );
  const canEditCode = isCodeComponent && !isExternal;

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

  // The zoom the menu was rendered at: only a change of it closes the menu.
  // On mount, the Escape would close whatever else is open, e.g. "Search
  // Build" opened while a preview loads.
  const renderedScale = useRef(editorViewPortScale);
  useEffect(() => {
    if (renderedScale.current === editorViewPortScale) {
      return;
    }
    renderedScale.current = editorViewPortScale;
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
      {!isEditMode && canEditCode && (
        <PermissionCheck hasPermission="codeComponents">
          <UnifiedMenu.Item onClick={handleEditCodeClick}>
            Edit code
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
      {!isMarker && hasEditPermission('patterns') && (
        <>
          <UnifiedMenu.Separator />
          {/* "…": a dialog asks for the pattern's name. */}
          <UnifiedMenu.Item onClick={handleCreatePatternClick}>
            Create pattern…
          </UnifiedMenu.Item>
        </>
      )}
      <UnifiedMenu.Separator />

      {/* Template editor: each slot's actions. */}
      {isTemplateContext && component.slots.length > 0 && (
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
      {/* Edit: the shared parts, before Delete, which ends every menu. */}
      {isEditMode && canEditCode && hasEditPermission('codeComponents') && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Label>{CHANGE_FOR_ALL_PAGES}</UnifiedMenu.Label>
          <UnifiedMenu.Item onClick={handleEditCodeClick}>
            Edit code component
          </UnifiedMenu.Item>
        </>
      )}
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
