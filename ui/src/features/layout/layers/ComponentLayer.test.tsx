import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import ComponentLayer from '@/features/layout/layers/ComponentLayer';
import { setLayoutModel } from '@/features/layout/layoutModelSlice';

import type { ReactNode } from 'react';
import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { ComponentsList } from '@/types/Component';

const mocks = vi.hoisted(() => ({
  components: vi.fn(),
}));

// Existing instances are looked up in the merged list, in which the components
// that may only be seen are flagged as disabled.
vi.mock('@/hooks/useComponentsForInstances', () => ({
  default: mocks.components,
}));

const LOCK_DESCRIPTION = 'You can edit this component, but not add more.';

const component = (id: string, name: string, disabled?: boolean) => ({
  id,
  name,
  library: 'dynamic_components' as const,
  source: 'Blocks',
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
  version: 'abc',
  broken: false,
  ...(disabled ? { disabled } : {}),
});

const components: ComponentsList = {
  'block.card': component('block.card', 'Card'),
  'block.old': component('block.old', 'Old card', true),
  'marker.page_content': component(
    'marker.page_content',
    'Page content',
    // Markers are never shown as locked, even when flagged.
    true,
  ),
};

const node = (
  type: string,
  uuid: string,
  children: ComponentNode[] = [],
): ComponentNode =>
  ({
    nodeType: 'component',
    uuid,
    type: `${type}@abc`,
    slots: children.length
      ? [
          {
            nodeType: 'slot',
            id: `${uuid}/body`,
            name: 'body',
            components: children,
          },
        ]
      : [],
  }) as ComponentNode;

const renderWithStore = (ui: ReactNode, nodes: ComponentNode[]) => {
  const store = makeStore();
  store.dispatch(
    setLayoutModel({
      layout: [
        {
          nodeType: 'region',
          id: 'content',
          name: 'Content',
          components: nodes,
        },
      ],
      model: {},
    } as never),
  );
  return render(
    <Provider store={store}>
      <MemoryRouter>
        <Theme>{ui}</Theme>
      </MemoryRouter>
    </Provider>,
  );
};

const renderLayer = (layerNode: ComponentNode) =>
  renderWithStore(
    <ComponentLayer component={layerNode} indent={0} index={0} />,
    [layerNode],
  );

describe('ComponentLayer', () => {
  beforeEach(() => {
    mocks.components.mockReturnValue({ data: components });
  });

  it('shows the name of a disabled component, with a lock', () => {
    renderLayer(node('block.old', 'old-uuid'));

    expect(screen.getByText('Old card')).toBeInTheDocument();
    expect(
      screen.getByTestId('canvas-layer-disabled-old-uuid'),
    ).toHaveAttribute('aria-label', LOCK_DESCRIPTION);
  });

  it('shows no lock on components that may be added', () => {
    renderLayer(node('block.card', 'card-uuid'));

    expect(screen.getByText('Card')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: LOCK_DESCRIPTION })).toBeNull();
  });

  it('never shows a lock on markers', () => {
    renderLayer(node('marker.page_content', 'marker-uuid'));

    expect(screen.getByText('Page content')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: LOCK_DESCRIPTION })).toBeNull();
  });

  it('labels components the editor does not know as unavailable', () => {
    renderLayer(node('block.removed', 'removed-uuid'));

    expect(screen.getByText('Unavailable component')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: LOCK_DESCRIPTION })).toBeNull();
  });
});
