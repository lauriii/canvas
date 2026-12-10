import type { TranslatableString } from '@drupal-canvas/translatable-strings';
import type derivedPropTypes from '@/features/code-editor/component-data/derivedPropTypes';
import type { AuthoredStyles } from '@/features/styles/authoredStyles';
import type { BrandKitStyles, StyleLimit } from '@/types/Styles';

export interface DataFetch {
  id: string;
  data: any;
  error: boolean;
}

export type CodeComponentType = 'react' | 'external';

export interface CodeComponent {
  machineName: string;
  name: string;
  status: boolean;
  type: CodeComponentType;
  props: CodeComponentProp[];
  // Prop IDs, not machine names. Converted to names on serialization.
  required: string[];
  slots: any[];
  sourceCodeJs: string;
  sourceCodeCss: string;
  compiledJs: string;
  compiledCss: string;
  importedJsComponents: string[];
  dataFetches: {
    [key: string]: DataFetch;
  };
  dataDependencies: DataDependencies;
  /**
   * The styles the component accepts: `'*'` for every class and style
   * style, a list of style IDs, or none. The editor keeps limits apart.
   *
   * @see \Drupal\canvas\Entity\JavaScriptComponent::$styles
   * @see deserializeCodeComponent()
   */
  styles?: '*' | string[];
  /** Limits on the choices of accepted styles, keyed by style ID. */
  styleLimits?: Record<string, StyleLimit>;
  /** Named parts that take styles of their own, keyed by part ID. */
  styleParts?: Record<
    string,
    {
      label: string;
      styles: string[];
      limits?: Record<string, StyleLimit>;
    }
  >;
}

export interface DataDependencies {
  drupalSettings?: Array<string>;
  urls?: Array<string>;
  entityFields?: Record<string, string[]>;
}

export interface CodeComponentSerialized extends Omit<
  CodeComponent,
  | 'styles'
  | 'styleLimits'
  | 'styleParts'
  | 'props'
  | 'slots'
  | 'dataFetches'
  | 'type'
  | 'sourceCodeJs'
  | 'sourceCodeCss'
  | 'compiledJs'
  | 'compiledCss'
  | 'importedJsComponents'
> {
  /**
   * As component.yml has them, for reads and writes: `'*'`, a list of style
   * IDs, or a map of style ID to a limit (or null). Reads return a list when
   * no listed style has a limit.
   *
   * @see \Drupal\canvas\Style\StyleDeclaration::toAuthored()
   */
  styles?: AuthoredStyles<StyleLimit>;
  /** Each part's styles take the same shape, without `'*'`. */
  styleParts?: Record<
    string,
    {
      label: string;
      styles: Exclude<AuthoredStyles<StyleLimit>, '*'>;
    }
  >;
  props: Record<string, CodeComponentPropSerialized>;
  slots: Record<string, CodeComponentSlotSerialized>;
  dataDependencies: DataDependencies;
  type?: CodeComponentType;
  sourceCodeJs?: string;
  sourceCodeCss?: string;
  compiledJs?: string;
  compiledCss?: string;
  importedJsComponents?: string[];
  // Derived from `sourceCodeJs` whenever it is sent; `null` when unknown.
  // @see getTranslatableStringsPayload()
  translatableStrings?: TranslatableString[] | null;
  links?: Record<string, string>;
}

/**
 * Constants for ValueMode.
 */
export const VALUE_MODE_LIMITED = 'limited';
export const VALUE_MODE_UNLIMITED = 'unlimited';

/**
 * Mode for handling multiple values in array props.
 * - VALUE_MODE_LIMITED: Fixed number of values (defined by limitedCount)
 * - VALUE_MODE_UNLIMITED: Dynamic number of values with add/remove capabilities
 */
export type ValueMode = typeof VALUE_MODE_LIMITED | typeof VALUE_MODE_UNLIMITED;

export interface CodeComponentPropEnumItem {
  label: string;
  value: string | number;
}

export interface CodeComponentProp {
  id: string;
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array';
  enum?: CodeComponentPropEnumItem[];
  example?:
    | string
    | boolean
    | string[]
    | number[]
    | CodeComponentPropImageExample
    | CodeComponentPropImageExample[]
    | CodeComponentPropVideoExample
    | CodeComponentPropVideoExample[]
    | CodeComponentPropDocumentExample
    | CodeComponentPropDocumentExample[];
  $ref?: string;
  format?: string;
  derivedType: (typeof derivedPropTypes)[number]['type'] | null;
  contentMediaType?: string;
  'x-formatting-context'?: string;
  'x-canvas-color-picker'?: 'kit-only' | 'kit-and-free';
  'x-canvas-color-folders'?: string[];
  'x-allowed-entity-type-id'?: string;
  'x-allowed-bundle'?: string;
  allowMultiple?: boolean;
  valueMode?: ValueMode;
  limitedCount?: number;
  items?: {
    type: 'string' | 'integer' | 'number' | 'boolean' | 'object';
    format?: string;
    contentMediaType?: string;
    'x-formatting-context'?: string;
    'x-allowed-entity-type-id'?: string;
    'x-allowed-bundle'?: string;
    $ref?: string;
    enum?: (string | number)[];
    'meta:enum'?: Record<
      CodeComponentPropEnumItem['value'],
      CodeComponentPropEnumItem['label']
    >;
  };
  entityFieldExpressions?: string[];
}

export interface CodeComponentPropImageExample {
  src: string;
  width: number;
  height: number;
  alt: string;
}

export interface CodeComponentPropSerialized {
  title: string;
  type: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array';
  enum?: (string | number)[];
  'meta:enum'?: Record<
    CodeComponentPropEnumItem['value'],
    CodeComponentPropEnumItem['label']
  >;
  examples?: (
    | string
    | number
    | boolean
    | string[]
    | number[]
    | CodeComponentPropImageExample
    | CodeComponentPropImageExample[]
    | CodeComponentPropVideoExample
    | CodeComponentPropVideoExample[]
    | CodeComponentPropDocumentExample
    | CodeComponentPropDocumentExample[]
  )[];
  $ref?: string;
  format?: string;
  contentMediaType?: string;
  'x-canvas-color-picker'?: 'kit-only' | 'kit-and-free';
  'x-canvas-color-folders'?: string[];
  'x-formatting-context'?: string;
  'x-allowed-entity-type-id'?: string;
  'x-allowed-bundle'?: string;
  maxItems?: number;
  items?: {
    type: 'string' | 'integer' | 'number' | 'boolean' | 'object';
    format?: string;
    contentMediaType?: string;
    'x-formatting-context'?: string;
    'x-allowed-entity-type-id'?: string;
    'x-allowed-bundle'?: string;
    $ref?: string;
    enum?: (string | number)[];
    'meta:enum'?: Record<
      CodeComponentPropEnumItem['value'],
      CodeComponentPropEnumItem['label']
    >;
  };
}

export interface CodeComponentSlot {
  id: string;
  name: string;
  example?: string;
}

export interface CodeComponentSlotSerialized {
  title: string;
  examples?: string[];
}

/**
 * Resolved color prop value for preview.
 *
 * Mirrors the output of the PHP ColorResolver::resolve() exactly.
 *
 * @todo Revisit in https://www.drupal.org/i/3592467, which reassesses why color props reach templates as an object although their schema says `type: string`.
 *
 * @see src/Utility/ColorResolver.php
 */
export interface ResolvedColorProp {
  value: BrandKitColorValue;
  cssColorValue: string;
  cssVariable: string | null;
  colorName: string | null;
}

export type CodeComponentPropPreviewValue =
  | string
  | number
  | boolean
  | string[]
  | number[]
  | CodeComponentPropImageExample[]
  | CodeComponentPropVideoExample[]
  | CodeComponentPropDocumentExample[]
  | ResolvedColorProp
  | null
  | undefined;

export interface AssetLibrary {
  id: string;
  label: string;
  css: {
    original: string;
    compiled: string;
  };
  js: {
    original: string;
    compiled: string;
  };
  imports?: AssetLibraryManifestEntry[] | null;
  assets?: AssetLibraryManifestEntry[] | null;
  shared?: AssetLibraryManifestEntry[] | null;
  bundledSources?: AssetLibraryBundledSource[] | null;
  packageJson?: string | null;
}

export interface AssetLibraryManifestEntry {
  name: string;
  uri: string;
  path?: string;
  source?: string;
  url?: string;
}

export interface AssetLibraryBundledSource {
  path: string;
  source: string;
}

/**
 * Color value in W3C Design Token format.
 * @see https://www.designtokens.org/TR/2025.10/color/
 */
export interface BrandKitColorValue {
  /** Color space identifier (e.g., 'srgb', 'hsl') */
  colorSpace: 'srgb' | 'hsl';
  /**
   * Color components.
   * For sRGB: [R, G, B] each 0-1
   * For HSL: [H, S, L] where H is 0-360, S and L are 0-100
   */
  components: [number, number, number];
  /** Alpha (opacity) value 0-1, or null for fully opaque */
  alpha: number | null;
  /** Optional 6-digit hex fallback for sRGB colors */
  hex: string | null;
}

export interface BrandKitColor {
  id: string;
  name: string;
  /**
   * Usage guidance, shown on the color's option in token-backed styles.
   * Null or absent when the color has none.
   */
  description?: string | null;
  cssVariable: string;
  value: BrandKitColorValue;
  /** Original input format for display purposes */
  displayFormat?: 'rgb' | 'hex' | 'hsl' | null;
  weight: number;
}

export interface BrandKit {
  id: string;
  label: string;
  fonts: BrandKitFont[] | null;
  /** Absent while the Brand kit has no colors, rather than an empty list. */
  colors?: BrandKitColor[] | null;
  /** Which style options this site offers. Absent when every option is. */
  styles?: BrandKitStyles | null;
}

export type BrandKitFontVariantType = 'static' | 'variable';

export interface BrandKitFontAxis {
  tag: string;
  name?: string;
  min: number;
  max: number;
  default: number;
}

export interface BrandKitFontAxisSetting {
  tag: string;
  value: number;
}

export interface BrandKitFont {
  id: string;
  family: string;
  uri: string;
  format: 'woff2' | 'woff' | 'ttf' | 'otf';
  variantType?: BrandKitFontVariantType;
  weight: string;
  style: string;
  axes?: BrandKitFontAxis[] | null;
  axisSettings?: BrandKitFontAxisSetting[] | null;
  url?: string;
}

export type AssetLibraryFont = BrandKitFont;
export type AssetLibraryFontAxis = BrandKitFontAxis;
export type AssetLibraryFontAxisSetting = BrandKitFontAxisSetting;
export type AssetLibraryFontVariantType = BrandKitFontVariantType;

export interface CodeComponentPropVideoExample {
  src: string;
  poster: string;
}

export interface CodeComponentPropDocumentExample {
  src: string;
  title?: string;
  description?: string;
  filename?: string;
  filesize?: number;
  mimetype?: string;
}
