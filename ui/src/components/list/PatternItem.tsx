import { ContextMenu } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import PermissionCheck from '@/components/PermissionCheck';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import { selectActivePanel } from '@/features/ui/primaryPanelSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useOpenSharedPart, {
  CHANGE_FOR_NEW_USES,
} from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';

import type React from 'react';
import type { Pattern } from '@/types/Pattern';

const PatternItem: React.FC<{
  pattern: Pattern;
  onMenuOpenChange: (open: boolean) => void;
  disabled: boolean;
  insertMenuItem?: React.ReactNode;
  menuTitleItems?: React.ReactNode;
  // Edit's Library ("Add"): Insert, plus "Edit pattern" under "Change for all
  // pages" for users who may edit patterns.
  insertOnly?: boolean;
  // "Hide in Edit mode" or "Show in Edit mode", where the Edit-mode kit is
  // chosen.
  editModeMenuItem?: React.ReactNode;
  // Where the Edit-mode kit is chosen: marks a pattern hidden in Edit mode.
  trailingContent?: React.ReactNode;
}> = (props) => {
  const {
    pattern,
    onMenuOpenChange,
    disabled,
    insertMenuItem,
    menuTitleItems,
    insertOnly = false,
    editModeMenuItem,
    trailingContent,
  } = props;
  const dispatch = useAppDispatch();
  const activePanel = useAppSelector(selectActivePanel);
  const { urlForPatternEditor } = useEditorNavigation();
  const openSharedPart = useOpenSharedPart();
  const { hasPermission: hasEditPermission } = usePreviewAsEditor();

  const handleEditClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    openSharedPart(urlForPatternEditor(pattern.id));
  };

  const handleRenameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    dispatch(
      setDialogWithDataOpen({
        operation: 'renamePatternConfirm',
        data: pattern,
      }),
    );
  };

  const handleDeleteClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    dispatch(
      setDialogWithDataOpen({
        operation: 'deletePatternConfirm',
        data: pattern,
      }),
    );
  };

  // Edit's Library only inserts. Users who may not edit patterns, and
  // builders previewing Edit as an editor, get no other item. A pattern is
  // copied into the page when added, so a change to it reaches new uses only.
  // Users who choose the Edit-mode kit in Edit also get its toggle.
  const insertOnlyMenuItems = (
    <>
      {menuTitleItems}
      {insertMenuItem}
      {editModeMenuItem}
      {hasEditPermission('patterns') && (
        <>
          <UnifiedMenu.Separator />
          <UnifiedMenu.Label>{CHANGE_FOR_NEW_USES}</UnifiedMenu.Label>
          <UnifiedMenu.Item onClick={handleEditClick}>
            Edit pattern
          </UnifiedMenu.Item>
        </>
      )}
    </>
  );

  const managementMenuItems = (
    <>
      {menuTitleItems}
      {activePanel === 'library' && insertMenuItem}
      <PermissionCheck
        hasPermission="patterns"
        denied={
          <UnifiedMenu.Item disabled>No actions available</UnifiedMenu.Item>
        }
      >
        <UnifiedMenu.Item onClick={handleEditClick}>
          Edit pattern
        </UnifiedMenu.Item>
        <UnifiedMenu.Item onClick={handleRenameClick}>Rename</UnifiedMenu.Item>
        <UnifiedMenu.Item color="red" onClick={handleDeleteClick}>
          Delete pattern
        </UnifiedMenu.Item>
      </PermissionCheck>
      {editModeMenuItem}
    </>
  );

  const menuItems = insertOnly ? insertOnlyMenuItems : managementMenuItems;

  return (
    <ContextMenu.Root key={pattern.id} onOpenChange={onMenuOpenChange}>
      <ContextMenu.Trigger>
        <SidebarNode
          title={pattern.name}
          variant="pattern"
          disabled={disabled}
          trailingContent={trailingContent}
          dropdownMenuContent={
            <UnifiedMenu.Content menuType="dropdown">
              {menuItems}
            </UnifiedMenu.Content>
          }
          onMenuOpenChange={onMenuOpenChange}
          draggable={true}
        />
      </ContextMenu.Trigger>
      <UnifiedMenu.Content menuType="context" align="start" side="right">
        {menuItems}
      </UnifiedMenu.Content>
    </ContextMenu.Root>
  );
};

export default PatternItem;
