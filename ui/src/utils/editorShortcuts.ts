import type { Options } from 'react-hotkeys-hook';

/**
 * Which keys the editor's keyboard shortcuts leave to the element in focus.
 *
 * The shortcuts listen on the document (react-hotkeys-hook), which skips form
 * fields (input, textarea, select) only. A key pressed on any other control
 * would reach them too: Backspace on a button in the Settings panel would
 * delete the selected component.
 *
 * @see ui/src/features/editorFrame/EditorFrame.tsx
 * @see ui/src/components/UndoRedo.tsx
 */

// The attribute of the Settings panel: its controls edit the selected
// component, they do not act on it.
// @see ui/src/components/panel/ContextualPanel.tsx
export const SKIP_COMPONENT_SHORTCUTS_ATTRIBUTE =
  'data-canvas-skip-component-shortcuts';

// The attribute of an element that holds an edit that is not applied yet,
// such as the transform panel of a prop. An undo or a redo there would
// change the stored layout under the edit, or render the element anew and
// drop the edit.
// @see ui/src/components/form/components/drupal/AdapterConfigPanel.tsx
export const UNAPPLIED_DRAFT_ATTRIBUTE = 'data-canvas-unapplied-draft';

const CONTROLS = [
  `[${SKIP_COMPONENT_SHORTCUTS_ATTRIBUTE}]`,
  // Dialogs and popovers, such as the transform panel of a prop. Most of
  // them are portaled out of the Settings panel.
  '[role="dialog"]',
  '[role="alertdialog"]',
  // Menus and the options of a select, also portaled.
  '[role="menu"]',
  '[role="listbox"]',
].join(', ');

const closest = (event: KeyboardEvent, selector: string): boolean =>
  event.target instanceof Element && event.target.closest(selector) !== null;

/**
 * Tells whether a key was pressed on a control that is not the canvas.
 *
 * The keys of the shortcuts that act on the selected component (delete,
 * copy, paste) belong to the control that has the focus when it is in the
 * Settings panel, a dialog or a menu.
 */
export const isKeyForControl = (event: KeyboardEvent): boolean =>
  closest(event, CONTROLS);

/**
 * Tells whether a key was pressed in an edit that is not applied yet.
 *
 * Undo and redo skip it: the browser's own undo of a text input applies
 * there instead.
 */
export const isKeyInUnappliedDraft = (event: KeyboardEvent): boolean =>
  closest(event, `[${UNAPPLIED_DRAFT_ATTRIBUTE}]`);

// The options of the shortcuts that act on the selected component.
export const componentShortcutOptions: Options = {
  ignoreEventWhen: isKeyForControl,
};
