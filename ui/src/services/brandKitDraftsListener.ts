import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit';

import {
  BRAND_KIT_ID,
  DESIGN_TOKEN_DRAFT_PREFIX,
} from '@/features/brandKit/constants';
import { brandKitApi } from '@/services/brandKit';
import { pendingChangesApi } from '@/services/pendingChangesApi';

/**
 * Fetches the Brand Kit's design values again when Review changes publishes
 * changes, or discards a design value draft.
 *
 * A listener, so neither API module imports the other in both directions.
 */
export const brandKitDraftsListener = createListenerMiddleware();

brandKitDraftsListener.startListening({
  matcher: isAnyOf(
    pendingChangesApi.endpoints.publishAllPendingChanges.matchFulfilled,
    pendingChangesApi.endpoints.discardPendingChange.matchFulfilled,
  ),
  effect: (action, { dispatch }) => {
    const discarded =
      pendingChangesApi.endpoints.discardPendingChange.matchFulfilled(action)
        ? String(action.meta.arg.originalArgs.entity_id)
        : null;
    if (discarded === null || discarded.startsWith(DESIGN_TOKEN_DRAFT_PREFIX)) {
      dispatch(
        brandKitApi.util.invalidateTags([
          { type: 'BrandKits', id: BRAND_KIT_ID },
        ]),
      );
    }
  },
});
