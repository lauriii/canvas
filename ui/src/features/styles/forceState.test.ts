import { describe, expect, it } from 'vitest';

import { forcedStateCss } from '@/features/styles/forceState';

// jsdom parses neither `@layer` nor nested rules, so the rules are built by
// hand, with the properties a browser's CSSOM gives them.
type Rule = Record<string, unknown>;
const style = (
  selectorText: string,
  cssText: string,
  cssRules: Rule[] = [],
) => ({
  selectorText,
  style: { cssText },
  cssRules,
  cssText: `${selectorText} { ${cssText} }`,
});
const group = (prelude: string, cssRules: Rule[]) => ({
  cssText: `${prelude} { }`,
  cssRules,
});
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
        : { ownerNode: null, cssRules: rules },
    ),
  }) as unknown as Document;

describe('forcedStateCss', () => {
  it('copies a Tailwind hover rule into its layer, without (hover: hover)', () => {
    const doc = documentWith([
      group('@layer utilities', [
        group('@media (hover:hover)', [
          style('.hover\\:p-4:hover', 'padding: 1rem;'),
        ]),
      ]),
    ]);
    expect(forcedStateCss(doc, 'hover')).toBe(
      '@layer utilities { .hover\\:p-4[data-canvas-force-state~="hover"] { padding: 1rem; } }',
    );
  });

  it('keeps other media conditions and nested selectors', () => {
    const doc = documentWith([
      group('@media (min-width: 40rem) and (hover: hover)', [
        style('.md\\:hover\\:p-8:hover', 'padding: 2rem;'),
      ]),
      style('.card', 'color: black;', [
        style('&:hover', '', [
          group('@media (hover: hover)', [
            { style: { cssText: 'color: red;' }, cssText: 'color: red;' },
          ]),
        ]),
      ]),
      style('.hover\\:underline', 'text-decoration: underline;'),
    ]);
    expect(forcedStateCss(doc, 'hover')).toBe(
      [
        '@media (min-width: 40rem) { .md\\:hover\\:p-8[data-canvas-force-state~="hover"] { padding: 2rem; } }',
        '.card { &[data-canvas-force-state~="hover"] { color: red; } }',
      ].join('\n'),
    );
  });

  it('tells focus from focus-visible, and skips unreadable stylesheets', () => {
    const doc = documentWith(() => {
      throw new DOMException('Cross-origin', 'SecurityError');
    }, [
      style('.focus\\:ring:focus', 'outline: 2px solid;'),
      style('.focus-visible\\:ring:focus-visible', 'outline: 3px solid;'),
    ]);
    expect(forcedStateCss(doc, 'focus')).toBe(
      '.focus\\:ring[data-canvas-force-state~="focus"] { outline: 2px solid; }',
    );
    expect(forcedStateCss(doc, 'focus-visible')).toBe(
      '.focus-visible\\:ring[data-canvas-force-state~="focus-visible"] { outline: 3px solid; }',
    );
  });
});
