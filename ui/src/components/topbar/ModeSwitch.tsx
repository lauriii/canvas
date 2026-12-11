import { SegmentedControl, Tooltip } from '@radix-ui/themes';

import useWorkspaceMode from '@/hooks/useWorkspaceMode';

import type { WorkspaceMode } from '@/features/ui/primaryPanelSlice';

/**
 * Switches between "edit" and "build" mode, for users who may build.
 */
const ModeSwitch = () => {
  const { mode, canSwitch, switchMode } = useWorkspaceMode();
  if (!canSwitch) {
    return null;
  }
  return (
    // The tooltip wraps the control: on an item, the tooltip trigger's
    // data-state would replace the item's, and hide which mode is active.
    <Tooltip content="Build mode adds templates, code components and the brand kit">
      <span>
        <SegmentedControl.Root
          size="1"
          value={mode}
          onValueChange={(value) => switchMode(value as WorkspaceMode)}
          aria-label="Mode"
        >
          <SegmentedControl.Item value="edit">Edit</SegmentedControl.Item>
          <SegmentedControl.Item value="build">Build</SegmentedControl.Item>
        </SegmentedControl.Root>
      </span>
    </Tooltip>
  );
};

export default ModeSwitch;
