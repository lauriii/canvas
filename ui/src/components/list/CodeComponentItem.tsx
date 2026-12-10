import { useParams } from 'react-router';
import { ContextMenu } from '@radix-ui/themes';

import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useOpenSharedPart, {
  CHANGE_FOR_ALL_PAGES,
} from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useWorkspaceMode from '@/hooks/useWorkspaceMode';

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
  onMenuOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  insertMenuItem?: React.ReactNode;
  menuTitleItems?: React.ReactNode;
  // "Hide in Edit mode" or "Show in Edit mode", where the Edit-mode kit is
  // chosen.
  editModeMenuItem?: React.ReactNode;
  // Where the Edit-mode kit is chosen: marks a component hidden in Edit mode.
  trailingContent?: React.ReactNode;
}

/**
 * A code component in the Library ("Add").
 *
 * Its menu inserts it, plus "Edit code component" under "Change for all
 * pages" for users who may edit code components. In Build's editors it is
 * "Edit code", as in the component's menu there, without the warning: Build
 * is where shared parts change. Build's Code components section manages
 * them.
 */
const CodeComponentItem: React.FC<CodeComponentItemProps> = ({
  component,
  onMenuOpenChange = () => {},
  disabled = false,
  insertMenuItem,
  menuTitleItems,
  editModeMenuItem,
  trailingContent,
}) => {
  const componentId = getComponentId(component);
  const machineName = removeJsPrefix(componentId);
  const { codeComponentId: selectedComponent } = useParams();
  const { urlForCodeEditor } = useEditorNavigation();
  const openSharedPart = useOpenSharedPart();
  const { hasPermission: hasEditPermission } = usePreviewAsEditor();
  const isExternal = component.type === 'external';
  const isBuild = useWorkspaceMode().mode === 'build';

  const handleEditClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    openSharedPart(urlForCodeEditor(machineName));
  };

  // The code is shared by every page that uses the component, so the link to
  // it is set apart and says so. It is hidden while previewing Edit as an
  // editor. External components have no link: the external application owns
  // their implementation. Users who choose the Edit-mode kit in Edit also get
  // its toggle.
  const menuContent = (
    <>
      {insertMenuItem}
      {editModeMenuItem}
      {!isExternal && hasEditPermission('codeComponents') && (
        <>
          <UnifiedMenu.Separator />
          {isBuild ? (
            <UnifiedMenu.Item onClick={handleEditClick}>
              Edit code
            </UnifiedMenu.Item>
          ) : (
            <>
              <UnifiedMenu.Label>{CHANGE_FOR_ALL_PAGES}</UnifiedMenu.Label>
              <UnifiedMenu.Item onClick={handleEditClick}>
                Edit code component
              </UnifiedMenu.Item>
            </>
          )}
        </>
      )}
    </>
  );

  return (
    <ContextMenu.Root key={componentId} onOpenChange={onMenuOpenChange}>
      <ContextMenu.Trigger>
        <SidebarNode
          key={componentId}
          title={component.name}
          variant="component"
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
