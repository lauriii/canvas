// Controls that Space activates. A Space press on one of these belongs to the
// control, not to the editor's Space-to-pan hotkey. Form fields and content
// editable elements are already skipped by useHotkeys itself.
const SPACE_ACTIVATED_CONTROLS = [
  'button',
  'summary',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
].join(', ');

// Keys that don't count as keyboard use on their own, so pressing them (or a
// shortcut such as Ctrl+Z) after a click doesn't hand Space to the clicked
// control.
const MODIFIER_KEYS = ['Alt', 'Control', 'Meta', 'Shift'];

// Whether the user's last input was the keyboard rather than a pointer. A
// mouse click leaves focus on the clicked button, but Space then still pans.
// It lives in the module, so it survives the editor frame remounting.
let lastInputWasKeyboard = true;

const onPointerDown = () => {
  lastInputWasKeyboard = false;
};

const onKeyDown = (event: KeyboardEvent) => {
  // A key press targets the focused element, or the body. A keydown on the
  // document itself is synthetic, such as the Escape that closes the
  // component context menu.
  if (
    !(event.target instanceof Element) ||
    event.code === 'Space' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    MODIFIER_KEYS.includes(event.key)
  ) {
    return;
  }
  lastInputWasKeyboard = true;
};

/**
 * Tracks whether the user's last input was the keyboard or a pointer.
 *
 * `:focus-visible` can't tell them apart here: Chromium makes the focused
 * element match it as soon as a key is pressed, before the Space keydown
 * reaches any listener.
 *
 * @returns
 *   A function that stops tracking.
 */
export function trackInputModality(doc: Document = document): () => void {
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('keydown', onKeyDown, true);
  return () => {
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('keydown', onKeyDown, true);
  };
}

/**
 * Whether a Space key event should be left to its target.
 *
 * The editor frame uses Space (held) to pan the canvas. It listens in the
 * capture phase and prevents the default action, which would stop Space from
 * pressing a focused button, radio, switch or menu item. This returns TRUE for
 * those targets when the user reached them with the keyboard, so the pan
 * hotkey skips them. After a mouse click, Space pans the canvas even though
 * the clicked control keeps focus. Requires trackInputModality().
 *
 * The preview overlays carry `role="button"` from dnd-kit, but they are the
 * canvas itself: Space on them always pans.
 *
 * Canvas AI's input lives in the shadow DOM of a `<deep-chat>` element. The
 * event target is then the host element, which useHotkeys does not recognize
 * as a form field, so it is matched by tag name.
 */
export function isSpaceKeyForTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.tagName === 'DEEP-CHAT') {
    return true;
  }
  if (target.closest('[data-canvas-overlay]') !== null) {
    return false;
  }
  return (
    lastInputWasKeyboard && target.closest(SPACE_ACTIVATED_CONTROLS) !== null
  );
}
