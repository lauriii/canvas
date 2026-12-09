import { isEqual } from 'lodash';
import { toast } from 'sonner';

import {
  restoreServerStyles,
  selectLayout,
} from '@/features/layout/layoutModelSlice';
import { findComponentByUuid } from '@/features/layout/layoutUtils';
import { NOTICE_STYLE } from '@/features/styles/useStyleClipboard';

import type { AppThunk } from '@/app/store';
import type { RegionNode } from '@/features/layout/layoutModelSlice';
import type { StyleSelection } from '@/types/Styles';
import type { UUID } from '@/types/UUID';

export type StylesRestoredReason =
  'permission' | 'new_instance' | 'translation' | 'custom_permission';

/**
 * The `stylesRestored` key of a layout POST response.
 *
 * @see openapi.yml StylesRestored
 */
export type StylesRestored = Record<
  UUID,
  { styles: StyleSelection; reason: StylesRestoredReason }
>;

/** One notice per response: the first of these reasons that it reports. */
const NOTICES: Record<StylesRestoredReason, string> = {
  permission:
    'Styles were not saved: you do not have permission to change styles.',
  new_instance:
    'Styles on the added components were not kept: you do not have permission to use component styles.',
  translation:
    'Styles are shared by all translations. Change them in the default language.',
  custom_permission:
    'Custom style values were not saved: you do not have permission to use them.',
};

/**
 * Puts the styles the server kept back into the layout, and says why.
 *
 * Only instances whose styles still equal the ones sent change, so an edit
 * made while the request was in flight is kept. The next POST sends that edit
 * and gets its own report. Once reconciled, the reverted styles are no longer
 * sent, so the notice does not repeat on every auto-save.
 *
 * @param sentLayout - The layout the POST sent.
 * @param stylesRestored - The response's `stylesRestored`, if any.
 */
export const applyStylesRestored =
  (sentLayout: RegionNode[], stylesRestored?: StylesRestored): AppThunk =>
  (dispatch, getState) => {
    if (!stylesRestored) {
      return;
    }
    const layout = selectLayout(getState());
    const restore: Record<UUID, StyleSelection> = {};
    const reasons = new Set<StylesRestoredReason>();
    for (const [uuid, { styles, reason }] of Object.entries(stylesRestored)) {
      const sent = findComponentByUuid(sentLayout, uuid);
      const current = findComponentByUuid(layout, uuid);
      if (sent && current && isEqual(sent.styles ?? {}, current.styles ?? {})) {
        restore[uuid] = styles;
        reasons.add(reason);
      }
    }
    if (reasons.size === 0) {
      return;
    }
    dispatch(restoreServerStyles(restore));
    const reason = (Object.keys(NOTICES) as StylesRestoredReason[]).find((r) =>
      reasons.has(r),
    );
    toast(NOTICES[reason!], { style: NOTICE_STYLE });
  };
