// Any limit; its contents are passed through.
type Limit = object;

/** What an element accepts: `'*'`, a list, or a map of style ID to limit. */
export type AuthoredStyles<L extends Limit = Limit> =
  '*' | string[] | Record<string, L | null>;

/**
 * Joins style IDs and their limits, as the code editor keeps them, into the
 * authored component.yml shape: the list, or a map of style ID to a limit
 * (or null) when a listed style has one. Limits of styles not listed are
 * dropped.
 *
 * @see \Drupal\canvas\Style\StyleDeclaration::toAuthored()
 */
export const authoredStyles = <L extends Limit>(
  styles: AuthoredStyles<L>,
  limits: Record<string, L> = {},
): AuthoredStyles<L> =>
  Array.isArray(styles) && styles.some((style) => limits[style] !== undefined)
    ? Object.fromEntries(styles.map((style) => [style, limits[style] ?? null]))
    : styles;

/** The same for each named part, which keeps `styles` and `limits`. */
export const authoredStyleParts = <L extends Limit>(
  parts: Record<
    string,
    { label: string; styles: string[]; limits?: Record<string, L> }
  >,
): Record<string, { label: string; styles: Exclude<AuthoredStyles<L>, '*'> }> =>
  Object.fromEntries(
    Object.entries(parts).map(([id, { label, styles, limits }]) => [
      id,
      {
        label,
        styles: authoredStyles(styles, limits) as Exclude<
          AuthoredStyles<L>,
          '*'
        >,
      },
    ]),
  );

/**
 * Splits a list or a map of style ID to limit (or null) into style IDs and
 * limits: the inverse of authoredStyles().
 *
 * @see \Drupal\canvas\Style\StyleDeclaration::split()
 */
export const splitStyles = <L extends Limit>(
  styles: Exclude<AuthoredStyles<L>, '*'>,
): { styles: string[]; limits: Record<string, L> } =>
  Array.isArray(styles)
    ? { styles, limits: {} }
    : {
        styles: Object.keys(styles),
        limits: Object.fromEntries(
          Object.entries(styles).filter(
            (entry): entry is [string, L] => entry[1] !== null,
          ),
        ),
      };
