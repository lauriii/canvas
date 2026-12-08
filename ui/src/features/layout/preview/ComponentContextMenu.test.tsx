import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';

import { NodeType } from '@/features/layout/layoutModelSlice';
import ComponentContextMenu from '@/features/layout/preview/ComponentContextMenu';
import { setEditorFrameViewPort } from '@/features/ui/uiSlice';
import { renderWithProviders } from '@/utils/test-utils';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetComponentsQuery: () => ({ data: {} }),
}));

const component: ComponentNode = {
  nodeType: NodeType.Component,
  uuid: 'component-uuid',
  type: 'sdc.canvas_test.heading@abc',
  slots: [],
};

const renderMenus = () =>
  renderWithProviders(
    <MemoryRouter>
      <Theme>
        <ComponentContextMenu component={component}>
          <div>First component</div>
        </ComponentContextMenu>
        <ComponentContextMenu component={{ ...component, uuid: 'other' }}>
          <div>Second component</div>
        </ComponentContextMenu>
      </Theme>
    </MemoryRouter>,
  );

describe('ComponentContextMenu', () => {
  const escapeKeyDowns = vi.fn();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      escapeKeyDowns();
    }
  };

  beforeEach(() => {
    document.addEventListener('keydown', onKeyDown);
  });

  afterEach(() => {
    document.removeEventListener('keydown', onKeyDown);
  });

  it('dispatches no Escape key press while its menu is closed', () => {
    const { store } = renderMenus();
    act(() => {
      store.dispatch(setEditorFrameViewPort({ scale: 2 }));
    });
    expect(escapeKeyDowns).not.toHaveBeenCalled();
  });

  it('stays open when opened and closes on zoom', async () => {
    const { store } = renderMenus();
    fireEvent.contextMenu(screen.getByText('First component'));
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(escapeKeyDowns).not.toHaveBeenCalled();

    act(() => {
      store.dispatch(setEditorFrameViewPort({ scale: 2 }));
    });
    expect(escapeKeyDowns).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
  });
});
