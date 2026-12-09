import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { resolveEditReturnPath } from '@/features/build/shell/workspaceReturn';
import { selectReturnTo } from '@/features/ui/uiSlice';
import { pageDataFormApi } from '@/services/pageDataForm';

/**
 * The Edit home: where returning goes when no page is known.
 */
export const EDIT_HOME_PATH = '/editor';

/**
 * Navigation state set when returning to a page from Build.
 *
 * If the page no longer exists, the editor sends the user to the Edit home
 * instead of showing an error.
 *
 * @see LayoutLoader
 */
export interface ReturnNavigationState {
  canvasReturn: true;
}

/**
 * Whether navigation state comes from returnToPage().
 */
export const isReturnNavigation = (state: unknown): boolean =>
  !!state &&
  typeof state === 'object' &&
  (state as Partial<ReturnNavigationState>).canvasReturn === true;

/**
 * The way back from Build to the page being edited.
 *
 * "Back to <page>", the "← <page>" crumb and the Edit segment all call
 * returnToPage(). It goes to the page the Build location was opened from
 * (?from=), else the page to return to (the last Edit page opened, recorded
 * by useReturnableLocation()), else the Edit home.
 *
 * @see features/build/shell/workspaceReturn.ts
 *
 * Undo/redo history does not survive a page › Build › page round trip:
 * useNavigationListener() clears it when the route moves to another entity,
 * template or code component, and LayoutLoader clears it again when the page
 * layout loads. Every change is auto-saved, so nothing is lost, but changes
 * made before leaving the page can no longer be undone from the top bar.
 *
 * @see useNavigationListener.test.tsx
 */
const useReturnTo = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const returnTo = useAppSelector(selectReturnTo);

  // Extra navigation state can say where the user came from, for a way back.
  const returnToPageWithState = useCallback(
    (state: Record<string, unknown>) => {
      // The page data form was unmounted (or read-only) while away, so its
      // cached version won't reflect AJAX updates. Fetch it again.
      dispatch(
        pageDataFormApi.util.invalidateTags([
          { type: 'PageDataForm', id: 'FORM' },
        ]),
      );
      const target = resolveEditReturnPath(search, returnTo) ?? EDIT_HOME_PATH;
      if (target === `${pathname}${search}`) {
        return;
      }
      navigate(target, {
        state: {
          ...state,
          canvasReturn: true,
        } satisfies ReturnNavigationState,
      });
    },
    [dispatch, navigate, pathname, search, returnTo],
  );

  const returnToPage = useCallback(
    () => returnToPageWithState({}),
    [returnToPageWithState],
  );

  return { returnTo, returnToPage, returnToPageWithState };
};

export default useReturnTo;
