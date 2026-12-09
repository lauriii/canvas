import type {
  ColorComponentUsage,
  ColorUsageDetailsResponse,
} from '@/services/brandKit';
import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';

/**
 * Keep only one usage per component UUID.
 */
export function deduplicateUsagesByComponentUuid<T extends ColorComponentUsage>(
  usages: T[],
): T[] {
  const seen = new Set<string>();
  return usages.filter((usage) => {
    if (seen.has(usage.component_uuid)) {
      return false;
    }
    seen.add(usage.component_uuid);
    return true;
  });
}

/**
 * Count distinct component instances per entity.
 */
export function countUniqueComponentUsages<
  T extends { usages: ColorComponentUsage[] },
>(entities: T[]): number {
  return entities.reduce(
    (sum, entity) =>
      sum + deduplicateUsagesByComponentUuid(entity.usages).length,
    0,
  );
}

/**
 * Count distinct component instances across the current + config usage buckets.
 */
export function countUniqueCurrentAndConfigUsages(
  usageDetails?: Pick<ColorUsageDetailsResponse, 'current' | 'config'>,
): number {
  if (!usageDetails) {
    return 0;
  }
  const currentCount = countUniqueComponentUsages(usageDetails.current ?? []);
  const configCount = countUniqueComponentUsages(usageDetails.config ?? []);
  return currentCount + configCount;
}

/**
 * The components that use a color, and where each of them does.
 */
export interface ColorComponentUse {
  // The component's ID, e.g. "js.card".
  componentId: string;
  // Where it uses the color, grouped as a component's usage response is:
  // saved content under "content", config entities under their entity type.
  usage: ComponentUsageDetailsResponse;
}

/**
 * Groups a color's usage by the components that use it, in order of use.
 *
 * Current revisions of content and config entities count; prior revisions do
 * not, as pages no longer show them.
 */
export function groupColorUsageByComponent(
  usageDetails?: Pick<ColorUsageDetailsResponse, 'current' | 'config'> | null,
): ColorComponentUse[] {
  const byComponent = new Map<string, ComponentUsageDetailsResponse>();
  const add = (
    usage: ColorComponentUsage,
    group: string,
    item: NonNullable<ComponentUsageDetailsResponse[string]>[number],
  ) => {
    const groups = byComponent.get(usage.component_id) ?? {};
    const items = groups[group] ?? [];
    if (!items.some((existing) => existing.id === item.id)) {
      items.push(item);
    }
    byComponent.set(usage.component_id, { ...groups, [group]: items });
  };
  (usageDetails?.current ?? []).forEach((entity) =>
    entity.usages.forEach((usage) =>
      add(usage, 'content', {
        id: entity.id,
        title: entity.title,
        type: entity.type,
      }),
    ),
  );
  (usageDetails?.config ?? []).forEach((entity) =>
    entity.usages.forEach((usage) =>
      add(usage, entity.type, { id: entity.id, title: entity.title }),
    ),
  );
  return [...byComponent].map(([componentId, usage]) => ({
    componentId,
    usage,
  }));
}
