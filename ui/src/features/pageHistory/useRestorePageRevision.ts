import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import { useAppDispatch, useAppStore } from '@/app/hooks';
import { addOrUpdateAutoSavesHash } from '@/components/review/PublishReview.slice';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import {
  reloadEditedPage,
  waitForEditorWrites,
} from '@/features/pageHistory/reloadEditedPage';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { useRestorePageRevisionMutation } from '@/services/content';

import type { AutoSavesHash } from '@/types/AutoSaves';

export const RESTORE_CONFLICT_MESSAGE =
  'Someone else changed this page since you opened it. Refresh to see their changes, then try again.';
export const RESTORE_ERROR_MESSAGE =
  'The version could not be restored. Please try again.';

/**
 * The key the page's layout hashes are stored under.
 *
 * Hashes are keyed by the URL of the request that returned them, from
 * "canvas/api/" on and without the query string. For a page, that request is
 * the layout GET.
 *
 * @see extractAutoSavesRequestUrl()
 * @see componentAndLayoutApi.endpoints.getPageLayout
 */
export const pageLayoutAutoSavesKey = (entityId: string) =>
  `canvas/api/v0/layout/canvas_page/${entityId}`;

const errorStatus = (error: unknown) =>
  typeof error === 'object' && error !== null && 'status' in error
    ? error.status
    : undefined;

/**
 * Restores a revision of a page as its draft, and shows it in the editor.
 */
export const useRestorePageRevision = () => {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const navigate = useNavigate();
  const [restore] = useRestorePageRevisionMutation();
  const [isRestoring, setIsRestoring] = useState(false);
  // Set at once, unlike the state, so a second call made before a re-render
  // is refused too.
  const inProgress = useRef(false);

  const restoreRevision = useCallback(
    async (entityId: string, revisionId: number): Promise<boolean> => {
      // One restore at a time: a second one would start from the editor
      // state the first is replacing.
      if (inProgress.current) {
        return false;
      }
      inProgress.current = true;
      setIsRestoring(true);
      try {
        await waitForEditorWrites(dispatch);
        const key = pageLayoutAutoSavesKey(entityId);
        // A comparison opened from a link loads no layout, so there are no
        // hashes to send yet. Load them as opening the editor does.
        if (!store.getState().publishReview.autoSavesHash[key]) {
          await dispatch(
            componentAndLayoutApi.endpoints.getPageLayout.initiate(
              { entityId, entityType: 'canvas_page' },
              { subscribe: false },
            ),
          );
        }
        // Read the hashes after the writes above updated them. The restore
        // URL is not the layout's, so the injection in baseQuery.ts would not
        // find them.
        const { autoSavesHash, clientInstanceId } =
          store.getState().publishReview;
        let autoSaves: AutoSavesHash;
        try {
          ({ autoSaves } = await restore({
            entityId,
            revisionId,
            autoSaves: autoSavesHash[key] ?? {},
            clientInstanceId,
          }).unwrap());
        } catch (error) {
          const status = errorStatus(error);
          if (status === 409) {
            toast.error(RESTORE_CONFLICT_MESSAGE, {
              action: {
                label: 'Refresh',
                onClick: () => window.location.reload(),
              },
            });
          } else if (status === 422) {
            toast.error(extractErrorMessageFromApiResponse(error));
          } else {
            toast.error(RESTORE_ERROR_MESSAGE);
          }
          return false;
        }
        // Store the hashes first: the editor's next write sends them, and the
        // server rejects the ones from before the restore.
        if (autoSaves) {
          dispatch(addOrUpdateAutoSavesHash({ [key]: autoSaves }));
        }
        // The editor reads the layout once per page; have it read the draft the
        // restore made.
        await reloadEditedPage(dispatch, entityId);
        // Leave a selected component's route, or the version comparison.
        navigate(`/editor/canvas_page/${entityId}`);
        toast.success('Version restored');
        return true;
      } finally {
        inProgress.current = false;
        setIsRestoring(false);
      }
    },
    [dispatch, navigate, restore, store],
  );

  return { restoreRevision, isRestoring };
};
