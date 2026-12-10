import { afterEach, describe, expect, it } from 'vitest';

import { getFocusReturnTarget, returnFocus } from '@/utils/focusReturn';

const html = (markup: string) => {
  document.body.innerHTML = markup;
};
const byId = (id: string) => document.getElementById(id)!;

describe('getFocusReturnTarget and returnFocus', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it("gives a menu item's focus to its menu's trigger, the outermost one for a submenu", () => {
    html(`
      <div data-row-id="card"><button id="more" aria-haspopup="menu">More</button></div>
      <div role="menu" aria-labelledby="more">
        <div role="menuitem" id="sub" tabindex="-1">Move to</div>
      </div>
      <div role="menu" aria-labelledby="sub">
        <div role="menuitem" id="item" tabindex="-1">Menus</div>
      </div>
    `);
    expect(getFocusReturnTarget(byId('item'))).toBe(byId('more'));
    expect(getFocusReturnTarget(byId('more'))).toBe(byId('more'));
    expect(getFocusReturnTarget(document.body)).toBeNull();
  });

  it("focuses the row's menu button again when the one it had is gone", () => {
    html(
      '<table><tbody><tr data-row-id="card" tabindex="0"><td><button id="old" aria-haspopup="menu">More</button></td></tr></tbody></table>',
    );
    const old = byId('old');
    // The row is rendered again, e.g. after a rename.
    html(
      '<table><tbody><tr data-row-id="card" tabindex="0"><td><button id="new" aria-haspopup="menu">More</button></td></tr></tbody></table>',
    );
    expect(returnFocus(old, 'card')).toBe(true);
    expect(document.activeElement).toBe(byId('new'));
    expect(returnFocus(old, 'gone')).toBe(false);
  });
});
