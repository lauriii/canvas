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

// Dialogs, popovers, menus and the options of a select. Most of them are
// portaled to the end of the document, out of the element that opens them.
const POPUPS = [
  // E.g. the transform panel of a prop.
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(', ');

const CONTROLS = `[${SKIP_COMPONENT_SHORTCUTS_ATTRIBUTE}], ${POPUPS}`;

// The attribute of the context menu of a component: its items act on the
// component, and show the shortcuts (⌫, ⌘C) that do the same.
// @see ui/src/features/layout/preview/ComponentContextMenu.tsx
export const COMPONENT_MENU_ATTRIBUTE = 'data-canvas-component-menu';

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
  closest(event, CONTROLS) && !closest(event, `[${COMPONENT_MENU_ATTRIBUTE}]`);

/**
 * Tells whether a key was pressed in an edit that is not applied yet.
 *
 * Undo and redo skip it: the browser's own undo of a text input applies
 * there instead. The selects, menus and popovers of such an edit are portaled
 * out of it, so a key pressed in any of them counts while an edit that is not
 * applied is open.
 */
export const isKeyInUnappliedDraft = (event: KeyboardEvent): boolean =>
  closest(event, `[${UNAPPLIED_DRAFT_ATTRIBUTE}]`) ||
  (closest(event, POPUPS) &&
    document.querySelector(`[${UNAPPLIED_DRAFT_ATTRIBUTE}]`) !== null);

// The options of the shortcuts that act on the selected component.
export const componentShortcutOptions: Options = {
  ignoreEventWhen: isKeyForControl,
};
