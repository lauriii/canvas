import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {
  BRAND_KIT_CONFIG_FILENAME,
  BRAND_KIT_SCHEMA_URL,
} from '@drupal-canvas/discovery';

/**
 * Which style options this site offers, as stored in the brand kit and in
 * `canvas.brand-kit.json` under `styles`.
 *
 * @see \Drupal\canvas\Entity\BrandKit::getStyleOptions()
 */
export interface BrandKitStyleEntry {
  label?: string;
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

/**
 * The order the site stores style options in: keys sorted at every level and
 * `options` values sorted, as the `orderby` settings of the brand kit's config
 * schema do.
 */
function canonicalStyles(value: unknown): unknown {
  if (Array.isArray(value)) {
    return [...value].sort();
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const record = value as Record<string, unknown>;
  return Object.keys(record)
    .sort()
    .map((key) => [key, canonicalStyles(record[key])]);
}

/**
 * A hash of the style options as push compares them, where none and an empty
 * map are the same, and key and option order do not matter because the site
 * sorts them on save. `canvas pull` records it in `.canvas/pulled.json` as
 * the base of a three-way push.
 */
export function brandKitStylesHash(
  styles: BrandKitStyles | null | undefined,
): string {
  const value = styles && Object.keys(styles).length > 0 ? styles : null;
  return createHash('sha256')
    .update(JSON.stringify(canonicalStyles(value)))
    .digest('hex');
}

/**
 * Checks what the JSON Schema cannot: each fallback must point at an option
 * the style offers. Mirrors the server's BrandKit::validateStyles().
 */
export function collectBrandKitStyleErrors(styles: unknown): string[] {
  if (!styles || typeof styles !== 'object' || Array.isArray(styles)) {
    return [];
  }
  const errors: string[] = [];
  for (const [styleId, entry] of Object.entries(
    styles as Record<string, BrandKitStyleEntry>,
  )) {
    if (!entry || !Array.isArray(entry.options)) {
      continue;
    }
    for (const [from, to] of Object.entries(entry.fallbacks ?? {})) {
      if (!entry.options.includes(to)) {
        errors.push(
          `${styleId}: the fallback for "${from}" is "${to}", which is not in options. Fall back to an option this site offers.`,
        );
      }
    }
  }
  return errors;
}

/**
 * Writes the site's style options into canvas.brand-kit.json, keeping every
 * other key. Removes `styles` when the site offers every option.
 */
export async function writeBrandKitStylesConfig(
  projectRoot: string,
  styles: BrandKitStyles | null | undefined,
): Promise<boolean> {
  const configPath = path.resolve(projectRoot, BRAND_KIT_CONFIG_FILENAME);
  let fileContent: Record<string, unknown> = { $schema: BRAND_KIT_SCHEMA_URL };
  let exists = true;
  try {
    const parsed = JSON.parse(await fs.readFile(configPath, 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      fileContent = parsed as Record<string, unknown>;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    exists = false;
  }
  const hasStyles = styles != null && Object.keys(styles).length > 0;
  if (
    JSON.stringify(fileContent.styles ?? null) ===
    JSON.stringify(hasStyles ? styles : null)
  ) {
    return false;
  }
  if (!hasStyles && !exists) {
    return false;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { styles: _previous, ...rest } = fileContent;
  await fs.writeFile(
    configPath,
    `${JSON.stringify(hasStyles ? { ...rest, styles } : rest, null, 2)}\n`,
    'utf-8',
  );
  return true;
}
