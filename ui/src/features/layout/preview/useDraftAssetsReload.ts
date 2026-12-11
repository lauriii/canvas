import { useEffect, useRef } from 'react';

import { useAppDispatch } from '@/app/hooks';
import { reloadPreview } from '@/features/pagePreview/previewSlice';
import { onAutoSavesChangedInOtherTab } from '@/services/autoSavesBroadcast';
import {
  pendingChangesApi,
  useGetAllPendingChangesQuery,
} from '@/services/pendingChangesApi';

import type { PendingChanges } from '@/services/pendingChangesApi';

// The config entity types whose draft files the preview loads.
const DRAFT_ASSET_ENTITY_TYPES = ['asset_library', 'js_component'];

/**
 * Describes the code component and asset library drafts among the changes.
 *
 * Changes when a draft is saved, published, or discarded.
 */
export const getDraftAssetsSignature = (changes: PendingChanges): string =>
  Object.entries(changes)
    .filter(([, change]) =>
      DRAFT_ASSET_ENTITY_TYPES.includes(change.entity_type),
    )
    .map(([pointer, change]) => `${pointer}:${change.data_hash}`)
    .sort()
    .join('\n');

/**
 * Reloads the preview when code component or asset library drafts change.
 *
 * The pending changes are polled, and fetched as soon as another tab of this
 * browser changes auto-saves, for example the code editor.
 */
export const useDraftAssetsReload = (): void => {
  const dispatch = useAppDispatch();
  const { data: changes } = useGetAllPendingChangesQuery();
  const signature = changes && getDraftAssetsSignature(changes);
  const previousSignatureRef = useRef(signature);

  useEffect(() => {
    if (signature === undefined) {
      return;
    }
    if (
      previousSignatureRef.current !== undefined &&
      previousSignatureRef.current !== signature
    ) {
      dispatch(reloadPreview());
    }
    previousSignatureRef.current = signature;
  }, [dispatch, signature]);

  useEffect(
    () =>
      onAutoSavesChangedInOtherTab(() => {
        dispatch(
          pendingChangesApi.util.invalidateTags([
            { type: 'PendingChanges', id: 'LIST' },
          ]),
        );
      }),
    [dispatch],
  );
};
