import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, screen } from '@testing-library/react';

import RegionLayer from '@/features/layout/layers/RegionLayer';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import { renderWithProviders } from '@/utils/test-utils';

import type { RegionNode } from '@/features/layout/layoutModelSlice';

const region: RegionNode = {
  id: 'field_main',
  name: 'Main',
  nodeType: NodeType.Region,
  components: [],
};

// Per-content editing of an entity whose exposed slot shows the template
// default, with the slot's structure allowed or locked by the server.
const renderInheritedSlot = (structure: boolean) => {
  const result = renderWithProviders(
    <MemoryRouter initialEntries={['/editor/node/7']}>
      <Theme>
        <RegionLayer region={region} />
      </Theme>
    </MemoryRouter>,
  );
  act(() => {
    result.store.dispatch(
      setInitialLayoutModel({
        layout: [region],
        model: {},
        updatePreview: false,
        exposedSlots: {
          field_main: {
            label: 'Main',
            slotName: 'content',
            componentUuid: 'host',
          },
        },
        slotOverrides: { field_main: { overridden: false, empty: false } },
        slotDefaults: { field_main: { layout: [], model: {} } },
        capabilities: {
          regions: { field_main: { structure } },
          nodes: {},
          style: { use: false, custom: false },
        },
      }),
    );
  });
  return result;
};

describe('RegionLayer', () => {
  it('offers Override for an inherited slot', async () => {
    renderInheritedSlot(true);

    expect(
      screen.getByTestId('slot-layer-inherited-marker-field_main'),
    ).toHaveAttribute(
      'title',
      'Shows the template default. Override it to change it here.',
    );
    fireEvent.contextMenu(screen.getByText('Main'));
    expect(
      await screen.findByRole('menuitem', { name: 'Override' }),
    ).toBeInTheDocument();
  });

  it('neither offers nor asks for Override when the slot structure is locked', () => {
    renderInheritedSlot(false);

    expect(
      screen.getByTestId('slot-layer-inherited-marker-field_main'),
    ).toHaveAttribute(
      'title',
      'Shows the template default. Its layout is shared by all languages.',
    );
    fireEvent.contextMenu(screen.getByText('Main'));
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
});
