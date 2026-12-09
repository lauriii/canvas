import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';

import { useAppDispatch } from '@/app/hooks';
import { setReturnTo } from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { getTaskOrigin, isEditEntityPath } from '@/hooks/useWorkspaceMode';

import type { ReturnTo } from '@/features/ui/uiSlice';

/**
 * Records the open Edit page as the page to return to from Build.
 *
 * Only Edit entity routes are recorded (/editor/:entityType/:entityId), not
 * templates, patterns or page templates, with the page's title.
 *
 * A page that only previews a task opened from Build (e.g. the brand kit
 * opened from the Build home, ?task=brand-kit&from=/build) is not recorded:
 * the user did not choose to edit it, so it must not become the way back.
 *
 * @see getTaskOrigin()
 *
 * Call it once, from the editor layout.
 */
const useReturnableLocation = () => {
  const { pathname, search } = useLocation();
  const dispatch = useAppDispatch();
  const entityTitle = useEntityTitle();
  const [, , entityType, entityId] = pathname.split('/');
  const isEditPage =
    isEditEntityPath(pathname) && getTaskOrigin(search) === null;
  const lastRecorded = useRef('');

  const returnTo = useMemo((): ReturnTo | null => {
    if (!isEditPage) {
      return null;
    }
    return {
      path: `/editor/${entityType}/${entityId}`,
      label: entityTitle || 'Untitled page',
    };
  }, [isEditPage, entityType, entityId, entityTitle]);

  useEffect(() => {
    if (!returnTo) {
      return;
    }
    // Record only actual changes.
    const serialized = JSON.stringify(returnTo);
    if (serialized !== lastRecorded.current) {
      lastRecorded.current = serialized;
      dispatch(setReturnTo(returnTo));
    }
  }, [dispatch, returnTo]);
};

export default useReturnableLocation;
