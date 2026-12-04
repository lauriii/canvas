import { describe, expect, it, vi } from 'vitest';

import { FORM_TYPES } from '@/features/form/constants';
import { clearFieldValues } from '@/features/form/formStateSlice';
import { setInitialized } from '@/features/layout/layoutModelSlice';
import { clearSelection } from '@/features/ui/uiSlice';

import { reloadEditedPage } from './reloadEditedPage';

import type { AppDispatch } from '@/app/store';

const invalidated = (action: { type?: string; payload?: unknown }) =>
  action.type?.endsWith('invalidateTags') ? action.payload : undefined;

describe('reloadEditedPage', () => {
  it('fetches the layout before the editor re-seeds from it', async () => {
    const actions: Array<{ type?: string; payload?: unknown }> = [];
    let finishFetch: () => void = () => {};
    const dispatch = vi.fn((action) => {
      if (typeof action === 'function') {
        actions.push({ type: 'fetchLayout' });
        return new Promise<void>((resolve) => {
          finishFetch = resolve;
        });
      }
      actions.push(action);
      return action;
    }) as unknown as AppDispatch;

    const reloading = reloadEditedPage(dispatch, '1');
    // Until the layout is fetched, the editor is left as it is.
    expect(actions).toEqual([{ type: 'fetchLayout' }]);
    finishFetch();
    await reloading;

    const types = actions.map(({ type }) => type);
    expect(types.slice(0, 5)).toEqual([
      'fetchLayout',
      setInitialized.type,
      clearFieldValues.type,
      clearFieldValues.type,
      clearSelection.type,
    ]);
    expect(actions[1]).toEqual(setInitialized(false));
    expect(actions[2]).toEqual(
      clearFieldValues(FORM_TYPES.COMPONENT_INSTANCE_FORM),
    );
    expect(actions[3]).toEqual(clearFieldValues(FORM_TYPES.ENTITY_FORM));
    expect(actions.map(invalidated).filter(Boolean)).toEqual([
      [{ type: 'Layout' }],
      [{ type: 'PageDataForm', id: 'FORM' }],
      ['ComponentInstanceForm'],
      [{ type: 'PendingChanges', id: 'LIST' }],
      [{ type: 'PageRevisions', id: '1' }],
    ]);
  });
});
