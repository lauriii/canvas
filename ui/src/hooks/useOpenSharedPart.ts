import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  getEditReturnFrom,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { selectReturnTo, setReturnTo } from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { isEditEntityPath } from '@/hooks/useWorkspaceMode';

/**
 * The heading of the menu group that opens shared parts from Edit.
 *
 * Edit never names Build: links say what they do, and this heading warns that
 * the change reaches every page that uses the part.
 */
export const CHANGE_FOR_ALL_PAGES = 'Change for all pages';

/**
 * The heading of the menu group that opens a pattern from Edit.
 *
 * Adding a pattern copies it into the page, so a change to the pattern only
 * reaches the places it is added next. Pages that already use it keep their
 * copy.
 */
export const CHANGE_FOR_NEW_USES = 'Change for new uses';

/**
 * Returns a function that opens a shared part from Edit.
 *
 * Every "Change for all pages" and "Change for new uses" link uses it: it
 * records the open page as the page to return to, then navigates to the part
 * with ?from=<page>, including the selected component. Build's "Back to
 * <page>" returns there, with the component still selected. From a Build
 * route, the page it was opened from is kept.
 *
 * useReturnableLocation() records the page as it opens. This makes sure the
 * link leads back to the page it was clicked on even before that has happened.
 *
 * The returned function takes the part's path and, optionally, the uuid of
 * the component the link was opened from, e.g. by right-clicking it: that
 * component is selected when the user comes back, rather than the one
 * selected before.
 *
 * @see useReturnTo()
 */
const useOpenSharedPart = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const title = useEntityTitle();
  const returnTo = useAppSelector(selectReturnTo);

  return useCallback(
    (path: string, componentUuid?: string) => {
      if (isEditEntityPath(pathname)) {
        const [, , entityType, entityId] = pathname.split('/');
        const pagePath = `/editor/${entityType}/${entityId}`;
        if (returnTo?.path !== pagePath) {
          dispatch(
            setReturnTo({ path: pagePath, label: title || 'Untitled page' }),
          );
        }
        navigate(
          withFrom(
            path,
            componentUuid ? `${pagePath}/component/${componentUuid}` : pathname,
          ),
        );
        return;
      }
      navigate(withFrom(path, getEditReturnFrom(search)));
    },
    [dispatch, navigate, pathname, search, returnTo, title],
  );
};

export default useOpenSharedPart;
