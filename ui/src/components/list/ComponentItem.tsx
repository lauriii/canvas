import { ContextMenu } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import { isGridType } from '@/features/grid/gridLayout';
import { getNoCodePatternId } from '@/features/pattern/noCodeComponentId';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import { selectActivePanel } from '@/features/ui/primaryPanelSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { useGetPatternsQuery } from '@/services/patterns';

import type React from 'react';
import type { CanvasComponent } from '@/types/Component';

const ComponentItem: React.FC<{
  component: CanvasComponent;
  onMenuOpenChange: (open: boolean) => void;
  disabled: boolean;
  insertMenuItem?: React.ReactNode;
  menuTitleItems?: React.ReactNode;
}> = (props) => {
  const {
    component,
    onMenuOpenChange,
    disabled,
    insertMenuItem,
    menuTitleItems,
  } = props;
  const dispatch = useAppDispatch();
  const activePanel = useAppSelector(selectActivePanel);
  const { navigateToNoCodeComponentEditor } = useEditorNavigation();
  // A no-code component is edited in the component editor, like a code
  // component is edited in the code editor.
  const noCodePatternId = getNoCodePatternId(component.id);
  // Renaming and deleting a no-code component reuse the pattern dialogs.
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !noCodePatternId,
  });
  const pattern = noCodePatternId ? patterns?.[noCodePatternId] : undefined;

  const handleEditClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (noCodePatternId) {
      navigateToNoCodeComponentEditor(noCodePatternId);
    }
  };

  const openPatternDialog =
    (operation: 'renamePatternConfirm' | 'deletePatternConfirm') =>
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (pattern) {
        dispatch(setDialogWithDataOpen({ operation, data: pattern }));
      }
    };

  const menuItems =
    activePanel === 'library' || noCodePatternId ? (
      <>
        {activePanel === 'library' && insertMenuItem}
        {noCodePatternId && (
          <PermissionCheck hasPermission="patterns">
            <UnifiedMenu.Item onClick={handleEditClick}>
              Edit component
            </UnifiedMenu.Item>
            <UnifiedMenu.Item
              onClick={openPatternDialog('renamePatternConfirm')}
              disabled={!pattern}
            >
              Rename
            </UnifiedMenu.Item>
            <UnifiedMenu.Item
              color="red"
              onClick={openPatternDialog('deletePatternConfirm')}
              disabled={!pattern}
            >
              Delete component
            </UnifiedMenu.Item>
          </PermissionCheck>
        )}
      </>
    ) : null;

  const sidebarNode = (
    <SidebarNode
      title={component.name}
      variant={
        isGridType(component.id)
          ? 'element'
          : (component as CanvasComponent).source === 'Blocks'
            ? 'dynamicComponent'
            : 'component'
      }
      disabled={disabled}
      broken={component.broken}
      onMenuOpenChange={onMenuOpenChange}
      draggable={true}
      {...(menuItems && {
        dropdownMenuContent: (
          <UnifiedMenu.Content menuType="dropdown">
            {menuTitleItems}
            {menuItems}
          </UnifiedMenu.Content>
        ),
      })}
    />
  );

  if (!menuItems) {
    return sidebarNode;
  }

  return (
    <ContextMenu.Root key={component.id} onOpenChange={onMenuOpenChange}>
      <ContextMenu.Trigger>{sidebarNode}</ContextMenu.Trigger>
      <UnifiedMenu.Content menuType="context" align="start" side="right">
        {menuTitleItems}
        {menuItems}
      </UnifiedMenu.Content>
    </ContextMenu.Root>
  );
};

export default ComponentItem;
