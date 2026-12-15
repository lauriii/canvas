/**
 * Component styles on the core Style API (experimental).
 *
 * @see \Drupal\canvas\Style\ComponentStyles
 * @see openapi.yml `StyleDefinition`
 */

import type { StyleValue } from 'drupal-canvas';

export type { StyleValue };

export interface StyleOption {
  id: string;
  /** The label, after any brand kit override. */
  label: string;
  /** The label the providing extension defines. */
  originalLabel: string;
  description: string;
  value: string;
  attribute: string;
  status: 'experimental' | 'stable' | 'deprecated' | 'obsolete' | string;
  icon: string | null;
  /** A fixed option, or a brand kit color whose ID is its reference. */
  kind: 'option' | 'token';
  /** For brand kit colors: the color's CSS value. */
  swatch: string | null;
  /** For brand kit colors: whether white text contrasts more than black. */
  dark?: boolean;
  cssVariable: string | null;
  /** For brand kit colors: the color's folder name. */
  folder: string | null;
}

/** Rules for custom values, stored as `=` plus a number and unit. */
export interface StyleCustom {
  type: 'length' | 'number' | 'integer' | 'percentage';
  units: string[];
  min: number | null;
  max: number | null;
  step: number | null;
  /** Bounds for each unit; the top-level bounds are in the first unit. */
  ranges: Record<string, StyleCustomRange>;
  value: string;
  property: string;
}

/** A custom value's bounds in one unit. */
export interface StyleCustomRange {
  min: number | null;
  max: number | null;
  step: number | null;
}

/** A named part inside a component, with the styles it accepts. */
export interface StylePart {
  label: string;
  styles: string[];
  /** Per-style limits on this part, keyed by style ID. */
  limits: Record<string, StyleLimit>;
}

/** A component's limit on one style's choices, and how the Style tab lists it. */
export interface StyleLimit {
  folders?: string[];
  colors?: string[];
  options?: string[];
  custom?: boolean;
  /** Listed in its group's "+" menu (a category's or a part's) until set, instead of shown. */
  advanced?: boolean;
}

export interface StyleDefinition {
  id: string;
  /** The label, after any brand kit override. */
  label: string;
  /** The label the providing extension defines. */
  originalLabel: string;
  description: string;
  category: string;
  weight: number;
  status: string;
  provider: string;
  /** The module or theme name, or the style library label. */
  providerLabel: string;
  /** Where to change the style: a site library, the theme, or a module. */
  providerType: 'site' | 'theme' | 'module';
  library: string;
  /** The options this site offers. */
  options: StyleOption[];
  /** Options this site does not offer, mapped to the one that renders. */
  fallbacks: Record<string, string>;
  /** Options the brand kit does not offer, with their labels. */
  notOffered: Record<string, string>;
  /** When brand kit colors are choices: the class and custom property. */
  tokens: {
    type: string;
    folders: string[];
    value: string;
    /** Classes added with `value` when the chosen color is dark. */
    onDark: string;
    property: string;
  } | null;
  /** When editors may enter their own value: its rules. */
  custom: StyleCustom | null;
  /** How classes vary by breakpoint (`{breakpoint}:{value}`), or null. */
  responsive: string | null;
}

/** A breakpoint a responsive value can differ at. */
export interface StyleBreakpoint {
  id: string;
  label: string;
  minWidth: number;
}

export interface StylesResponse {
  active: boolean;
  styles: StyleDefinition[];
  /** Styles the brand kit does not offer at all, with their labels. */
  hiddenStyles: Record<string, string>;
  /** Smallest first; values cascade up from `base`. */
  breakpoints: StyleBreakpoint[];
  permissions: { use: boolean; administer: boolean; custom: boolean };
}

/**
 * Which options this site offers for one style, stored in the brand kit.
 *
 * @see \Drupal\canvas\Entity\BrandKit::getStyleOptions()
 */
export interface BrandKitStyleEntry {
  label?: string;
  /** Offered option IDs. Omitted: every option. Empty: not offered. */
  options?: string[];
  labels?: Record<string, string>;
  /** Replaces the style's description on this site. */
  description?: string;
  /** Replaces fixed options' descriptions, keyed by option ID. */
  descriptions?: Record<string, string>;
  fallbacks?: Record<string, string>;
  /** False turns off custom values for the style on this site. */
  custom?: boolean;
  /** False keeps the AI assistant from picking the style. */
  ai?: boolean;
  /** Option IDs the AI assistant may not pick. Editors still can. */
  ai_hidden?: string[];
}

export type BrandKitStyles = Record<string, BrandKitStyleEntry>;

/** Instances per option: style ID, then option ID. */
export interface StyleUsage {
  usage: Record<string, Record<string, number>>;
}

/**
 * A selection: style ID to option ID, or for a responsive style option IDs
 * keyed by breakpoint. Unset styles have no entry.
 */
export type StyleSelection = Record<string, StyleValue>;

/** A style in a site style library, in core's utilities format. */
export interface LibraryStyle {
  label: string;
  category?: string;
  description?: string;
  weight?: number;
  attribute?: string;
  options?: Record<
    string,
    { label: string; value: string; attribute?: string }
  >;
  tokens?: { value?: string; on_dark?: string } & Record<string, unknown>;
  custom?: { value?: string } & Record<string, unknown>;
  /** Library styles vary by breakpoint unless this is false. */
  responsive?: boolean;
}

/**
 * A site style library, as the config entity API exchanges it.
 *
 * @see \Drupal\canvas\Entity\StyleLibrary
 */
export interface StyleLibrary {
  id: string;
  label: string;
  styles: Record<string, LibraryStyle>;
}
