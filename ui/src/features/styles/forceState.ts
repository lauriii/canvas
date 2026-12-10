import { useEffect } from 'react';

import { getPreviewDocument } from '@/features/layout/preview/optimisticPreview';
import { useStyleElements } from '@/features/styles/stylePreview';
import { PART_SEPARATOR } from '@/features/styles/styleUtils';

/**
 * Forced interaction states: the Style tab shows an instance's hover and focus
 * look without a pointer over it or focus in it.
 *
 * Right after every rule that applies on such a state, the preview gets a copy
 * with the pseudo-class replaced by an attribute the editor sets on the
 * instance. This covers CSS built by Canvas and theme CSS alike, and changes
 * only the preview: nothing is stored, and published CSS is untouched.
 */

/** A pseudo-class the preview can force. */
export type ForcedState = 'hover' | 'focus-visible' | 'focus';

/** Lists the forced states on an element, separated by spaces. */
const FORCE_STATE_ATTRIBUTE = 'data-canvas-force-state';

/** A stylesheet, or a rule that holds rules. */
type RuleParent = Pick<CSSStyleSheet, 'cssRules' | 'insertRule' | 'deleteRule'>;

/** A copy added to the preview's CSS, to remove again. */
export interface ForcedRule {
  parent: RuleParent;
  rule: CSSRule;
}

const isStyleRule = (rule: CSSRule): rule is CSSStyleRule =>
  'selectorText' in rule;
const isGroupingRule = (rule: CSSRule): rule is CSSGroupingRule =>
  'cssRules' in rule;

/** A grouping rule's prelude as written, such as `@layer utilities`. */
const heading = (rule: CSSRule): string =>
  rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();

/**
 * A grouping rule's prelude, such as `@layer utilities` or `@media (...)`.
 * `(hover: hover)` is dropped, so a forced hover shows on touch screens too.
 * NULL when nothing remains of a media query.
 */
function prelude(rule: CSSRule): string | null {
  const text = heading(rule);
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
  rules: ArrayLike<CSSRule>,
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
 * Inserts each copy right after its rule, so the copy is in the same `@layer`
 * and order: it wins and loses against the same rules as the original. A
 * media query with `(hover: hover)` gets its copies right after it.
 */
function insertCopies(
  parent: RuleParent,
  replace: (selector: string) => string,
  added: ForcedRule[],
): void {
  // Backwards, so that a copy does not move the rules still to visit.
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules[index];
    let copies: string[] = [];
    if (isStyleRule(rule)) {
      if (replace(rule.selectorText) !== rule.selectorText) {
        copies = [copy(rule, replace)];
      } else if (rule.cssRules?.length) {
        insertCopies(rule, replace, added);
      }
    } else if (isGroupingRule(rule)) {
      if (prelude(rule) !== heading(rule)) {
        copies = walk([rule], replace);
      } else if ('insertRule' in rule) {
        insertCopies(rule, replace, added);
      }
    }
    let position = index + 1;
    for (const text of copies) {
      try {
        parent.insertRule(text, position);
        added.push({ parent, rule: parent.cssRules[position] });
        position++;
      } catch {
        // A copy the browser does not parse is left out.
      }
    }
  }
}

/**
 * Adds rules to a document's stylesheets that show its rules for the states
 * on elements that have them in their `data-canvas-force-state` attribute,
 * instead of on the pseudo-classes.
 *
 * The attribute selector has the pseudo-class's specificity, and each copy is
 * right after its original. Stylesheets in `skip` are left alone, and every
 * stylesheet handled is added to it. Stylesheets that cannot be read, such as
 * cross-origin ones, are skipped. A `group-hover` style shows once its group
 * ancestor has the attribute.
 *
 * @returns The added rules, for removeForcedRules().
 */
export function forceStates(
  doc: Document,
  states: ForcedState[],
  skip: WeakSet<CSSStyleSheet>,
): ForcedRule[] {
  const added: ForcedRule[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    if (skip.has(sheet)) continue;
    skip.add(sheet);
    for (const state of states) {
      const pattern = new RegExp(`(?<!\\\\):${state}(?![\\w-])`, 'g');
      const replace = (selector: string) =>
        selector.replace(pattern, `[${FORCE_STATE_ATTRIBUTE}~="${state}"]`);
      try {
        insertCopies(sheet, replace, added);
      } catch {
        // A cross-origin stylesheet's rules cannot be read.
      }
    }
  }
  return added;
}

/** Removes rules forceStates() added, from stylesheets that still have them. */
export function removeForcedRules(added: ForcedRule[]): void {
  for (const { parent, rule } of added) {
    const index = Array.from(parent.cssRules).indexOf(rule);
    if (index !== -1) parent.deleteRule(index);
  }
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
    const states = value.split(' ') as ForcedState[];
    const handled = new WeakSet<CSSStyleSheet>();
    const added: ForcedRule[] = [];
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
      // A stylesheet added or replaced, such as by an in-place update, gets
      // its copies too.
      added.push(...forceStates(doc, states, handled));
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
      removeForcedRules(added);
      for (const doc of previewDocuments()) {
        doc
          .querySelectorAll(`[${FORCE_STATE_ATTRIBUTE}]`)
          .forEach((element) => element.removeAttribute(FORCE_STATE_ATTRIBUTE));
      }
    };
  }, [uuid, partKeys, value, elementsFor]);
}
