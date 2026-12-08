import { useEffect, useRef } from 'react';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { ExclamationTriangleIcon } from '@radix-ui/react-icons';
import { Flex, Tooltip } from '@radix-ui/themes';

import { isComponentSlotFilled } from '@/features/no-code-component/noCodeComponent';

import type React from 'react';
import type { RegionNode } from '@/features/layout/layoutModelSlice';

export const COMPONENT_SLOT_EMPTY_MESSAGE =
  'Component slots stay empty here. Move this content out before publishing.';

/**
 * Marks a component slot that holds content, which blocks publishing.
 */
export const ComponentSlotNotEmptyIcon: React.FC<{ testId: string }> = ({
  testId,
}) => (
  <Tooltip content={COMPONENT_SLOT_EMPTY_MESSAGE}>
    <Flex align="center" aria-label="Slot is not empty" data-testid={testId}>
      <ExclamationTriangleIcon color="var(--amber-9)" />
    </Flex>
  </Tooltip>
);

/**
 * Warns when content lands in a component slot, however it got there.
 *
 * @param layout
 *   The pattern's tree.
 * @param targets
 *   The IDs of the slots in the tree that component slots use, or undefined
 *   when the pattern is not a component.
 */
export const useComponentSlotContentWarning = (
  layout: RegionNode[],
  targets: readonly string[] | undefined,
) => {
  const { patternId } = useParams();
  const filled = useRef<{ patternId?: string; slotIds: Set<string> } | null>(
    null,
  );
  useEffect(() => {
    if (!targets) {
      filled.current = null;
      return;
    }
    // Keyed by slot ID, so renaming a filled slot does not warn again.
    const slotIds = new Set(
      targets.filter((slotId) => isComponentSlotFilled(layout, slotId)),
    );
    // The slot field's warning covers content the pattern loads with, so the
    // toast is only for a slot that becomes filled while editing.
    if (
      filled.current?.patternId === patternId &&
      [...slotIds].some((slotId) => !filled.current?.slotIds.has(slotId))
    ) {
      // The default toast width fits only short status messages.
      toast.warning(COMPONENT_SLOT_EMPTY_MESSAGE, {
        style: { width: 'max-content' },
      });
    }
    filled.current = { patternId, slotIds };
  }, [layout, targets, patternId]);
};
