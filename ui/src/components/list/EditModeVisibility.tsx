import { EyeNoneIcon } from '@radix-ui/react-icons';

import UnifiedMenu from '@/components/UnifiedMenu';
import {
  canChooseEditModeKit,
  HIDDEN_IN_EDIT_MODE,
  HIDE_IN_EDIT_MODE,
  SHOW_IN_EDIT_MODE,
  useSetHiddenInEditMode,
} from '@/features/build/editModeKit';

import type React from 'react';
import type { EditModeKitKind } from '@/features/build/editModeKit';

interface EditModeVisibilityProps {
  kind: EditModeKitKind;
  id: string;
  hidden: boolean;
}

/**
 * A Library row menu item: "Hide in Edit mode" or "Show in Edit mode".
 *
 * Shown in Build's Library, and in Edit's to users who choose the Edit-mode
 * kit there (see choosesEditModeKitInEdit()).
 *
 * Renders nothing for users who may not manage that kind of item.
 *
 * @see ui/src/features/build/editModeKit.ts
 */
export const EditModeVisibilityMenuItem: React.FC<EditModeVisibilityProps> = ({
  kind,
  id,
  hidden,
}) => {
  const setHiddenInEditMode = useSetHiddenInEditMode();
  if (!canChooseEditModeKit(kind)) {
    return null;
  }
  return (
    <>
      <UnifiedMenu.Separator />
      <UnifiedMenu.Item
        onClick={(e: React.MouseEvent<HTMLDivElement>) => {
          e.stopPropagation();
          void setHiddenInEditMode(kind, id, !hidden);
        }}
      >
        {hidden ? SHOW_IN_EDIT_MODE : HIDE_IN_EDIT_MODE}
      </UnifiedMenu.Item>
    </>
  );
};

/**
 * Marks a Library row whose item editors are not offered in Edit mode.
 *
 * A native title, because the row already has the preview tooltip.
 */
export const HiddenInEditModeIndicator: React.FC = () => (
  <span
    role="img"
    aria-label={HIDDEN_IN_EDIT_MODE}
    title={HIDDEN_IN_EDIT_MODE}
    data-testid="canvas-hidden-in-edit-mode"
    style={{ display: 'flex', color: 'var(--gray-10)' }}
  >
    <EyeNoneIcon aria-hidden="true" />
  </span>
);
