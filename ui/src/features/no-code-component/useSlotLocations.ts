import { useMemo } from 'react';

import { useAppSelector } from '@/app/hooks';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import { getSlotLocations } from '@/features/no-code-component/noCodeComponent';
import { useGetComponentsQuery } from '@/services/componentAndLayout';

import type { SlotLocation } from '@/features/no-code-component/noCodeComponent';

/**
 * Where each slot in the pattern's tree is, so every place that names a slot
 * numbers its component the same way.
 *
 * @param skip
 *   Whether to skip the work, for a caller that shows no location right now.
 *
 * @returns The locations, keyed by slot ID, or undefined when skipped.
 */
const useSlotLocations = (
  skip = false,
): Map<string, SlotLocation> | undefined => {
  // A skipped caller does not re-render on layout changes.
  const layout = useAppSelector((state) =>
    skip ? undefined : selectLayout(state),
  );
  const { data: components } = useGetComponentsQuery();
  return useMemo(
    () => (layout ? getSlotLocations(layout, components) : undefined),
    [layout, components],
  );
};

export default useSlotLocations;
