import { componentSubtreeMatchesType } from '@/features/layout/layoutUtils';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { PatternsList } from '@/types/Pattern';

/**
 * The component ID prefix of no-code components, which are synced patterns.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
export const NO_CODE_COMPONENT_PREFIX = 'no_code.';

/**
 * Whether a component ID or instance type is a no-code component.
 *
 * @param componentType
 *   A component ID (`no_code.hero`) or instance type (`no_code.hero@abc123`).
 */
export function isNoCodeComponent(componentType?: string | null): boolean {
  return Boolean(componentType?.startsWith(NO_CODE_COMPONENT_PREFIX));
}

/**
 * The ID of the synced pattern behind a no-code component.
 *
 * @param componentType
 *   A component ID (`no_code.hero`) or instance type (`no_code.hero@abc123`).
 *
 * @returns
 *   The pattern ID, or null if the component is not a no-code component.
 */
export function getNoCodePatternId(
  componentType?: string | null,
): string | null {
  if (!componentType || !isNoCodeComponent(componentType)) {
    return null;
  }
  const [componentId] = componentType.split('@');
  return componentId.substring(NO_CODE_COMPONENT_PREFIX.length) || null;
}

/**
 * Finds a no-code component of one of the given patterns in a tree.
 *
 * @param nodes
 *   The root nodes of the tree.
 * @param patternIds
 *   The IDs of the patterns to look for.
 *
 * @returns
 *   The ID of the pattern of the first one found, or null if there is none.
 */
export function findNoCodeComponent(
  nodes: ComponentNode[],
  patternIds: Set<string>,
): string | null {
  let found: string | null = null;
  nodes.some((node) =>
    componentSubtreeMatchesType(node, (type) => {
      const patternId = getNoCodePatternId(type);
      if (patternId !== null && patternIds.has(patternId)) {
        found = patternId;
        return true;
      }
      return false;
    }),
  );
  return found;
}

/**
 * Whether a tree contains a no-code component of one of the given patterns.
 *
 * @param nodes
 *   The root nodes of the tree.
 * @param patternIds
 *   The IDs of the patterns to look for.
 */
export function containsNoCodeComponent(
  nodes: ComponentNode[],
  patternIds: Set<string>,
): boolean {
  return findNoCodeComponent(nodes, patternIds) !== null;
}

/**
 * The patterns that cannot be inserted into a pattern's tree.
 *
 * A component cannot contain itself, so the pattern's tree cannot contain its
 * own component, or a pattern that contains it at any depth. This uses the
 * saved patterns, as the server does when it validates the pattern.
 *
 * @param patternId
 *   The ID of the pattern being edited.
 * @param patterns
 *   The saved patterns.
 *
 * @returns
 *   The pattern ID, and the IDs of the patterns that contain its component.
 */
export function getPatternsContainingComponent(
  patternId: string,
  patterns: PatternsList,
): Set<string> {
  const containing = new Set([patternId]);
  let found = true;
  while (found) {
    found = false;
    for (const pattern of Object.values(patterns)) {
      if (
        !containing.has(pattern.id) &&
        containsNoCodeComponent(pattern.layoutModel.layout, containing)
      ) {
        containing.add(pattern.id);
        found = true;
      }
    }
  }
  return containing;
}
