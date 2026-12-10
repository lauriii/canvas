import { useCallback } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { findExposedSlotsInSubtree } from '@/features/layout/exposedSlots';
import {
  deleteNode,
  selectExposedSlots,
  selectLayout,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  getDisplayNameForNode,
} from '@/features/layout/layoutUtils';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import { unsetHoveredComponent } from '@/features/ui/uiSlice';
import useExposedSlotOwner from '@/hooks/useExposedSlotOwner';
import { useGetComponentsQuery } from '@/services/componentAndLayout';

import type { ComponentsList } from '@/types/Component';

/**
 * Deletes a component through the exposed-slot protection.
 *
 * In the template and page variant editors, deleting a component that hosts
 * an exposed slot opens a confirmation dialog instead.
 *
 * @returns A callback that deletes the component, or opens the confirmation
 *   dialog when exposed slots are at stake. The callback returns TRUE when
 *   the dialog was opened (the deletion is deferred to it).
 */
export default function useProtectedDeleteNode() {
  const dispatch = useAppDispatch();
  const layout = useAppSelector(selectLayout);
  const exposedSlots = useAppSelector(selectExposedSlots);
  // Content templates and page variants expose slots.
  const canExposeSlots = useExposedSlotOwner() !== null;
  const { data: components } = useGetComponentsQuery();

  return useCallback(
    (componentUuid: string): boolean => {
      if (canExposeSlots) {
        const componentNode = findComponentByUuid(layout, componentUuid);
        const hostedSlots = componentNode
          ? findExposedSlotsInSubtree(exposedSlots, componentNode)
          : [];
        if (componentNode && hostedSlots.length > 0) {
          dispatch(
            setDialogWithDataOpen({
              operation: 'deleteComponentWithExposedSlots',
              data: {
                componentUuid,
                componentName: getDisplayNameForNode(
                  componentNode,
                  null,
                  components as ComponentsList,
                ),
                fieldNames: hostedSlots.map((entry) => entry.fieldName),
                labels: hostedSlots.map((entry) => entry.definition.label),
              },
            }),
          );
          dispatch(unsetHoveredComponent());
          return true;
        }
      }
      dispatch(deleteNode(componentUuid));
      return false;
    },
    [canExposeSlots, layout, exposedSlots, components, dispatch],
  );
}
