import { useId } from 'react';
import {
  ComponentInstanceIcon,
  EyeOpenIcon,
  Pencil1Icon,
} from '@radix-ui/react-icons';
import {
  Button,
  Flex,
  IconButton,
  SegmentedControl,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import useWorkspaceMode from '@/hooks/useWorkspaceMode';

import type { WorkspaceMode } from '@/hooks/useWorkspaceMode';

import styles from './ModeSwitch.module.css';

export const EDIT_TOOLTIP =
  "Edit pages and content. Changes stay on the page you're editing.";
export const BUILD_TOOLTIP =
  'Build the parts every page uses: components, templates, patterns and the brand kit.';
export const PREVIEW_AS_EDITOR_TOOLTIP =
  "Preview as editor: see Edit as people who can't change shared parts see it.";

/**
 * Switches between Edit and Build, for users who may build.
 *
 * The URL decides the mode, so switching navigates: Edit goes back to the
 * page, and Build goes to the Build home.
 *
 * In Edit, builders can also preview Edit as an editor. While they do, the
 * switch makes way for a "Previewing as editor" label and a button to stop,
 * as editors have no switch.
 *
 * @see useWorkspaceMode()
 * @see usePreviewAsEditor()
 */
const ModeSwitch = () => {
  const { mode, canSwitch, switchMode } = useWorkspaceMode();
  const { canPreviewAsEditor, isPreviewingAsEditor, setPreviewAsEditor } =
    usePreviewAsEditor();
  const editDescriptionId = useId();
  const buildDescriptionId = useId();
  if (!canSwitch) {
    return null;
  }
  if (isPreviewingAsEditor) {
    return (
      <Flex
        align="center"
        gap="2"
        className={styles.previewAsEditor}
        data-accent-color="amber"
        role="status"
        data-testid="canvas-preview-as-editor"
      >
        <EyeOpenIcon aria-hidden="true" />
        <Text size="1" weight="medium">
          Previewing as editor
        </Text>
        <Button
          size="1"
          variant="soft"
          onClick={() => setPreviewAsEditor(false)}
        >
          Stop previewing
        </Button>
      </Flex>
    );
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
      {canPreviewAsEditor && (
        <Tooltip content={PREVIEW_AS_EDITOR_TOOLTIP}>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            aria-label="Preview as editor"
            onClick={() => setPreviewAsEditor(true)}
          >
            <EyeOpenIcon />
          </IconButton>
        </Tooltip>
      )}
    </span>
  );
};

export default ModeSwitch;
