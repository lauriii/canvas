import { useParams } from 'react-router';
import { ContextMenu, HoverCard, Text } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import { componentExistsInLayout } from '@/features/layout/layoutUtils';
import {
  openDeleteDialog,
  openInLayoutDialog,
  openRemoveFromComponentsDialog,
  openRenameDialog,
} from '@/features/ui/codeComponentDialogSlice';
import { selectActivePanel } from '@/features/ui/primaryPanelSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useOpenSharedPart, {
  CHANGE_FOR_ALL_PAGES,
} from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';

import type { CodeComponentSerialized } from '@/types/CodeComponent';
import type { JSComponent } from '@/types/Component';

export function removeJsPrefix(input: string): string {
  if (input.startsWith('js.')) {
    return input.substring(3);
  }
  return input;
}

// Helper to get the correct id for a component
export function getComponentId(
  component: JSComponent | CodeComponentSerialized,
): string {
  // JSComponent has id, CodeComponentSerialized has machineName
  return (component as any).id || (component as any).machineName;
}

interface CodeComponentItemProps {
  component: JSComponent | CodeComponentSerialized;
  exposed: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  insertMenuItem?: React.ReactNode;
  menuTitleItems?: React.ReactNode;
  // Edit's Library ("Add"): Insert, plus "Edit <name> code" under "Change for
  // all pages" for users who may edit code components.
  insertOnly?: boolean;
  // "Hide in Edit mode" or "Show in Edit mode", where the Edit-mode kit is
  // chosen.
  editModeMenuItem?: React.ReactNode;
  // Where the Edit-mode kit is chosen: marks a component hidden in Edit mode.
  trailingContent?: React.ReactNode;
}

const CodeComponentItem: React.FC<CodeComponentItemProps> = ({
  component,
  exposed,
  onMenuOpenChange = () => {},
  disabled = false,
  insertMenuItem,
  menuTitleItems,
  insertOnly = false,
  editModeMenuItem,
  trailingContent,
}) => {
  const dispatch = useAppDispatch();
  const componentId = getComponentId(component);
  const machineName = removeJsPrefix(componentId);
  const layout = useAppSelector(selectLayout);
  const {
    codeComponentId: selectedComponent,
    entityId,
    previewEntityId,
    patternId,
  } = useParams();
  // "Component in use" checks the layout open on this route: a page template,
  // a content template with preview content, or a pattern. Other routes, such
  // as the Build home and the code editor, open no layout: the store can still
  // hold the layout of a route left earlier, which says nothing about where
  // the component is used. There, Delete relies on the server's usage check.
  const routeHasLayout = !!(entityId || previewEntityId || patternId);
  const isComponentInLayout =
    routeHasLayout && componentExistsInLayout(layout, componentId);
  const { urlForCodeEditor } = useEditorNavigation();
  const openSharedPart = useOpenSharedPart();
  const { hasPermission: hasEditPermission } = usePreviewAsEditor();
  const activePanel = useAppSelector(selectActivePanel);
  const isExternal = component.type === 'external';

  // Menu item handlers
  const handleRemoveFromComponentsClick = (
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    if (isComponentInLayout) {
      dispatch(openInLayoutDialog());
    } else {
      dispatch(
        openRemoveFromComponentsDialog(component as CodeComponentSerialized),
      );
    }
  };
  const handleRenameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    dispatch(openRenameDialog(component as CodeComponentSerialized));
  };
  const handleDeleteClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isComponentInLayout) {
      dispatch(openInLayoutDialog());
    } else {
      dispatch(openDeleteDialog(component as CodeComponentSerialized));
    }
  };
  const handleEditClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    openSharedPart(urlForCodeEditor(machineName));
  };

  // Edit's Library only inserts. The code is shared by every page that uses
  // the component, so the link to it is set apart and says so. It is hidden
  // while previewing Edit as an editor. Users who choose the Edit-mode kit in
  // Edit also get its toggle.
  const insertOnlyMenuItems = (
    <>
      {insertMenuItem}
      {editModeMenuItem}
      {!isExternal && hasEditPermission('codeComponents') && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Label>{CHANGE_FOR_ALL_PAGES}</UnifiedMenu.Label>
          <UnifiedMenu.Item onClick={handleEditClick}>
            Edit {component.name} code
          </UnifiedMenu.Item>
        </>
      )}
    </>
  );

  // Menu items for exposed code components. External components offer no
  // management actions: the external application owns their implementation,
  // name, and status, and the synchronization would revert any change.
  const exposedMenuItems = (
    <>
      {activePanel === 'library' && insertMenuItem}
      {isExternal ? (
        activePanel !== 'library' && (
          <UnifiedMenu.Item disabled>No actions available</UnifiedMenu.Item>
        )
      ) : (
        <PermissionCheck
          hasPermission="codeComponents"
          denied={
            activePanel !== 'library' && (
              <UnifiedMenu.Item disabled>No actions available</UnifiedMenu.Item>
            )
          }
        >
          <UnifiedMenu.Item onClick={handleRemoveFromComponentsClick}>
            Remove from components
          </UnifiedMenu.Item>
          <UnifiedMenu.Item onClick={handleEditClick}>
            Edit code
          </UnifiedMenu.Item>
          <UnifiedMenu.Item onClick={handleRenameClick}>
            Rename
          </UnifiedMenu.Item>
        </PermissionCheck>
      )}
      {activePanel === 'library' && editModeMenuItem}
    </>
  );

  // Menu items for non-exposed code components
  const nonExposedMenuItems = (
    <PermissionCheck
      hasPermission="codeComponents"
      denied={
        <UnifiedMenu.Item disabled>No actions available</UnifiedMenu.Item>
      }
    >
      {!isExternal && (
        <UnifiedMenu.Item onClick={handleEditClick}>Edit code</UnifiedMenu.Item>
      )}
      {!isExternal && (
        <UnifiedMenu.Item onClick={handleRenameClick}>Rename</UnifiedMenu.Item>
      )}
      {/* @todo: Add this item back in https://drupal.org/i/3524274.}
      {/* <UnifiedMenu.Item*/}
      {/*  onClick={(e: React.MouseEvent<HTMLDivElement>) => {*/}
      {/*    e.stopPropagation();*/}
      {/*    handleAddToComponentsClick(component);*/}
      {/*  }}*/}
      {/*>*/}
      {/*  Add to components*/}
      {/*</UnifiedMenu.Item>*/}
      <UnifiedMenu.Separator />
      {/* If the delete form is present, the component is safe to delete. */}
      {'links' in component && component?.links?.['delete-form'] ? (
        <UnifiedMenu.Item color="red" onClick={handleDeleteClick}>
          Delete
        </UnifiedMenu.Item>
      ) : (
        <UnifiedMenu.Item color="gray" disabled={true}>
          <HoverCard.Root>
            <HoverCard.Trigger onClick={(e) => e.stopPropagation()}>
              <Text as="span">Delete</Text>
            </HoverCard.Trigger>
            <HoverCard.Content>
              <Text as="p">Cannot delete components that are being used.</Text>
            </HoverCard.Content>
          </HoverCard.Root>
        </UnifiedMenu.Item>
      )}
    </PermissionCheck>
  );

  const menuContent = insertOnly
    ? insertOnlyMenuItems
    : exposed
      ? exposedMenuItems
      : nonExposedMenuItems;

  return (
    <ContextMenu.Root key={componentId} onOpenChange={onMenuOpenChange}>
      <ContextMenu.Trigger>
        <SidebarNode
          key={componentId}
          title={component.name}
          variant={exposed ? 'component' : 'code'}
          disabled={disabled}
          trailingContent={trailingContent}
          dropdownMenuContent={
            <UnifiedMenu.Content menuType="dropdown">
              {menuTitleItems}
              {menuContent}
            </UnifiedMenu.Content>
          }
          selected={machineName === selectedComponent}
          onMenuOpenChange={onMenuOpenChange}
          draggable={true}
          to={
            activePanel === 'code' && !isExternal
              ? urlForCodeEditor(machineName)
              : undefined
          }
        />
      </ContextMenu.Trigger>
      <UnifiedMenu.Content menuType="context" align="start" side="right">
        {menuTitleItems}
        {menuContent}
      </UnifiedMenu.Content>
    </ContextMenu.Root>
  );
};

export default CodeComponentItem;
