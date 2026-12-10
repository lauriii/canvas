import { useEffect } from 'react';

import { getPreviewDocument } from '@/features/layout/preview/optimisticPreview';
import { useStyleElements } from '@/features/styles/stylePreview';
import { PART_SEPARATOR } from '@/features/styles/styleUtils';

/**
 * Forced interaction states: the Style tab shows an instance's hover and focus
 * look without a pointer over it or focus in it.
 *
 * The preview gets a copy of every rule that applies on such a state, with the
 * pseudo-class replaced by an attribute the editor sets on the instance. This
 * covers CSS built by Canvas and theme CSS alike, and changes only the
 * preview: nothing is stored, and published CSS is untouched.
 */

/** A pseudo-class the preview can force. */
export type ForcedState = 'hover' | 'focus-visible' | 'focus' | 'active';

/** Lists the forced states on an element, separated by spaces. */
export const FORCE_STATE_ATTRIBUTE = 'data-canvas-force-state';
const STYLE_ID = 'canvas-force-state';

/** Each stylesheet's copies, by state: a stylesheet replaced is a new key. */
const copies = new WeakMap<CSSStyleSheet, Partial<Record<string, string>>>();

const isStyleRule = (rule: CSSRule): rule is CSSStyleRule =>
  'selectorText' in rule;
const isGroupingRule = (rule: CSSRule): rule is CSSGroupingRule =>
  'cssRules' in rule;

/**
 * A grouping rule's prelude, such as `@layer utilities` or `@media (...)`.
 * `(hover: hover)` is dropped, so a forced hover shows on touch screens too.
 * NULL when nothing remains of a media query.
 */
function prelude(rule: CSSRule): string | null {
  const text = rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();
  const media = /^@media\s+/i.exec(text);
  if (!media || text.includes(',')) return text;
  const conditions = text
    .slice(media[0].length)
    .split(/\s+and\s+/i)
    .filter((condition) => !/^\(\s*hover\s*:\s*hover\s*\)$/i.test(condition));
  return conditions.length === 0 ? null : `@media ${conditions.join(' and ')}`;
}

const wrap = (preludes: string[], body: string): string =>
  preludes.reduceRight((inner, outer) => `${outer} { ${inner} }`, body);

/** A rule as text, with the state's pseudo-class replaced throughout. */
function copy(rule: CSSRule, replace: (selector: string) => string): string {
  const children = (rules: CSSRuleList | undefined) =>
    Array.from(rules ?? [])
      .map((child) => copy(child, replace))
      .join(' ');
  if (isStyleRule(rule)) {
    const body = [rule.style.cssText, children(rule.cssRules)]
      .filter(Boolean)
      .join(' ');
    return `${replace(rule.selectorText)} { ${body} }`;
  }
  if (isGroupingRule(rule)) {
    const outer = prelude(rule);
    return outer === null
      ? children(rule.cssRules)
      : wrap([outer], children(rule.cssRules));
  }
  // Declarations nested in a style rule, after a nested rule.
  if ('style' in rule) return (rule as CSSStyleRule).style.cssText;
  return rule.cssText;
}

/** Copies of the rules that apply on the state, in their layers and media. */
function walk(
  rules: CSSRuleList,
  replace: (selector: string) => string,
  preludes: string[] = [],
): string[] {
  return Array.from(rules).flatMap((rule) => {
    if (isStyleRule(rule)) {
      if (replace(rule.selectorText) !== rule.selectorText) {
        return [wrap(preludes, copy(rule, replace))];
      }
      // A nested rule's selector is relative to this one.
      return rule.cssRules?.length
        ? walk(rule.cssRules, replace, [...preludes, rule.selectorText])
        : [];
    }
    if (isGroupingRule(rule)) {
      const outer = prelude(rule);
      return walk(
        rule.cssRules,
        replace,
        outer === null ? preludes : [...preludes, outer],
      );
    }
    // `@import`ed stylesheets are not copied.
    return [];
  });
}

/**
 * CSS that shows a document's rules for a state on elements that have it in
 * their `data-canvas-force-state` attribute, instead of on the pseudo-class.
 *
 * The attribute selector has the pseudo-class's specificity, and each copy
 * stays in its `@layer`, so it wins and loses where the original would.
 * Stylesheets that cannot be read, such as cross-origin ones, are skipped.
 * A `group-hover` style shows once its group ancestor has the attribute.
 */
export function forcedStateCss(doc: Document, state: ForcedState): string {
  const pattern = new RegExp(`(?<!\\\\):${state}(?![\\w-])`, 'g');
  const replace = (selector: string) =>
    selector.replace(pattern, `[${FORCE_STATE_ATTRIBUTE}~="${state}"]`);
  return Array.from(doc.styleSheets)
    .map((sheet) => {
      if ((sheet.ownerNode as Element | null)?.id === STYLE_ID) return '';
      const cached = copies.get(sheet)?.[state];
      if (cached !== undefined) return cached;
      let css = '';
      try {
        css = walk(sheet.cssRules, replace).join('\n');
      } catch {
        // A cross-origin stylesheet's rules cannot be read.
      }
      copies.set(sheet, { ...copies.get(sheet), [state]: css });
      return css;
    })
    .filter(Boolean)
    .join('\n');
}

/** The preview documents, the shown one and the one loading. */
const previewDocuments = (): Document[] =>
  Array.from(
    document.querySelectorAll<HTMLIFrameElement>('iframe[data-canvas-preview]'),
  )
    .map((frame) => frame.contentDocument)
    .filter((doc): doc is Document => doc !== null);

/**
 * Forces states on an instance's root and part elements in the preview, while
 * `states` is not empty. A preview that renders again, in place or by a swap,
 * gets them again. Everything is removed when the states are cleared, the
 * instance changes, or the caller unmounts.
 */
export function useForcedState(
  uuid: string,
  parts: string[],
  states: ForcedState[],
): void {
  const elementsFor = useStyleElements();
  const value = states.join(' ');
  const partKeys = parts.map((part) => `${part}${PART_SEPARATOR}`).join('\n');

  useEffect(() => {
    if (value === '') return;
    let observed: Document | null = null;
    const changes = new MutationObserver(() => apply());

    function apply() {
      const doc = getPreviewDocument();
      if (!doc?.head || !doc.body) return;
      if (doc !== observed) {
        changes.disconnect();
        observed = doc;
        changes.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: [FORCE_STATE_ATTRIBUTE],
        });
      }
      const css = value
        .split(' ')
        .map((state) => forcedStateCss(doc, state as ForcedState))
        .join('\n');
      let style = doc.getElementById(STYLE_ID);
      if (!style) {
        style = doc.createElement('style');
        style.id = STYLE_ID;
      }
      if (style.textContent !== css) style.textContent = css;
      // Last in the head, after stylesheets the document added later.
      if (doc.head.lastElementChild !== style) doc.head.append(style);
      // A code component's island wraps the element its classes are on.
      const roots = elementsFor(uuid, '').flatMap((root) =>
        root.tagName === 'CANVAS-ISLAND' ? [...root.children] : [root],
      );
      const partElements = partKeys
        .split('\n')
        .filter(Boolean)
        .flatMap((key) => elementsFor(uuid, key));
      for (const element of [...roots, ...partElements]) {
        if (element.getAttribute(FORCE_STATE_ATTRIBUTE) !== value) {
          element.setAttribute(FORCE_STATE_ATTRIBUTE, value);
        }
      }
    }

    // A swap shows the other preview iframe.
    const swaps = new MutationObserver(() => apply());
    swaps.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-canvas-swap-active'],
    });
    apply();

    return () => {
      swaps.disconnect();
      changes.disconnect();
      for (const doc of previewDocuments()) {
        doc.getElementById(STYLE_ID)?.remove();
        doc
          .querySelectorAll(`[${FORCE_STATE_ATTRIBUTE}]`)
          .forEach((element) => element.removeAttribute(FORCE_STATE_ATTRIBUTE));
      }
    };
  }, [uuid, partKeys, value, elementsFor]);
}
