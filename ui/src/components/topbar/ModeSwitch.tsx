import { useId } from 'react';
import { ComponentInstanceIcon, Pencil1Icon } from '@radix-ui/react-icons';
import {
  Flex,
  SegmentedControl,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import useWorkspaceMode from '@/hooks/useWorkspaceMode';

import type { WorkspaceMode } from '@/hooks/useWorkspaceMode';

import styles from './ModeSwitch.module.css';

export const EDIT_TOOLTIP =
  "Edit pages and content. Changes stay on the page you're editing.";
export const BUILD_TOOLTIP =
  'Build the parts every page uses: components, templates, patterns and the brand kit.';

/**
 * Switches between Edit and Build, for users who may build.
 *
 * The URL decides the mode, so switching navigates: Edit goes back to the
 * page, and Build goes to the Build home.
 *
 * @see useWorkspaceMode()
 */
const ModeSwitch = () => {
  const { mode, canSwitch, switchMode } = useWorkspaceMode();
  const editDescriptionId = useId();
  const buildDescriptionId = useId();
  if (!canSwitch) {
    return null;
  }
  return (
    // Build uses the violet accent, so the active mode is visible at a glance.
    <span
      className={styles.modeSwitch}
      data-accent-color={mode === 'build' ? 'violet' : 'blue'}
    >
      <SegmentedControl.Root
        size="1"
        value={mode}
        onValueChange={(value) => switchMode(value as WorkspaceMode)}
        aria-label="Mode"
      >
        {/* The tooltips wrap the labels: on an item, the tooltip trigger's
            data-state would replace the item's, and hide the active mode.
            They open on hover only, so the items also describe themselves
            to keyboard and screen reader users. */}
        <SegmentedControl.Item
          value="edit"
          aria-describedby={editDescriptionId}
        >
          <Tooltip content={EDIT_TOOLTIP}>
            <Flex as="span" align="center" gap="1">
              <Pencil1Icon />
              Edit
            </Flex>
          </Tooltip>
        </SegmentedControl.Item>
        <SegmentedControl.Item
          value="build"
          aria-describedby={buildDescriptionId}
        >
          <Tooltip content={BUILD_TOOLTIP}>
            <Flex as="span" align="center" gap="1">
              <ComponentInstanceIcon />
              Build
            </Flex>
          </Tooltip>
        </SegmentedControl.Item>
      </SegmentedControl.Root>
      <VisuallyHidden id={editDescriptionId}>{EDIT_TOOLTIP}</VisuallyHidden>
      <VisuallyHidden id={buildDescriptionId}>{BUILD_TOOLTIP}</VisuallyHidden>
    </span>
  );
};

export default ModeSwitch;
