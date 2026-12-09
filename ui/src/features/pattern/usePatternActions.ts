import { useMemo } from 'react';

import { useAppDispatch } from '@/app/hooks';
import { setDialogWithDataOpen } from '@/features/ui/dialogSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useOpenSharedPart from '@/hooks/useOpenSharedPart';

import type { Pattern } from '@/types/Pattern';

/**
 * Returns what can be done to a pattern: edit it, rename it, delete it.
 *
 * Build's Patterns section offers them all. Edit's Library offers Edit. Edit
 * opens the pattern editor with the page to go back to (?from=). Rename and
 * delete open the pattern dialogs, which both workspaces render.
 *
 * @see useOpenSharedPart()
 * @see PatternDialogs
 */
const usePatternActions = () => {
  const dispatch = useAppDispatch();
  const { urlForPatternEditor } = useEditorNavigation();
  const openSharedPart = useOpenSharedPart();

  return useMemo(
    () => ({
      edit: (pattern: Pattern) =>
        openSharedPart(urlForPatternEditor(pattern.id)),
      rename: (pattern: Pattern) =>
        dispatch(
          setDialogWithDataOpen({
            operation: 'renamePatternConfirm',
            data: pattern,
          }),
        ),
      remove: (pattern: Pattern) =>
        dispatch(
          setDialogWithDataOpen({
            operation: 'deletePatternConfirm',
            data: pattern,
          }),
        ),
    }),
    [dispatch, openSharedPart, urlForPatternEditor],
  );
};

export default usePatternActions;
