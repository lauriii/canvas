import { useCallback, useEffect, useRef } from 'react';

import {
  getPreviewDocument,
  siblingsBetween,
} from '@/features/layout/preview/optimisticPreview';
import {
  isCustomValue,
  parseCustomValue,
  partOf,
  styleIdOf,
} from '@/features/styles/styleUtils';
import { useComponentStyles } from '@/features/styles/useComponentStyles';

import type { StyleDefinition } from '@/types/Styles';

/** What one choice adds to an element. */
export interface Contribution {
  attribute?: string;
  value?: string;
  declarations: Record<string, string>;
}

/**
 * What a stored value adds to its element, as the server renders it.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::resolveWithDefinitions()
 */
export function contributionOf(
  definition: StyleDefinition,
  value: string | undefined,
): Contribution | null {
  if (value === undefined) return null;
  if (isCustomValue(value)) {
    const parsed = definition.custom
      ? parseCustomValue(value, definition.custom)
      : undefined;
    if (!parsed || !definition.custom) return null;
    return {
      attribute: 'class',
      value: definition.custom.value,
      declarations: {
        [definition.custom.property]: `${parsed.number}${parsed.unit}`,
      },
    };
  }
  const option = definition.options.find(({ id }) => id === value);
  if (!option) return null;
  if (option.kind === 'token' && definition.tokens) {
    return {
      attribute: 'class',
      value:
        option.dark && definition.tokens.onDark
          ? `${definition.tokens.value} ${definition.tokens.onDark}`
          : definition.tokens.value,
      declarations: {
        [definition.tokens.property]:
          `var(${option.cssVariable}, ${option.swatch})`,
      },
    };
  }
  if (option.attribute === 'style') {
    return {
      declarations: Object.fromEntries(
        option.value
          .split(';')
          .map((declaration) => declaration.split(':'))
          .filter((parts) => parts.length >= 2)
          .map(([property, ...rest]) => [
            property.trim(),
            rest.join(':').trim(),
          ]),
      ),
    };
  }
  return {
    attribute: option.attribute,
    value: option.value.trim(),
    declarations: {},
  };
}

const apply = (
  element: HTMLElement,
  contribution: Contribution,
  add: boolean,
) => {
  if (contribution.attribute === 'class' && contribution.value) {
    contribution.value
      .split(/\s+/)
      .forEach((name) => element.classList.toggle(name, add));
  } else if (contribution.attribute && contribution.value !== undefined) {
    if (add) element.setAttribute(contribution.attribute, contribution.value);
    else element.removeAttribute(contribution.attribute);
  }
  for (const [property, declaration] of Object.entries(
    contribution.declarations,
  )) {
    if (add) element.style.setProperty(property, declaration);
    else element.style.removeProperty(property);
  }
};

const STYLE_OPTIONS_PROP = '__canvasStyleOptions';

interface IslandStyleProps {
  className?: string;
  style?: Record<string, string>;
}

/**
 * Island props with a choice swapped, as the server would pass them.
 *
 * A code component renders its own markup from `className`, `style`,
 * `styleParts`, and the selection, so it previews by rendering again: its
 * class merging and `useStyleOptions()` logic then apply as they will.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::applyStyles()
 */
export function islandPropsWith(
  rawProps: string,
  key: string,
  from: Contribution | null,
  to: Contribution | null,
  candidate: string | undefined,
  kept: Contribution[] = [],
): string {
  // Each prop value is JSON-encoded on its own.
  const props = JSON.parse(rawProps) as Record<string, string>;
  const read = <T>(name: string): T | undefined =>
    props[name] === undefined ? undefined : (JSON.parse(props[name]) as T);
  const write = (name: string, value: unknown) => {
    if (value === undefined) delete props[name];
    else props[name] = JSON.stringify(value);
  };
  // React expects camelCase for standard properties.
  const reactName = (property: string) =>
    property.startsWith('--')
      ? property
      : property.replace(/-([a-z])/g, (_, letter: string) =>
          letter.toUpperCase(),
        );
  const restyle = (target: IslandStyleProps): IslandStyleProps => {
    const classes = new Set((target.className ?? '').split(/\s+/));
    const style = { ...target.style };
    for (const [contribution, add] of [
      [from, false],
      [to, true],
      ...kept.map((other) => [other, true] as const),
    ] as const) {
      if (!contribution) continue;
      if (contribution.attribute === 'class' && contribution.value) {
        contribution.value
          .split(/\s+/)
          .forEach((name) => (add ? classes.add(name) : classes.delete(name)));
      }
      for (const [property, declaration] of Object.entries(
        contribution.declarations,
      )) {
        if (add) style[reactName(property)] = declaration;
        else delete style[reactName(property)];
      }
    }
    const className = [...classes].filter(Boolean).join(' ');
    return {
      className: className === '' ? undefined : className,
      style: Object.keys(style).length === 0 ? undefined : style,
    };
  };

  const part = partOf(key);
  if (part === undefined) {
    const next = restyle({
      className: read<string>('className'),
      style: read<Record<string, string>>('style'),
    });
    write('className', next.className);
    write('style', next.style);
  } else {
    const parts = { ...read<Record<string, IslandStyleProps>>('styleParts') };
    const next = restyle(parts[part] ?? {});
    if (next.className === undefined && next.style === undefined)
      delete parts[part];
    else parts[part] = next;
    write('styleParts', Object.keys(parts).length === 0 ? undefined : parts);
  }
  const selection = { ...read<Record<string, string>>(STYLE_OPTIONS_PROP) };
  if (candidate === undefined) delete selection[key];
  else selection[key] = candidate;
  write(STYLE_OPTIONS_PROP, selection);
  return JSON.stringify(props);
}

/**
 * A component's root elements in the active preview, between its
 * `canvas-start-{uuid}` and `canvas-end-{uuid}` markers. Works from anywhere
 * in the editor, not only inside the preview.
 */
function rootElements(uuid: string): HTMLElement[] {
  const doc = getPreviewDocument();
  if (!doc?.body) return [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  let start: Node | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Comment).data.trim();
    if (data === `canvas-start-${uuid}`) start = node;
    else if (start && data === `canvas-end-${uuid}`) {
      return siblingsBetween(start, node).filter(
        (candidate): candidate is HTMLElement => candidate.nodeType === 1,
      );
    }
  }
  return [];
}

/**
 * Elements a selection key styles in the preview: the component's root, or
 * its part, marked `data-canvas-style-part` in previews. A part inside a
 * nested component belongs to that component, not this one.
 */
export function useStyleElements(): (
  uuid: string,
  key: string,
) => HTMLElement[] {
  return useCallback((uuid: string, key: string) => {
    const roots = rootElements(uuid);
    const part = partOf(key);
    if (part === undefined) return roots;
    const selector = `[data-canvas-style-part="${CSS.escape(part)}"]`;
    return roots.flatMap((root) =>
      [
        ...(root.matches(selector) ? [root] : []),
        ...root.querySelectorAll<HTMLElement>(selector),
      ].filter((element) => {
        // The nearest component start marker before the part must be ours.
        for (
          let node: Node | null = element;
          node && node !== root;
          node = node.parentNode
        ) {
          for (
            let sibling = node.previousSibling;
            sibling;
            sibling = sibling.previousSibling
          ) {
            const data =
              sibling.nodeType === 8 ? (sibling as Comment).data.trim() : '';
            if (data.startsWith('canvas-end-')) break;
            if (data.startsWith('canvas-start-'))
              return data === `canvas-start-${uuid}`;
          }
        }
        return true;
      }),
    );
  }, []);
}

/**
 * What the element's other choices still add, besides the hovered choice:
 * two styles can add the same class, and removing one choice must not remove
 * it. The hovered choice wins where both set the same property or attribute.
 */
const keptBesides = (
  to: Contribution | null,
  others: Contribution[],
): Contribution[] =>
  others.map((other) => ({
    attribute:
      other.attribute !== 'class' && other.attribute === to?.attribute
        ? undefined
        : other.attribute,
    value: other.value,
    declarations: Object.fromEntries(
      Object.entries(other.declarations).filter(
        ([property]) => to?.declarations[property] === undefined,
      ),
    ),
  }));

const setProps = (island: HTMLElement, props: string) => {
  if (island.getAttribute('props') !== props) {
    island.setAttribute('props', props);
  }
};

/**
 * Previews a choice on hover: the preview's classes change at once, without
 * touching the layout, undo, or auto-save. Ending the preview restores the
 * element exactly.
 */
export function useStyleHoverPreview(
  uuid: string | undefined,
  key: string,
  definition: StyleDefinition,
  current: string | undefined,
) {
  const elementsFor = useStyleElements();
  const { definitions, selection } = useComponentStyles(uuid);
  // Every attribute of each touched element, to restore it exactly.
  const saved = useRef(new Map<HTMLElement, Array<[string, string]>>());
  // Each touched island's original props. Islands manage their other
  // attributes while they render, and any `props` write renders them again,
  // so only `props` is written, and only when it differs.
  const islands = useRef(new Map<HTMLElement, string>());

  const restoreElements = useCallback(() => {
    saved.current.forEach((attributes, element) => {
      element
        .getAttributeNames()
        .forEach((name) => element.removeAttribute(name));
      attributes.forEach(([name, value]) => element.setAttribute(name, value));
    });
    saved.current.clear();
  }, []);

  const end = useCallback(() => {
    restoreElements();
    islands.current.forEach((props, island) => setProps(island, props));
    islands.current.clear();
  }, [restoreElements]);

  const preview = useCallback(
    (candidate: string | undefined) => {
      if (!uuid) return;
      restoreElements();
      const from = contributionOf(definition, current);
      const to = contributionOf(definition, candidate);
      // The other choices on the same element: the root, or the same part.
      const others = Object.entries(selection)
        .filter(
          ([otherKey]) => otherKey !== key && partOf(otherKey) === partOf(key),
        )
        .map(([otherKey, value]) =>
          definitions[styleIdOf(otherKey)]
            ? contributionOf(definitions[styleIdOf(otherKey)], value)
            : null,
        )
        .filter((contribution): contribution is Contribution => !!contribution);
      const kept = keptBesides(to, others);
      // A code component renders again with the choice, parts included.
      for (const island of rootElements(uuid)) {
        if (island.tagName !== 'CANVAS-ISLAND') continue;
        const original =
          islands.current.get(island) ?? island.getAttribute('props') ?? '{}';
        islands.current.set(island, original);
        setProps(
          island,
          islandPropsWith(original, key, from, to, candidate, kept),
        );
      }
      for (const element of elementsFor(uuid, key)) {
        if (element.tagName === 'CANVAS-ISLAND') continue;
        saved.current.set(
          element,
          element
            .getAttributeNames()
            .map((name) => [name, element.getAttribute(name)!]),
        );
        if (from) apply(element, from, false);
        if (to) apply(element, to, true);
        kept.forEach((other) => apply(element, other, true));
      }
    },
    [
      uuid,
      key,
      definition,
      current,
      elementsFor,
      restoreElements,
      definitions,
      selection,
    ],
  );

  // On a pick, the hovered look is the coming one: keep it until the preview
  // renders again with the change, instead of showing the old look meanwhile.
  // ponytail: if that render never comes (a failed save), the hover stays.
  const keep = useCallback(() => {
    saved.current.clear();
    islands.current.clear();
  }, []);

  // A real change re-renders the preview; never leave a hover behind.
  useEffect(() => end, [end, current]);

  return { preview, end, keep };
}
