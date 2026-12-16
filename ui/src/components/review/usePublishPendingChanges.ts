import { useCallback } from 'react';

import { useAppDispatch } from '@/app/hooks';
import { setUpdatePreview } from '@/features/layout/layoutModelSlice';
import { setInitialPageData } from '@/features/pageData/pageDataSlice';
import { assetLibraryApi } from '@/services/assetLibrary';
import { brandKitApi } from '@/services/brandKit';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { contentApi } from '@/services/content';
import { pageDataFormApi } from '@/services/pageDataForm';
import { patternApi } from '@/services/patterns';
import { usePublishAllPendingChangesMutation } from '@/services/pendingChangesApi';
import { stylesApi } from '@/services/styles';
import { findInChanges } from '@/utils/function-utils';

import type { PendingChanges } from '@/services/pendingChangesApi';
import type { UnpublishedChange } from '@/types/Review';

interface PublishPendingChangesOptions {
  currentEntityId?: string;
  currentEntityType?: string;
  entityFormFields?: Record<string, unknown>;
}

const buildPendingChangesPayload = (
  selectedChanges: UnpublishedChange[],
): PendingChanges =>
  selectedChanges.reduce((acc, change) => {
    acc[change.pointer] = {
      entity_type: change.entity_type,
      entity_id: change.entity_id,
      data_hash: change.data_hash,
      langcode: change.langcode,
      owner: change.owner,
      label: change.label,
      updated: change.updated,
    };
    return acc;
  }, {} as PendingChanges);

export const usePublishPendingChanges = ({
  currentEntityId,
  currentEntityType,
  entityFormFields,
}: PublishPendingChangesOptions = {}) => {
  const dispatch = useAppDispatch();
  const [publishAllChanges, publishState] =
    usePublishAllPendingChangesMutation();

  const publishPendingChanges = useCallback(
    async (selectedChanges: UnpublishedChange[]): Promise<boolean> => {
      if (!selectedChanges?.length) {
        return false;
      }

      const changesToPublish = buildPendingChangesPayload(selectedChanges);
      const isCurrentChanged = findInChanges(
        changesToPublish,
        currentEntityId,
        currentEntityType,
      );
      const changedCodeComponentIds = Object.values(changesToPublish)
        .filter((change) => change.entity_type === 'js_component')
        .map((change) => String(change.entity_id));
      const changedAssetLibraryIds = Object.values(changesToPublish)
        .filter((change) => change.entity_type === 'asset_library')
        .map((change) => String(change.entity_id));
      const changedBrandKitIds = Object.values(changesToPublish)
        .filter((change) => change.entity_type === 'brand_kit')
        .map((change) => String(change.entity_id));

      try {
        await publishAllChanges(changesToPublish).unwrap();
      } catch {
        // Error state is handled in pendingChangesApi.publishAllPendingChanges.
        return false;
      }

      if (isCurrentChanged && currentEntityId && currentEntityType) {
        // Update the isPublished and isNew status.
        dispatch(
          componentAndLayoutApi.util.updateQueryData(
            'getPageLayout',
            { entityId: currentEntityId, entityType: currentEntityType },
            (draft) => {
              draft.isPublished = true;
              draft.isNew = false;
            },
          ),
        );

        // Pause updating the preview/POSTing to Drupal for this action.
        dispatch(setUpdatePreview(false));

        // Keep the current page timestamp aligned so later autosaves are not
        // treated as stale after publishing.
        if (entityFormFields && 'changed' in entityFormFields) {
          dispatch(setUpdatePreview(false));
          dispatch(
            setInitialPageData({
              values: {
                ...entityFormFields,
                changed: Math.floor(new Date().getTime() / 1000),
              },
              owner: {
                entityType: currentEntityType,
                entityId: currentEntityId,
              },
            }),
          );
        }

        // Refetch the form for the newly published revision.
        dispatch(
          pageDataFormApi.util.invalidateTags([
            { type: 'PageDataForm', id: 'FORM' },
          ]),
        );
      }

      dispatch(
        contentApi.util.invalidateTags([{ type: 'Content', id: 'LIST' }]),
      );

      if (changedCodeComponentIds.length) {
        // Invalidate cache of all changed code component entities. This is
        // critical to prevent data loss, which would otherwise occur in the
        // following scenario:
        // 1. A code component change is auto-saved, then published.
        // 2. As a result, the auto-save entry gets deleted on the backend.
        // 3. The auto-save that occurred previously invalidated the auto-save
        //    query cache, so fetching data for the code component will correctly
        //    see the 204 response that is now returned.
        // 4. That will cause a fallback to the canonical source of the config
        //    entity. This is why we need to invalidate the cache for those.
        //    In the absence of this, a stale version would be returned, which
        //    would get auto-saved if anything changes, resulting to the loss of
        //    changes in step 1. E.g. with newly created and first-time published
        //    code components, this would wipe out all data.
        dispatch(
          componentAndLayoutApi.util.invalidateTags(
            changedCodeComponentIds.map((id) => ({
              type: 'CodeComponents',
              id,
            })),
          ),
        );
      }

      // Publishing changes the auto-save starting point of a config entity, and
      // the next auto-save must send the new value, otherwise the server rejects
      // it with a 409. The code editor does not subscribe to the auto-save
      // queries after it loads its data, so invalidating their tags does not
      // refetch them.
      changedCodeComponentIds.forEach((id) => {
        dispatch(
          componentAndLayoutApi.endpoints.getAutoSave.initiate(id, {
            forceRefetch: true,
            subscribe: false,
          }),
        );
      });
      changedAssetLibraryIds.forEach((id) => {
        dispatch(
          assetLibraryApi.endpoints.getAutoSave.initiate(id, {
            forceRefetch: true,
            subscribe: false,
          }),
        );
      });

      if (changedBrandKitIds.length) {
        dispatch(
          brandKitApi.util.invalidateTags([
            ...changedBrandKitIds.flatMap((id) => [
              { type: 'BrandKits' as const, id },
              { type: 'BrandKitsAutoSave' as const, id },
            ]),
            { type: 'BrandKits' as const, id: 'LIST' },
          ]),
        );
      }

      // A published style library, or global CSS with its classes, changes
      // the styles every editor sees.
      if (
        Object.values(changesToPublish).some((change) =>
          ['style_library', 'asset_library'].includes(change.entity_type),
        )
      ) {
        dispatch(
          stylesApi.util.invalidateTags([
            'StyleLibraries',
            'StyleLibraryAutoSave',
            { type: 'Styles', id: 'LIST' },
            { type: 'Styles', id: 'UNBRANDED' },
          ]),
        );
      }

      // A published pattern changes the tree that inserting or detaching it
      // copies.
      if (
        Object.values(changesToPublish).some(
          (change) => change.entity_type === 'pattern',
        )
      ) {
        dispatch(
          patternApi.util.invalidateTags([{ type: 'Patterns', id: 'LIST' }]),
        );
      }

      // Publishing creates a new revision, which may change which colors are
      // in use on current revisions. Invalidate all cached color usage
      // details so the delete gate reflects the new state.
      dispatch(brandKitApi.util.invalidateTags(['ColorUsageDetails']));

      return true;
    },
    [
      currentEntityId,
      currentEntityType,
      dispatch,
      entityFormFields,
      publishAllChanges,
    ],
  );

  return [publishPendingChanges, publishState] as const;
};
