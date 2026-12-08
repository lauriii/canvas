import { useGetComponentsQuery } from '@/services/componentAndLayout';

import type { ComponentsList } from '@/types/Component';

const normalizeName = (name: string) => name.trim().toLowerCase();

/**
 * Checks whether a component other than the given one has the name.
 *
 * @param components
 *   The components in the library.
 * @param name
 *   The name to check.
 * @param componentId
 *   The ID of the component that may keep the name, if any.
 */
export function hasComponentName(
  components: ComponentsList | undefined,
  name: string,
  componentId?: string,
): boolean {
  const normalized = normalizeName(name);
  if (!normalized || !components) {
    return false;
  }
  return Object.values(components).some(
    (component) =>
      component.id !== componentId &&
      normalizeName(component.name) === normalized,
  );
}

/**
 * Suggests a name no component has, such as "Card 2" when "Card" is taken.
 *
 * @param components
 *   The components in the library.
 * @param name
 *   The name to suggest.
 */
export function getAvailableComponentName(
  components: ComponentsList | undefined,
  name: string,
): string {
  let available = name;
  for (let number = 2; hasComponentName(components, available); number++) {
    available = `${name} ${number}`;
  }
  return available;
}

/**
 * Warns when a new name for a component matches another component's name.
 *
 * Names need not be unique, as for patterns. But the library shows nothing
 * else that tells two components apart.
 *
 * @param name
 *   The name being entered.
 * @param enabled
 *   Whether the name is for a component.
 * @param componentId
 *   The ID of the component being renamed, if any.
 *
 * @returns
 *   The warning, or null.
 */
export default function useComponentNameWarning(
  name: string,
  enabled: boolean,
  componentId?: string,
): string | null {
  const { data: components } = useGetComponentsQuery(undefined, {
    skip: !enabled,
  });
  return enabled && hasComponentName(components, name, componentId)
    ? 'A component with this name already exists.'
    : null;
}
