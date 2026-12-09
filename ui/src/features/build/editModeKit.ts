import { useCallback } from 'react';
import { toast } from 'sonner';

import { canBuild } from '@/hooks/useWorkspaceMode';
import { useSetComponentHiddenInEditModeMutation } from '@/services/componentAndLayout';
import { useSetPatternHiddenInEditModeMutation } from '@/services/patterns';
import { hasPermission } from '@/utils/permissions';

/**
 * The Edit-mode kit: which components and patterns editors can add.
 *
 * Site builders choose it in Build: on Library rows and on the Build home's
 * "What editors can add" card. Edit's Library ("Add") and the Edit home's
 * "Start from a pattern" leave hidden items out for everyone, builders
 * included, so Edit shows exactly what editors get. Users who may administer
 * components but can't reach Build choose it in Edit's Library instead, where
 * hidden items then stay listed and marked.
 *
 * @see choosesEditModeKitInEdit()
 *
 * It only guides the UI: the server keeps listing and accepting hidden items.
 *
 * @see \Drupal\canvas\Entity\EditModeVisibilityInterface
 */

export type EditModeKitKind = 'component' | 'pattern';

export const HIDE_IN_EDIT_MODE = 'Hide in Edit mode';
export const SHOW_IN_EDIT_MODE = 'Show in Edit mode';
export const HIDDEN_IN_EDIT_MODE = 'Hidden in Edit mode';

// The permission that manages each kind of item.
const PERMISSIONS: Record<EditModeKitKind, string> = {
  component: 'components',
  pattern: 'patterns',
};

interface EditModeKitItem {
  hiddenInEditMode?: boolean;
}

/**
 * Whether the current user may choose if items of a kind are offered in Edit.
 */
export const canChooseEditModeKit = (kind: EditModeKitKind): boolean =>
  hasPermission(PERMISSIONS[kind]);

/**
 * Whether the current user chooses the Edit-mode kit in Edit's Library.
 *
 * True for users who may administer components but can't reach Build, where
 * the kit is chosen otherwise. Each row's toggle still follows
 * canChooseEditModeKit() for its kind.
 *
 * @see canBuild()
 */
export const choosesEditModeKitInEdit = (): boolean =>
  hasPermission('components') && !canBuild();

/**
 * Whether an item is offered in Edit mode.
 */
export const isOfferedInEditMode = (item: EditModeKitItem): boolean =>
  !item.hiddenInEditMode;

/**
 * Leaves out the items that are hidden in Edit mode.
 */
export const offeredInEditMode = <T extends EditModeKitItem>(
  items: Record<string, T>,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(items).filter(([, item]) => isOfferedInEditMode(item)),
  );

/**
 * Returns a function that hides or shows an item in Edit mode.
 *
 * The listing updates at once, and is restored with an error message if the
 * server rejects the change.
 */
export const useSetHiddenInEditMode = () => {
  const [setComponentHidden] = useSetComponentHiddenInEditModeMutation();
  const [setPatternHidden] = useSetPatternHiddenInEditModeMutation();

  return useCallback(
    async (kind: EditModeKitKind, id: string, hidden: boolean) => {
      const setHidden =
        kind === 'component' ? setComponentHidden : setPatternHidden;
      try {
        await setHidden({ id, hidden }).unwrap();
      } catch {
        toast.error(
          `Could not ${hidden ? 'hide' : 'show'} it in Edit mode. Try again.`,
        );
      }
    },
    [setComponentHidden, setPatternHidden],
  );
};
