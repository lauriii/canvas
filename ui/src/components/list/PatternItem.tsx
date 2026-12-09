import { ContextMenu } from '@radix-ui/themes';

import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import usePatternActions from '@/features/pattern/usePatternActions';
import { CHANGE_FOR_NEW_USES } from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';

import type React from 'react';
import type { Pattern } from '@/types/Pattern';

/**
 * A pattern in the Library ("Add").
 *
 * Its menu inserts it, plus "Edit pattern" under "Change for new uses" for
 * users who may edit patterns. Build's Patterns section manages them.
 */
const PatternItem: React.FC<{
  pattern: Pattern;
  onMenuOpenChange: (open: boolean) => void;
  disabled: boolean;
  insertMenuItem?: React.ReactNode;
  menuTitleItems?: React.ReactNode;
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
    editModeMenuItem,
    trailingContent,
  } = props;
  const actions = usePatternActions();
  const { hasPermission: hasEditPermission } = usePreviewAsEditor();

  const handleEditClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    actions.edit(pattern);
  };

  // Users who may not edit patterns, and builders previewing Edit as an
  // editor, get only Insert. A pattern is copied into the page when added, so
  // a change to it reaches new uses only. Users who choose the Edit-mode kit
  // in Edit also get its toggle.
  const menuItems = (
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
