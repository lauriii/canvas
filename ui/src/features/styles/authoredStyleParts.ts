// No imports: the CLI bundles this file.
// @see packages/cli/src/lib/styles/style-outputs.ts

// Any limit; only its condition is read.
type Limit = object;

/** Named parts, as the API stores them or as component.yml has them. */
type StyleParts = Record<
  string,
  {
    label: string;
    styles: string[] | Record<string, Limit | null>;
    limits?: Record<string, Limit>;
    visible_if?: unknown;
  }
>;

/**
 * Converts parts as the API stores them (`styles` list plus `limits`) to the
 * authored component.yml shape: a list, or a map of style ID to a limit when
 * any style has one.
 */
export function authoredStyleParts<T extends StyleParts>(parts: T): T {
  // The site stores conditions as JSON; component.yml has them as maps.
  const withCondition = <L extends object>(item: L): L =>
    'visible_if' in item && typeof item.visible_if === 'string'
      ? { ...item, visible_if: JSON.parse(item.visible_if) }
      : item;
  return Object.fromEntries(
    Object.entries(parts).map(([id, part]) => {
      const styles = Array.isArray(part.styles)
        ? part.styles
        : Object.keys(part.styles);
      const limits = part.limits ?? {};
      return [
        id,
        {
          label: part.label,
          ...(part.visible_if === undefined
            ? {}
            : { visible_if: withCondition(part).visible_if }),
          styles:
            Array.isArray(part.styles) && Object.keys(limits).length > 0
              ? Object.fromEntries(
                  styles.map((style) => [
                    style,
                    limits[style] ? withCondition(limits[style]) : null,
                  ]),
                )
              : part.styles,
        },
      ];
    }),
  ) as T;
}
