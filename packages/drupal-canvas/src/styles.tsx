/**
 * @file
 * Component styles: the core Style API selection a code component receives.
 *
 * Canvas passes a component that accepts styles React's standard `className`
 * and `style` props. The selection itself (option IDs) is read with
 * `useStyleOptions()`, never passed as a prop, so a props spread can never
 * leak it into the DOM.
 *
 * Experimental: the shapes here follow Drupal core's Style API, which is not
 * committed yet.
 *
 * @see docs/adr/0027-component-styles-on-the-core-style-api.md
 * @see \Drupal\canvas\Style\ComponentStyles
 */

import { createContext, useContext } from 'react';
import { clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

import type { CSSProperties, ReactNode } from 'react';
import type { ClassValue } from 'clsx';

/**
 * Generated per component by `canvas pull` into `.canvas/styles.d.ts`:
 *
 * ```ts
 * declare module 'drupal-canvas' {
 *   interface CanvasStyleRegistry {
 *     hero: { tone?: 'light' | 'dark' };
 *   }
 * }
 * ```
 */

export interface CanvasStyleRegistry {}

/** The breakpoint whose value applies at every width. */
export const STYLE_BASE = 'base';

/**
 * Breakpoints a responsive style's value can differ at, smallest first.
 * Values cascade up from `base`, mobile first. The IDs are stored and
 * published data, and their server-side `minWidth` must match Tailwind's `md`
 * and `xl`: see the 2026-12-09 amendment to ADR 0034.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::BREAKPOINTS
 */
export const STYLE_BREAKPOINTS = ['md', 'xl'] as const;

/**
 * How a style library's classes vary by breakpoint: libraries are built with
 * Tailwind, so with its prefixes, unless a style sets `responsive: false`.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::LIBRARY_RESPONSIVE_CLASS
 */
export const STYLE_LIBRARY_RESPONSIVE_CLASS = '{breakpoint}:{value}';

/**
 * A stored style value: an option ID for every width, or, for a responsive
 * style, option IDs keyed by breakpoint (`base`, `md`, `xl`).
 */
export type StyleValue = string | Partial<Record<string, string>>;

/** A selection: style ID to value. */
export type StyleSelection = Record<string, StyleValue>;

/** Option IDs, keyed by style ID. */
export type StyleOptions = Record<string, string | undefined>;

/** A style option, as listed by Canvas and `.canvas/styles.json`. */
export interface StyleOptionDefinition {
  id: string;
  label: string;
  description?: string;
  value: string;
  attribute: string;
  status?: string;
  icon?: string | null;
  /** A fixed option, or a brand kit color whose ID is its reference. */
  kind?: 'option' | 'token';
  /** For brand kit colors: the color's CSS value, used as fallback. */
  swatch?: string | null;
  cssVariable?: string | null;
}

/** Rules for custom values, stored as `=` plus a number and unit. */
export interface StyleCustomDefinition {
  type: 'length' | 'number' | 'integer' | 'percentage';
  units: string[];
  min: number | null;
  max: number | null;
  step?: number | null;
  /** Bounds for each unit; the top-level bounds are in the first unit. */
  ranges?: Record<
    string,
    { min: number | null; max: number | null; step?: number | null }
  >;
  value: string;
  property: string;
}

/** A style definition, as listed by Canvas and `.canvas/styles.json`. */
export interface StyleDefinition {
  id: string;
  label: string;
  description?: string;
  category?: string;
  weight?: number;
  status?: string;
  provider?: string;
  providerType?: string;
  options: Record<string, StyleOptionDefinition>;
  /** When brand kit colors are choices: the class and custom property. */
  tokens?: { value: string; property: string; onDark?: string } | null;
  custom?: StyleCustomDefinition | null;
  /** How classes vary by breakpoint (`{breakpoint}:{value}`), or null. */
  responsive?: string | null;
}

/**
 * What one stored option ID adds to an element. Declarations use CSS
 * property names.
 */
export interface StyleContribution {
  attribute?: string;
  value?: string;
  declarations: Record<string, string>;
}

/**
 * The parts of a definition a contribution needs. Options may be keyed by ID,
 * as in `.canvas/styles.json`, or listed, as the Canvas API sends them.
 */
export type ContributingStyleDefinition = Pick<
  StyleDefinition,
  'tokens' | 'custom' | 'responsive'
> & {
  options:
    | Record<string, StyleOptionDefinition & { dark?: boolean }>
    | Array<StyleOptionDefinition & { dark?: boolean }>;
};

const CUSTOM_VALUE = /^=(-?\d+(?:\.\d+)?)([a-z%]*)$/;

/**
 * Parses a custom value (`=24px`) against a style's rules.
 *
 * @returns The CSS value, rebuilt from the parsed number, or undefined when
 *   the value breaks the rules.
 *
 * @see \Drupal\canvas\Style\StyleValues::parseCustom()
 */
export function parseCustomStyleValue(
  value: string,
  custom: StyleCustomDefinition,
): string | undefined {
  const match = CUSTOM_VALUE.exec(value);
  if (!match) return undefined;
  const number = Number(match[1]);
  const unit = match[2];
  if (!custom.units.includes(unit)) return undefined;
  if (custom.type === 'integer' && !Number.isInteger(number)) return undefined;
  const range = custom.ranges?.[unit] ?? custom;
  if (range.min != null && number < range.min) return undefined;
  if (range.max != null && number > range.max) return undefined;
  return `${Number(number.toFixed(4))}${unit}`;
}

/**
 * What a code component with named parts receives in its `styleParts` prop:
 * each part's `className` and `style`, keyed by part ID. Parts with nothing
 * set are omitted.
 *
 * @example
 *   <h2 className={clsx('title', styleParts?.heading?.className)}
 *     style={styleParts?.heading?.style}>
 */
export type StyleParts = Record<string, ResolvedStyles>;

/** What a code component receives for a selection. */
export interface ResolvedStyles {
  className?: string;
  style?: CSSProperties;
}

/**
 * A stored value's option IDs by breakpoint, `base` first. A string applies
 * at every width, so it is the `base` value.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::breakpointValues()
 */
export function styleBreakpointValues(
  value: StyleValue | null | undefined,
): Array<[string, string]> {
  if (typeof value === 'string') return [[STYLE_BASE, value]];
  if (!value || typeof value !== 'object') return [];
  return [STYLE_BASE, ...STYLE_BREAKPOINTS].flatMap((breakpoint) => {
    const option = value[breakpoint];
    return typeof option === 'string' ? [[breakpoint, option]] : [];
  });
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What one option ID of a style adds to an element at a breakpoint, as the
 * server renders it, or null when it adds nothing there.
 *
 * Off `base`, only classes vary: each goes through the style's `responsive`
 * pattern, and each custom property gets the breakpoint as a suffix, so the
 * base value and the breakpoint's value can both be set inline.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::resolveValue()
 * @see \Drupal\canvas\Style\ComponentStyles::atBreakpoint()
 */
export function styleContribution(
  definition: ContributingStyleDefinition,
  value: string,
  breakpoint: string = STYLE_BASE,
): StyleContribution | null {
  const base = baseContribution(definition, value);
  if (!base || breakpoint === STYLE_BASE) return base;
  if (!definition.responsive || base.attribute !== 'class') return null;
  const moved = styleClassesAtBreakpoint(
    definition.responsive,
    breakpoint,
    base.value ?? '',
    Object.keys(base.declarations),
  );
  return {
    attribute: 'class',
    value: moved.classes,
    declarations: Object.fromEntries(
      Object.entries(base.declarations).map(([property, declaration]) => [
        moved.properties[property] ?? property,
        declaration,
      ]),
    ),
  };
}

/**
 * Moves classes to a breakpoint through a `responsive` pattern, renaming the
 * custom properties they read: `p-(--space)` becomes `md:p-(--space-md)`.
 * The CSS build uses it too, so the classes it compiles are the ones that
 * render.
 *
 * @returns The classes, and each renamed custom property's new name.
 */
export function styleClassesAtBreakpoint(
  pattern: string,
  breakpoint: string,
  classes: string,
  properties: string[] = [],
): { classes: string; properties: Record<string, string> } {
  const renamed: Record<string, string> = {};
  for (const property of properties) {
    if (!property.startsWith('--')) continue;
    renamed[property] = `${property}-${breakpoint}`;
    classes = classes.replace(
      new RegExp(`(?<![\\w-])${escapeRegExp(property)}(?![\\w-])`, 'g'),
      renamed[property],
    );
  }
  return {
    classes: classes
      .split(/\s+/)
      .filter(Boolean)
      .map((name) =>
        pattern.replace('{breakpoint}', breakpoint).replace('{value}', name),
      )
      .join(' '),
    properties: renamed,
  };
}

function baseContribution(
  definition: ContributingStyleDefinition,
  value: string,
): StyleContribution | null {
  if (value.startsWith('=')) {
    const css = definition.custom
      ? parseCustomStyleValue(value, definition.custom)
      : undefined;
    if (!css || !definition.custom) return null;
    return {
      attribute: 'class',
      value: definition.custom.value,
      declarations: { [definition.custom.property]: css },
    };
  }
  const option = Array.isArray(definition.options)
    ? definition.options.find(({ id }) => id === value)
    : definition.options[value];
  if (!option) return null;
  if (option.kind === 'token' && definition.tokens) {
    return {
      attribute: 'class',
      // A dark color brings the library's classes for readable text.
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
    return { declarations: parseDeclarations(option.value) };
  }
  return {
    attribute: option.attribute,
    value: option.value.trim(),
    declarations: {},
  };
}

/** Inline declarations with CSS property names, lowercased like the server. */
function parseDeclarations(value: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const declaration of value.split(';')) {
    const index = declaration.indexOf(':');
    if (index === -1) continue;
    const property = declaration.slice(0, index).trim().toLowerCase();
    const propertyValue = declaration.slice(index + 1).trim();
    if (property !== '' && propertyValue !== '')
      parsed[property] = propertyValue;
  }
  return parsed;
}

/** A custom property name; it may hold escaped characters (`--a\.5`). */
const CUSTOM_PROPERTY = String.raw`--(?:[A-Za-z0-9_-]|\\.)+`;

/**
 * The custom properties a fixed option reads without a fallback.
 *
 * For `attribute: style`, the `var(--name)` references in its declaration
 * values. For classes, Tailwind's `(--name)` and `(type:--name)` shorthands
 * and `var(--name)` inside arbitrary values. A reference with a fallback,
 * such as `var(--name, 1rem)`, is skipped: it renders without the property.
 * Other attributes read none.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::customPropertiesRead()
 */
export function customPropertiesRead(option: {
  attribute: string;
  value: string;
}): string[] {
  const text =
    option.attribute === 'style'
      ? Object.values(parseDeclarations(option.value)).join(';')
      : option.attribute === 'class'
        ? option.value
        : '';
  const pattern = new RegExp(
    String.raw`\((?:[a-z-]+:)?\s*(${CUSTOM_PROPERTY})\s*\)`,
    'g',
  );
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1]))];
}

/** The parts of a definition `undefinedCustomProperties()` reads. */
export interface CustomPropertyDefinition {
  id: string;
  /** Keyed by option ID, as in `.canvas/styles.json`, or listed. */
  options:
    | Record<
        string,
        Pick<StyleOptionDefinition, 'attribute' | 'value' | 'kind'>
      >
    | Array<Pick<StyleOptionDefinition, 'id' | 'attribute' | 'value' | 'kind'>>;
  tokens?: { property: string } | null;
  custom?: { property: string } | null;
}

/**
 * The custom properties fixed options read that nothing defines.
 *
 * Defined are `--name:` declarations in the CSS, the given properties (such
 * as brand kit color variables), properties any option sets inline or as a
 * Tailwind arbitrary property (`[--gap:2rem]`), and each style's token and
 * custom properties with their breakpoint forms. Best effort: CSS outside
 * `css`, such as a theme's, is not seen.
 *
 * @param definitions Styles, listed or keyed by style ID.
 * @param css The compiled global CSS.
 * @param defined Other defined properties, such as brand kit color variables.
 *
 * @returns The undefined properties, keyed by style ID, then option ID.
 *   Styles and options reading none are omitted.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::undefinedCustomProperties()
 */
export function undefinedCustomProperties(
  definitions:
    Record<string, CustomPropertyDefinition> | CustomPropertyDefinition[],
  css: string,
  defined: string[],
): Record<string, Record<string, string[]>> {
  const list = Array.isArray(definitions)
    ? definitions
    : Object.entries(definitions).map(([id, definition]) => ({
        ...definition,
        id,
      }));
  const optionsOf = (definition: CustomPropertyDefinition) =>
    Array.isArray(definition.options)
      ? definition.options
      : Object.entries(definition.options).map(([id, option]) => ({
          ...option,
          id,
        }));
  const known = new Set(defined);
  const add = (text: string, pattern: string) => {
    for (const match of text.matchAll(new RegExp(pattern, 'g'))) {
      known.add(match[1]);
    }
  };
  add(css, String.raw`(?<![\w-])(${CUSTOM_PROPERTY})\s*:`);
  for (const definition of list) {
    for (const option of optionsOf(definition)) {
      if (option.attribute === 'style') {
        Object.keys(parseDeclarations(option.value)).forEach((property) =>
          known.add(property),
        );
      } else if (option.attribute === 'class') {
        add(option.value, String.raw`\[(${CUSTOM_PROPERTY}):`);
      }
    }
    for (const property of [
      definition.tokens?.property,
      definition.custom?.property,
    ]) {
      if (!property) continue;
      known.add(property);
      // @see styleClassesAtBreakpoint()
      STYLE_BREAKPOINTS.forEach((breakpoint) =>
        known.add(`${property}-${breakpoint}`),
      );
    }
  }
  const undefinedProperties: Record<string, Record<string, string[]>> = {};
  for (const definition of list) {
    for (const option of optionsOf(definition)) {
      if ((option.kind ?? 'option') !== 'option') continue;
      const missing = customPropertiesRead(option).filter(
        (property) => !known.has(property),
      );
      if (missing.length > 0) {
        (undefinedProperties[definition.id] ??= {})[option.id] = missing;
      }
    }
  }
  return undefinedProperties;
}

/** React's name for a CSS property: custom properties keep theirs. */
const reactProperty = (property: string) =>
  property.startsWith('--')
    ? property
    : property.replace(/-([a-z])/g, (_, letter: string) =>
        letter.toUpperCase(),
      );

/**
 * Reduces stored values to option IDs: per-breakpoint values return `base`.
 */
export function styleOptionsFromSelection(
  selection: StyleSelection | null | undefined,
): StyleOptions {
  const options: StyleOptions = {};
  for (const [id, value] of Object.entries(selection ?? {})) {
    options[id] = typeof value === 'string' ? value : value?.base;
  }
  return options;
}

const StyleOptionsContext = createContext<StyleOptions>({});
StyleOptionsContext.displayName = 'CanvasStyleOptions';

export interface StyleOptionsProviderProps {
  /** The instance's selection. Breakpoint values are reduced to `base`. */
  styles: StyleSelection | null | undefined;
  children?: ReactNode;
}

/**
 * Provides the selection to `useStyleOptions()`. Rendering integrations (the
 * Drupal island renderer and the headless React adapter) mount it around each
 * instance. Adds no DOM wrapper.
 */
export function StyleOptionsProvider({
  styles,
  children,
}: StyleOptionsProviderProps) {
  return (
    <StyleOptionsContext.Provider value={styleOptionsFromSelection(styles)}>
      {children}
    </StyleOptionsContext.Provider>
  );
}

/**
 * Returns the instance's selected option IDs, keyed by style ID.
 *
 * Typed per component after `canvas pull`:
 * `useStyleOptions<'hero'>().tone` is `'light' | 'dark' | undefined`.
 * Unset styles are `undefined`. Outside a provider, returns `{}`.
 */
export function useStyleOptions<
  Name extends keyof CanvasStyleRegistry | undefined = undefined,
>(): Name extends keyof CanvasStyleRegistry
  ? CanvasStyleRegistry[Name]
  : StyleOptions {
  return useContext(StyleOptionsContext) as never;
}

/**
 * Parses an inline declaration list into a React style object. Custom
 * properties keep their names; other properties are camelCased.
 *
 * Ponytail: splits on `;` and the first `:`, like the server, so a `;`
 * inside `url()` breaks a declaration.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::parseInlineStyle()
 */
export function parseInlineStyle(value: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(parseDeclarations(value)).map(([property, declaration]) => [
      reactProperty(property),
      declaration,
    ]),
  );
}

/**
 * Resolves a selection to `className` and `style`, exactly as Drupal does:
 * class values joined in style weight order, then style ID order; empty
 * results are `undefined`. Logic-only options (`value: ''`) add nothing.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::resolveWithDefinitions()
 */
export function resolveStyles(
  selection: StyleSelection | null | undefined,
  definitions: Record<string, StyleDefinition> | StyleDefinition[],
): ResolvedStyles {
  const list = (
    Array.isArray(definitions) ? definitions : Object.values(definitions)
  )
    .slice()
    .sort(
      (a, b) =>
        (a.weight ?? 0) - (b.weight ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const classes: string[] = [];
  const style: Record<string, string> = {};
  for (const definition of list) {
    for (const [breakpoint, selected] of styleBreakpointValues(
      selection?.[definition.id],
    )) {
      const contribution = styleContribution(definition, selected, breakpoint);
      if (!contribution) continue;
      if (contribution.attribute === 'class' && contribution.value) {
        classes.push(contribution.value);
      }
      // The first style to set a property wins, like the server.
      for (const [property, declaration] of Object.entries(
        contribution.declarations,
      )) {
        style[reactProperty(property)] ??= declaration;
      }
    }
  }
  const className = classes.join(' ').trim();
  return {
    className: className === '' ? undefined : className,
    style:
      Object.keys(style).length === 0 ? undefined : (style as CSSProperties),
  };
}

/**
 * Creates a `cn()` with a custom tailwind-merge configuration, for example
 * when a theme defines `text-hero` as a font size, which tailwind-merge
 * would otherwise read as a color and merge away.
 *
 * ```ts
 * export const cn = extendCn({
 *   extend: { classGroups: { 'font-size': [{ text: ['hero'] }] } },
 * });
 * ```
 */
export function extendCn(
  config: Parameters<typeof extendTailwindMerge>[0],
): (...inputs: ClassValue[]) => string {
  const merge = extendTailwindMerge(config);
  return (...inputs: ClassValue[]) => merge(clsx(inputs));
}

/**
 * The internal island prop that carries the selection to the island
 * renderer, which removes it before the component receives its props.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent::applyStyles()
 */
export const STYLE_OPTIONS_ISLAND_PROP = '__canvasStyleOptions';
