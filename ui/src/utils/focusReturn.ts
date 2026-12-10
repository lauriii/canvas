/**
 * Returns what should take focus back when a dialog closes, given what had
 * focus as it opened.
 *
 * A dialog opened from a menu item, e.g. "Rename…" in a row's "⋯" menu,
 * would give focus back to the item, which closed with its menu: focus then
 * falls to the page's start. The menu's trigger takes it instead, the
 * trigger of the outermost menu for an item of a submenu.
 *
 * @param element
 *   What had focus as the dialog opened.
 *
 * @return
 *   The element to focus, or null when nothing had focus.
 */
export const getFocusReturnTarget = (
  element: Element | null,
): HTMLElement | null => {
  let target =
    element instanceof HTMLElement && element !== document.body
      ? element
      : null;
  // Radix labels a menu with its trigger.
  let menu = target?.closest('[role="menu"]');
  while (target && menu) {
    const triggerId = menu.getAttribute('aria-labelledby');
    const trigger = triggerId ? document.getElementById(triggerId) : null;
    if (!trigger) {
      break;
    }
    target = trigger;
    menu = target.closest('[role="menu"]');
  }
  return target;
};

/**
 * Gives focus back to what `getFocusReturnTarget()` returned, or, when it is
 * gone, to its row's "⋯" button, or its row.
 *
 * A row's buttons can be rendered again while a dialog is open, e.g. after
 * a rename: the row, found again by its id, still takes focus.
 *
 * @param target
 *   What getFocusReturnTarget() returned as the dialog opened.
 * @param rowId
 *   (optional) The data-row-id of the row it was in.
 *
 * @return
 *   Whether something took focus.
 */
export const returnFocus = (
  target: HTMLElement | null,
  rowId?: string | null,
): boolean => {
  if (target?.isConnected) {
    target.focus();
    return true;
  }
  const row = rowId
    ? document.querySelector<HTMLElement>(
        `[data-row-id="${CSS.escape(rowId)}"]`,
      )
    : null;
  if (!row) {
    return false;
  }
  const button = row.querySelector<HTMLElement>('[aria-haspopup="menu"]');
  (button ?? row).focus();
  return true;
};
