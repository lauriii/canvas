import { useEffect, useId, useRef, useState } from 'react';
import {
  AvatarIcon,
  ComponentInstanceIcon,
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
  'Build templates, code components, patterns and the brand kit. Changes can reach many pages.';
export const PREVIEW_AS_EDITOR_TOOLTIP =
  'See this page the way people who only edit pages see it.';

/**
 * Switches between Edit and Build, for users who may build.
 *
 * The URL decides the mode, so switching navigates: Edit goes back to the
 * page, and Build goes to the last Build location, or else a Build section.
 *
 * In Edit, builders can also preview Edit as an editor. While they do, the
 * switch makes way for a "Previewing as editor" label and a button to stop,
 * as editors have no switch. In Build, the switch shows, without the
 * preview. Turning the preview on or off moves focus to the button that
 * undoes it, and a live region announces the change.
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
  const startPreviewRef = useRef<HTMLButtonElement>(null);
  const stopPreviewRef = useRef<HTMLButtonElement>(null);
  // Set when the user toggles the preview here, so focus only moves then.
  const hasToggledRef = useRef(false);
  const [announcement, setAnnouncement] = useState('');
  // Build shows the switch.
  const isPreviewing = isPreviewingAsEditor && mode === 'edit';

  // The button that was clicked unmounts, so focus moves to the one that
  // undoes it instead of falling back to the page.
  useEffect(() => {
    if (!hasToggledRef.current) {
      return;
    }
    hasToggledRef.current = false;
    (isPreviewing ? stopPreviewRef : startPreviewRef).current?.focus();
  }, [isPreviewing]);

  const togglePreview = (on: boolean) => {
    hasToggledRef.current = true;
    setAnnouncement(
      on ? 'Previewing as editor' : 'Stopped previewing as editor',
    );
    setPreviewAsEditor(on);
  };

  if (!canSwitch) {
    return null;
  }
  const content = isPreviewing ? (
    <Flex
      align="center"
      gap="2"
      className={styles.previewAsEditor}
      data-accent-color="amber"
      data-testid="canvas-preview-as-editor"
    >
      <AvatarIcon aria-hidden="true" />
      <Text size="1" weight="medium">
        Previewing as editor
      </Text>
      <Button
        ref={stopPreviewRef}
        size="1"
        variant="soft"
        onClick={() => togglePreview(false)}
      >
        Stop previewing
      </Button>
    </Flex>
  ) : (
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
      {canPreviewAsEditor && mode === 'edit' && (
        <Tooltip content={PREVIEW_AS_EDITOR_TOOLTIP}>
          {/* A person, not an eye: the eye is the top bar's Preview. Set
              apart from the switch, as a tool of its own. */}
          <IconButton
            ref={startPreviewRef}
            size="1"
            variant="ghost"
            color="gray"
            ml="1"
            aria-label="Preview as editor"
            onClick={() => togglePreview(true)}
          >
            <AvatarIcon />
          </IconButton>
        </Tooltip>
      )}
    </span>
  );
  return (
    <>
      {/* Mounted in both states, so screen readers announce its new text. */}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
      {content}
    </>
  );
};

export default ModeSwitch;
