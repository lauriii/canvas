import { getCssColorValue } from '@/utils/brandKitColor';

import type {
  BrandKitColorValue,
  BrandKitFont,
  BrandKitThemeToken,
  BrandKitThemeTokenGroup,
  ThemeTokenDimension,
  ThemeTokenType,
  ThemeTokenTypography,
} from '@/types/CodeComponent';

const KNOWN_TYPES: readonly string[] = [
  'color',
  'fontFamily',
  'fontWeight',
  'dimension',
  'number',
  'typography',
] satisfies ThemeTokenType[];

/** Every known type has an editor in the style guide. */
export const EDITABLE_TYPES: readonly string[] = KNOWN_TYPES;

export const isKnownTokenType = (type: string): type is ThemeTokenType =>
  KNOWN_TYPES.includes(type);

/**
 * CSS identifiers separated by single spaces. Generic families match too.
 *
 * @see \Drupal\canvas\DesignToken\BrandKitTokens::FONT_FAMILY
 */
const FONT_FAMILY = /^-?[A-Za-z_][A-Za-z0-9_-]*( -?[A-Za-z_][A-Za-z0-9_-]*)*$/;

export const FONT_FAMILY_ERROR =
  'Use letters, digits, spaces and hyphens, and start each word with a letter.';

export const isValidFontFamily = (family: string): boolean =>
  FONT_FAMILY.test(family);

const isDimension = (value: unknown): value is ThemeTokenDimension =>
  !!value &&
  typeof (value as ThemeTokenDimension).value === 'number' &&
  typeof (value as ThemeTokenDimension).unit === 'string';

/**
 * Whether a value has its type's shape, so its editor can show it.
 *
 * A theme can declare a value the server cannot normalize, such as a font
 * family as one string. It is shown read-only.
 */
export const hasValueShape = (type: string, value: unknown): boolean => {
  switch (type) {
    case 'fontFamily':
      return Array.isArray(value);
    case 'fontWeight':
    case 'number':
      return typeof value === 'number';
    case 'dimension':
      return isDimension(value);
    case 'typography':
      return (
        !!value &&
        Array.isArray((value as ThemeTokenTypography).fontFamily) &&
        isDimension((value as ThemeTokenTypography).fontSize)
      );
    default:
      return !!value && typeof value === 'object';
  }
};

const dimensionToCss = ({ value, unit }: ThemeTokenDimension) =>
  `${value}${unit}`;

/**
 * Serializes a token value as CSS, the way core's `toCss()` does.
 *
 * Typography is the `font` shorthand, which has no letter spacing.
 *
 * @returns The CSS value, or null for an unknown type or a missing value.
 */
export const tokenValueToCss = (
  type: string,
  value: unknown,
): string | null => {
  if (value === null || value === undefined || !isKnownTokenType(type)) {
    return null;
  }
  // Values other tools stored may be malformed: never let one break the UI.
  try {
    return serialize(type, value);
  } catch {
    return null;
  }
};

const serialize = (type: ThemeTokenType, value: unknown): string | null => {
  switch (type) {
    case 'color':
      return getCssColorValue(value as BrandKitColorValue);
    case 'fontFamily':
      return (value as string[]).join(', ');
    case 'dimension':
      return dimensionToCss(value as ThemeTokenDimension);
    case 'fontWeight':
    case 'number':
      return String(value);
    case 'typography': {
      const t = value as ThemeTokenTypography;
      return `${t.fontWeight} ${dimensionToCss(t.fontSize)}/${t.lineHeight} ${t.fontFamily.join(', ')}`;
    }
  }
};

/**
 * The value the editor preview shows: a draft wins, a staged reset shows the
 * declared value.
 */
export const draftEffectiveValue = (token: BrandKitThemeToken): unknown => {
  // A site-defined value has no default: its published value is its own.
  const fallback = token.siteDefined ? token.value : token.declaredValue;
  if (token.draft !== null) {
    return token.draft.value ?? fallback;
  }
  return token.overridden ? token.value : fallback;
};

/**
 * Paths emitted in this document. A path stays emitted until the next full
 * load, so a stale staged value in the iframe's draft stylesheet never shows
 * through after its draft is discarded.
 */
const emittedPaths = new Set<string>();

/**
 * Builds the `:root` block the editor previews inject after theme CSS.
 *
 * @param tokens - The brand kit's theme tokens.
 * @param includeDeclared - Emit every listed token, for previews that load no
 *   theme CSS (the code editor). Otherwise only overridden or drafted ones.
 */
export const buildTokenStyles = (
  tokens: BrandKitThemeToken[] | null | undefined,
  { includeDeclared }: { includeDeclared: boolean },
): string => {
  const properties: string[] = [];
  for (const token of tokens ?? []) {
    if (!isKnownTokenType(token.type)) {
      continue;
    }
    const emit =
      includeDeclared ||
      token.overridden ||
      token.draft !== null ||
      emittedPaths.has(token.path);
    if (!emit) {
      continue;
    }
    // A pending deletion unsets the variable, also where the published
    // stylesheet in the iframe already sets it.
    const css =
      tokenStatus(token) === 'Deleted'
        ? 'initial'
        : tokenValueToCss(token.type, draftEffectiveValue(token));
    if (css !== null) {
      if (!includeDeclared) {
        emittedPaths.add(token.path);
      }
      properties.push(`  ${token.cssVariable}: ${css};`);
    }
  }
  return properties.length ? `:root {\n${properties.join('\n')}\n}` : '';
};

/** "Copy CSS variable": typography is used through the `font` shorthand. */
export const cssVariableSnippet = (token: BrandKitThemeToken): string =>
  token.type === 'typography'
    ? `font: var(${token.cssVariable})`
    : `var(${token.cssVariable})`;

/** Parses a `{path}` theme color reference. */
export const parseTokenReference = (value: string): string | null => {
  const match = /^\{([^{}\s][^{}]*)\}$/.exec(value);
  return match ? match[1] : null;
};

/** Parses `#rgb` or `#rrggbb` into the DTCG color shape, or null. */
export const hexToColorValue = (hex: string): BrandKitColorValue | null => {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return null;
  }
  const digits =
    match[1].length === 3
      ? match[1].replace(/./g, (d) => d + d)
      : match[1].toLowerCase();
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(digits.slice(i, i + 2), 16) / 255,
  );
  return {
    colorSpace: 'srgb',
    components: [r, g, b],
    alpha: null,
    hex: `#${digits.toLowerCase()}`,
  };
};

/** Named font weights, as DTCG defines them. */
export const FONT_WEIGHTS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 100, label: 'Thin' },
  { value: 200, label: 'Extra light' },
  { value: 300, label: 'Light' },
  { value: 400, label: 'Normal' },
  { value: 500, label: 'Medium' },
  { value: 600, label: 'Semi bold' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'Extra bold' },
  { value: 900, label: 'Black' },
  { value: 950, label: 'Extra black' },
];

/**
 * Parses a number field: a finite number, rounded to 4 decimal places as the
 * server stores it, or null while the input is not a number (such as "1..5").
 */
export const parseNumberInput = (input: string): number | null => {
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(input.trim())) {
    return null;
  }
  const value = Number(input);
  return Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : null;
};

/** Whole weights from 1 to 1000, as core's font weight schema allows. */
export const isValidFontWeight = (weight: number): boolean =>
  Number.isInteger(weight) && weight >= 1 && weight <= 1000;

/** The number of px per rem when a dimension switches unit. */
export const PX_PER_REM = 16;

/** Converts a dimension to another unit, at 16px per rem, to 3 decimals. */
export const convertDimension = (
  dimension: ThemeTokenDimension,
  unit: ThemeTokenDimension['unit'],
): ThemeTokenDimension => {
  if (dimension.unit === unit) {
    return dimension;
  }
  const value =
    unit === 'rem'
      ? dimension.value / PX_PER_REM
      : dimension.value * PX_PER_REM;
  return { value: Math.round(value * 1000) / 1000, unit };
};

const WEIGHT_KEYWORDS: Record<string, number> = { normal: 400, bold: 700 };

/**
 * Whether an uploaded Brand Kit family has a file for a weight.
 *
 * @returns null when the family is not an uploaded Brand Kit font, so no
 *   weight can be flagged.
 */
export const hasUploadedWeight = (
  fonts: BrandKitFont[] | null | undefined,
  family: string | undefined,
  weight: number,
): boolean | null => {
  const files = (fonts ?? []).filter((font) => font.family === family);
  if (files.length === 0) {
    return null;
  }
  return files.some((font) => {
    // Variable fonts declare a range, such as "100 900".
    const [min, max = min] = font.weight
      .split(/\s+/)
      .map((w) => WEIGHT_KEYWORDS[w] ?? Number(w));
    return weight >= min && weight <= max;
  });
};

export interface TokenGroup {
  key: string;
  title: string | null;
  description: string | null;
  tokens: BrandKitThemeToken[];
  /** Values no theme or module declares: "Other values". */
  other: boolean;
}

const KIND_TITLES: Record<string, string> = {
  fontFamily: 'Font families',
  typography: 'Text styles',
  fontWeight: 'Font weights',
};

/**
 * Groups follow the theme's tokens.yml: one per group path. A first level
 * that every group in the tab shares, such as `color`, is left out of the
 * titles, and a lone group needs no folder: the section heading names it.
 */
export const groupTokens = (
  tokens: BrandKitThemeToken[],
  groups: BrandKitThemeTokenGroup[],
): TokenGroup[] => {
  const listed = tokens.filter((t) => t.provider !== null);
  const defaultProvider = listed[0]?.provider?.name;
  const firstLevels = new Set(listed.map((t) => t.groupPath[0] ?? ''));
  const shared =
    firstLevels.size === 1 && listed.every((t) => t.groupPath.length > 1)
      ? 1
      : 0;
  const groupName = (provider: string, path: string[]) =>
    groups.find(
      (g) => g.provider === provider && g.path.join('.') === path.join('.'),
    );

  const result = new Map<string, TokenGroup>();
  for (const token of tokens) {
    const provider = token.provider;
    const key = provider
      ? `${provider.name}:${token.groupPath.join('.')}`
      : 'other';
    if (!result.has(key)) {
      let title: string | null = 'Other values';
      let description: string | null = null;
      if (provider) {
        const names = token.groupPath
          .slice(shared)
          .map(
            (_, i) =>
              groupName(provider.name, token.groupPath.slice(0, shared + i + 1))
                ?.name,
          )
          .filter(Boolean);
        title = names.length ? names.join(' / ') : 'General';
        if (provider.name !== defaultProvider) {
          title = `${provider.label} / ${title}`;
        }
        description =
          groupName(provider.name, token.groupPath)?.description ?? null;
      }
      result.set(key, {
        key,
        title,
        description,
        tokens: [],
        other: !provider,
      });
    }
    result.get(key)!.tokens.push(token);
  }
  const list = [...result.values()];
  // A group of one font kind is named for that kind: theme keys such as
  // `font` and `type` don't say which holds families and which text styles.
  const kindOf = (group: TokenGroup) => {
    const types = new Set(group.tokens.map((t) => t.type));
    return types.size === 1 ? KIND_TITLES[group.tokens[0].type] : undefined;
  };
  const kinds = list.map(kindOf);
  list.forEach((group, i) => {
    const kind = kinds[i];
    // ponytail: two groups of one kind keep the theme's names.
    if (!group.other && kind && kinds.filter((k) => k === kind).length === 1) {
      group.title = kind;
    }
  });
  if (list.length === 1 && !list[0].other) {
    list[0].title = null;
  }
  return list;
};

export type TokenStatus = 'Deleted' | 'New' | 'Draft' | 'Customized';

/** What a value's dot says. A site-defined value's staged reset deletes it. */
export const tokenStatus = (token: BrandKitThemeToken): TokenStatus | null =>
  token.siteDefined && token.draft?.value === null
    ? 'Deleted'
    : token.isNew
      ? 'New'
      : token.draft !== null
        ? 'Draft'
        : token.overridden
          ? 'Customized'
          : null;
