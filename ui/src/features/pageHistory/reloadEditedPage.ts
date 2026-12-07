import { FORM_TYPES } from '@/features/form/constants';
import { clearFieldValues } from '@/features/form/formStateSlice';
import { setInitialized } from '@/features/layout/layoutModelSlice';
import { clearSelection } from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { componentInstanceFormApi } from '@/services/componentInstanceForm';
import { contentApi } from '@/services/content';
import { pageDataFormApi } from '@/services/pageDataForm';
import { pendingChangesApi } from '@/services/pendingChangesApi';
import { previewApi, waitForPreviewRequests } from '@/services/preview';

import type { AppDispatch } from '@/app/store';

/**
 * Waits for the editor's writes to the page to land.
 *
 * Call it before replacing the page's draft on the server, so a write the
 * editor queued earlier cannot land after the replacement and undo it.
 */
export const waitForEditorWrites = async (dispatch: AppDispatch) => {
  await waitForPreviewRequests();
  await Promise.allSettled([
    ...dispatch(componentAndLayoutApi.util.getRunningQueriesThunk()),
    ...dispatch(componentAndLayoutApi.util.getRunningMutationsThunk()),
    // Component prop edits are written through this API, not the one above.
    ...dispatch(previewApi.util.getRunningMutationsThunk()),
  ]);
};

/**
 * Has the editor show a page's draft as the server now has it.
 *
 * For when the draft was replaced on the server, outside the editor. The other
 * flows that do this (discarding changes, switching the language, and
 * synchronizing a frontend) have their own copies of this sequence.
 */
export const reloadEditedPage = async (
  dispatch: AppDispatch,
  entityId: string,
) => {
  // Fetch the layout before resetting the editor. LayoutLoader re-seeds the
  // editor from the cached layout as soon as it is not initialized and not
  // fetching, and RTK Query delays an invalidation while other queries run, so
  // it could otherwise re-seed from the layout as it was before.
  await dispatch(
    componentAndLayoutApi.endpoints.getPageLayout.initiate(
      { entityId, entityType: 'canvas_page' },
      { forceRefetch: true, subscribe: false },
    ),
  );
  // LayoutLoader re-seeds the layout and model from the fetched layout, and
  // clears the undo history, which no longer applies.
  dispatch(setInitialized(false));
  // Cached form values and the selection belong to the replaced draft.
  dispatch(clearFieldValues(FORM_TYPES.COMPONENT_INSTANCE_FORM));
  dispatch(clearFieldValues(FORM_TYPES.ENTITY_FORM));
  dispatch(clearSelection());
  // Other readers of the layout, the page's forms, the unpublished changes,
  // and the page's history are outdated too.
  dispatch(componentAndLayoutApi.util.invalidateTags([{ type: 'Layout' }]));
  dispatch(
    pageDataFormApi.util.invalidateTags([{ type: 'PageDataForm', id: 'FORM' }]),
  );
  dispatch(
    componentInstanceFormApi.util.invalidateTags(['ComponentInstanceForm']),
  );
  dispatch(
    pendingChangesApi.util.invalidateTags([
      { type: 'PendingChanges', id: 'LIST' },
    ]),
  );
  dispatch(
    contentApi.util.invalidateTags([{ type: 'PageRevisions', id: entityId }]),
  );
};
