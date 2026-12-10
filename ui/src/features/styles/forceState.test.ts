import { describe, expect, it } from 'vitest';

import { forceStates, removeForcedRules } from '@/features/styles/forceState';

// jsdom parses neither `@layer` nor nested rules, so the rules are built by
// hand, with the properties a browser's CSSOM gives them. An inserted rule
// keeps its text.
type Rule = Record<string, unknown>;
const holder = <T extends Rule>(rule: T, cssRules: Rule[]) => ({
  ...rule,
  cssRules,
  insertRule(text: string, index: number) {
    cssRules.splice(index, 0, { cssText: text });
    return index;
  },
  deleteRule(index: number) {
    cssRules.splice(index, 1);
  },
});
const style = (selectorText: string, cssText: string, cssRules: Rule[] = []) =>
  holder(
    {
      selectorText,
      style: { cssText },
      cssText: `${selectorText} { ${cssText} }`,
    },
    cssRules,
  );
const group = (prelude: string, cssRules: Rule[]) =>
  holder({ cssText: `${prelude} { }` }, cssRules);
const documentWith = (...sheets: Array<Rule[] | (() => never)>) =>
  ({
    styleSheets: sheets.map((rules) =>
      typeof rules === 'function'
        ? {
            ownerNode: null,
            get cssRules() {
              return rules();
            },
          }
        : holder({ ownerNode: null }, rules),
    ),
  }) as unknown as Document;
const texts = (rules: Rule[]) => rules.map((rule) => rule.cssText);

describe('forceStates', () => {
  it('copies a Tailwind hover rule right after it, without (hover: hover)', () => {
    const layer = [
      group('@media (hover:hover)', [
        style('.hover\\:p-4:hover', 'padding: 1rem;'),
      ]),
      style('.disabled\\:p-0:disabled', 'padding: 0;'),
    ];
    const doc = documentWith([group('@layer utilities', layer)]);
    const added = forceStates(doc, ['hover'], new WeakSet());
    // Before the later rule of equal specificity, which still wins.
    expect(texts(layer)).toEqual([
      '@media (hover:hover) { }',
      '.hover\\:p-4[data-canvas-force-state~="hover"] { padding: 1rem; }',
      '.disabled\\:p-0:disabled { padding: 0; }',
    ]);
    removeForcedRules(added);
    expect(texts(layer)).toEqual([
      '@media (hover:hover) { }',
      '.disabled\\:p-0:disabled { padding: 0; }',
    ]);
  });

  it('keeps other media conditions and nested selectors', () => {
    const hover = style('&:hover', '', [
      group('@media (hover: hover)', [
        { style: { cssText: 'color: red;' }, cssText: 'color: red;' },
      ]),
    ]);
    const card = style('.card', 'color: black;', [hover]);
    const rules = [
      group('@media (min-width: 40rem) and (hover: hover)', [
        style('.md\\:hover\\:p-8:hover', 'padding: 2rem;'),
      ]),
      card,
      style('.hover\\:underline', 'text-decoration: underline;'),
    ];
    forceStates(documentWith(rules), ['hover'], new WeakSet());
    expect(texts(rules)).toEqual([
      '@media (min-width: 40rem) and (hover: hover) { }',
      '@media (min-width: 40rem) { .md\\:hover\\:p-8[data-canvas-force-state~="hover"] { padding: 2rem; } }',
      '.card { color: black; }',
      '.hover\\:underline { text-decoration: underline; }',
    ]);
    expect(texts(card.cssRules)).toEqual([
      '&:hover {  }',
      '&[data-canvas-force-state~="hover"] { color: red; }',
    ]);
  });

  it('tells focus from focus-visible, and skips unreadable and handled stylesheets', () => {
    const rules = [
      style('.focus\\:ring:focus', 'outline: 2px solid;'),
      style('.focus-visible\\:ring:focus-visible', 'outline: 3px solid;'),
    ];
    const doc = documentWith(() => {
      throw new DOMException('Cross-origin', 'SecurityError');
    }, rules);
    const handled = new WeakSet<CSSStyleSheet>();
    forceStates(doc, ['focus', 'focus-visible'], handled);
    expect(texts(rules)).toEqual([
      '.focus\\:ring:focus { outline: 2px solid; }',
      '.focus\\:ring[data-canvas-force-state~="focus"] { outline: 2px solid; }',
      '.focus-visible\\:ring:focus-visible { outline: 3px solid; }',
      '.focus-visible\\:ring[data-canvas-force-state~="focus-visible"] { outline: 3px solid; }',
    ]);
    expect(forceStates(doc, ['focus'], handled)).toEqual([]);
  });
});
