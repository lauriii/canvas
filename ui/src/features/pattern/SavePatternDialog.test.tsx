import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  selectLayout,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import SavePatternDialog from '@/features/pattern/SavePatternDialog';
import { selectDialogOpen, setDialogOpen } from '@/features/ui/dialogSlice';
import { setSelection } from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';

import type { LayoutModelSliceState } from '@/features/layout/layoutModelSlice';
import type { ComponentsList } from '@/types/Component';

const { savePattern, navigateToNoCodeComponentEditor } = vi.hoisted(() => ({
  savePattern: vi.fn(),
  navigateToNoCodeComponentEditor: vi.fn(),
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSavePatternMutation: () => [
    savePattern,
    { isError: false, error: undefined, reset: vi.fn() },
  ],
}));

vi.mock('@/services/preview', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  waitForComponentUpdates: () => Promise.resolve(),
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({ navigateToNoCodeComponentEditor }),
}));

describe('SavePatternDialog', () => {
  it('keeps a selection that holds an exposed slot in the template', async () => {
    savePattern.mockReturnValue({
      unwrap: () => Promise.resolve({ id: 'two_column_component' }),
    });
    const store = makeStore({});
    store.dispatch(
      setInitialLayoutModel({
        layout: [
          {
            nodeType: 'region',
            id: 'content',
            name: 'Content',
            components: [
              {
                nodeType: 'component',
                uuid: 'two-col',
                type: 'sdc.test.two_column@1',
                slots: [
                  {
                    nodeType: 'slot',
                    id: 'two-col/column_one',
                    name: 'column_one',
                    components: [],
                  },
                ],
              },
            ],
          },
        ],
        model: { 'two-col': { resolved: {} } },
        exposedSlots: {
          canvas_slot_my_hero: {
            label: 'My hero',
            slotName: 'column_one',
            componentUuid: 'two-col',
          },
        },
        updatePreview: false,
      } as unknown as LayoutModelSliceState),
    );
    await store.dispatch(
      componentAndLayoutApi.util.upsertQueryData('getComponents', undefined, {
        'sdc.test.two_column': {
          id: 'sdc.test.two_column',
          name: 'Two Column',
        },
      } as unknown as ComponentsList),
    );
    store.dispatch(setSelection({ items: ['two-col'] }));
    store.dispatch(setDialogOpen('saveAsComponent'));

    render(
      <Provider store={store}>
        <MemoryRouter>
          <Theme>
            <SavePatternDialog mode="component" />
          </Theme>
        </MemoryRouter>
      </Provider>,
    );

    const dialog = await screen.findByRole('dialog', {
      name: 'Create component',
    });
    expect(dialog).toHaveTextContent(
      '"Two Column" stays here, because it holds the slot "My hero". The slot does not move into the component.',
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Component name')).toHaveValue(
        'Two Column component',
      ),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Create component' }),
    );

    // The component is saved without the slot, and the selection stays as it
    // is, open in the template editor.
    await waitFor(() =>
      expect(selectDialogOpen(store.getState()).saveAsComponent).toBe(false),
    );
    expect(savePattern).toHaveBeenCalledTimes(1);
    const saved = savePattern.mock.calls[0][0];
    expect(saved).toMatchObject({
      name: 'Two Column component',
      synced: true,
      layout: [{ uuid: 'two-col' }],
    });
    expect(saved).not.toHaveProperty('slots');
    expect(selectLayout(store.getState())[0].components[0]).toMatchObject({
      uuid: 'two-col',
      type: 'sdc.test.two_column@1',
    });
    expect(navigateToNoCodeComponentEditor).not.toHaveBeenCalled();
  });
});
