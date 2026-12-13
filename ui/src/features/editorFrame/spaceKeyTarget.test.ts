import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  isSpaceKeyForTarget,
  trackInputModality,
} from '@/features/editorFrame/spaceKeyTarget';

const fromHtml = (html: string, selector: string) => {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container.querySelector(selector);
};

const pressKey = (
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, code: key, bubbles: true, ...init }),
  );

const clickWithPointer = () => document.dispatchEvent(new Event('pointerdown'));

// A segmented control option, as the Style tab renders it.
const radio = () =>
  fromHtml(
    '<div role="radiogroup"><button role="radio">Hover</button></div>',
    '[role="radio"]',
  );

// A component overlay in the preview, with the attributes dnd-kit adds.
const overlay = () =>
  fromHtml(
    '<div role="button" tabindex="0" aria-roledescription="draggable" data-canvas-overlay="true"></div>',
    'div',
  );

describe('isSpaceKeyForTarget', () => {
  let stopTracking: () => void;
  beforeEach(() => {
    stopTracking = trackInputModality();
    pressKey('Tab');
  });
  afterEach(() => stopTracking());

  it.each([
    ['a native button', '<button>Save</button>', 'button'],
    [
      'a segmented control option',
      '<div role="radiogroup"><button role="radio">Hover</button></div>',
      '[role="radio"]',
    ],
    [
      'an element inside a button',
      '<button><span>Save</span></button>',
      'span',
    ],
    ['a menu item', '<div role="menuitem">Delete</div>', '[role="menuitem"]'],
    ['a switch', '<div role="switch"></div>', '[role="switch"]'],
    ['the Canvas AI input host', '<deep-chat></deep-chat>', 'deep-chat'],
  ])('leaves Space to %s', (_label, html, selector) => {
    expect(isSpaceKeyForTarget(fromHtml(html, selector))).toBe(true);
  });

  it.each([
    ['the document body', document.body],
    ['a component overlay', overlay()],
    ['no target', null],
  ])('pans the canvas from %s', (_label, target) => {
    expect(isSpaceKeyForTarget(target)).toBe(false);
  });

  it('pans the canvas from a control clicked with a pointer', () => {
    clickWithPointer();
    expect(isSpaceKeyForTarget(radio())).toBe(false);
    // Modifier keys and shortcuts are not keyboard navigation.
    pressKey('Shift', { shiftKey: true });
    pressKey('z', { ctrlKey: true });
    pressKey(' ', { code: 'Space' });
    // As the component context menu closes itself.
    pressKey('Escape', {}, document);
    expect(isSpaceKeyForTarget(radio())).toBe(false);
    // The Canvas AI input still gets its spaces.
    expect(
      isSpaceKeyForTarget(fromHtml('<deep-chat></deep-chat>', 'deep-chat')),
    ).toBe(true);
  });

  it('leaves Space to a control once the keyboard is used again', () => {
    clickWithPointer();
    pressKey('ArrowRight');
    expect(isSpaceKeyForTarget(radio())).toBe(true);
    // A component overlay reached with the keyboard still pans.
    expect(isSpaceKeyForTarget(overlay())).toBe(false);
  });
});
