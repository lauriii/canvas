// No imports: the CLI bundles this file.
// @see packages/cli/src/lib/styles/style-outputs.ts

// Any limit; its contents are passed through.
type Limit = object;

/** What an element accepts: `'*'`, a list, or a map of style ID to limit. */
export type AuthoredStyles = '*' | string[] | Record<string, Limit | null>;

/**
 * Converts styles as the API stores them (a list plus limits) to the
 * authored component.yml shape: the list, or a map of style ID to a limit
 * (or null) when any style has one.
 *
 * @see \Drupal\canvas\Style\StyleDeclaration::split()
 */
export const authoredStyles = (
  styles: AuthoredStyles,
  limits: Record<string, Limit> = {},
): AuthoredStyles =>
  Array.isArray(styles) && Object.keys(limits).length > 0
    ? Object.fromEntries(styles.map((style) => [style, limits[style] ?? null]))
    : styles;

/** The same for each named part, which stores `styles` and `limits`. */
export const authoredStyleParts = <
  T extends Record<
    string,
    { label: string; styles: AuthoredStyles; limits?: Record<string, Limit> }
  >,
>(
  parts: T,
): T =>
  Object.fromEntries(
    Object.entries(parts).map(([id, { label, styles, limits }]) => [
      id,
      { label, styles: authoredStyles(styles, limits) },
    ]),
  ) as T;
