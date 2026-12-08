import { useCallback } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { findExposedSlotsInSubtree } from '@/features/layout/exposedSlots';
import {
  deleteNode,
  selectExposedSlots,
  selectLayout,
  selectNoCodeComponent,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  getDisplayNameForNode,
} from '@/features/layout/layoutUtils';
import { isPublishedSlotName } from '@/features/no-code-component/noCodeComponent';
import useIsNoCodeComponentContext from '@/features/no-code-component/useIsNoCodeComponentContext';
import { usePublishedNoCodeProps } from '@/features/no-code-component/usePublishedNoCodeComponent';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import {
  EditorFrameContext,
  selectEditorFrameContext,
  unsetHoveredComponent,
} from '@/features/ui/uiSlice';
import { useGetComponentsQuery } from '@/services/componentAndLayout';

import type { ComponentsList } from '@/types/Component';

/**
 * Deletes a component, protecting the slots that content depends on.
 *
 * In the template editor, deleting a component that hosts an exposed slot
 * opens a confirmation dialog instead. In the pattern editor, so does deleting
 * a component that hosts a published component slot, because pages that use
 * the component lose the content in that slot.
 *
 * @returns A callback that deletes the component, or opens the confirmation
 *   dialog when exposed or component slots are at stake. The callback returns
 *   TRUE when the dialog was opened (the deletion is deferred to it).
 */
export default function useProtectedDeleteNode() {
  const dispatch = useAppDispatch();
  const layout = useAppSelector(selectLayout);
  const exposedSlots = useAppSelector(selectExposedSlots);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const isTemplateContext =
    useAppSelector(selectEditorFrameContext) === EditorFrameContext.TEMPLATE;
  const isNoCodeComponentContext = useIsNoCodeComponentContext();
  const { slotNames: publishedSlotNames } = usePublishedNoCodeProps();
  const { data: components } = useGetComponentsQuery();

  return useCallback(
    (componentUuid: string): boolean => {
      if (isTemplateContext || isNoCodeComponentContext) {
        const componentNode = findComponentByUuid(layout, componentUuid);
        const hostedSlots = !componentNode
          ? []
          : isTemplateContext
            ? findExposedSlotsInSubtree(exposedSlots, componentNode)
            : findExposedSlotsInSubtree(
                noCodeComponent?.slots,
                componentNode,
              ).filter(({ fieldName }) =>
                isPublishedSlotName(fieldName, publishedSlotNames),
              );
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
                isComponentSlots: !isTemplateContext,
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
    [
      isTemplateContext,
      isNoCodeComponentContext,
      publishedSlotNames,
      layout,
      exposedSlots,
      noCodeComponent,
      components,
      dispatch,
    ],
  );
}
