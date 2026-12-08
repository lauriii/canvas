import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DropdownMenu, Theme } from '@radix-ui/themes';
import { screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import ListItem from '@/components/list/ListItem';
import UnifiedMenu from '@/components/UnifiedMenu';
import {
  NodeType,
  selectLayout,
  setLayoutModel,
} from '@/features/layout/layoutModelSlice';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { renderWithProviders } from '@/utils/test-utils';

import type { ReactNode } from 'react';
import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { JSComponent } from '@/types/Component';

vi.mock('@/components/ComponentPreview', () => ({
  default: () => null,
}));

vi.mock('@/components/HeadlessComponentPreview', () => ({
  default: ({ component }: { component: JSComponent }) => (
    <div>{component.name} app preview</div>
  ),
}));

vi.mock('@/components/list/CodeComponentItem', () => ({
  default: ({
    component,
    insertMenuItem,
  }: {
    component: JSComponent;
    insertMenuItem: ReactNode;
  }) => (
    <Theme>
      <div>{component.name}</div>
      <DropdownMenu.Root open modal={false}>
        <DropdownMenu.Trigger>
          <button>Menu</button>
        </DropdownMenu.Trigger>
        <UnifiedMenu.Content menuType="dropdown">
          {insertMenuItem}
        </UnifiedMenu.Content>
      </DropdownMenu.Root>
    </Theme>
  ),
}));

vi.mock('@/components/list/ComponentItem', () => ({
  default: () => null,
}));

vi.mock('@/components/list/PatternItem', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => ({
    frontendUrl: 'https://frontend.example',
    frontends: ['https://frontend.example'],
    frontendOrigin: 'https://frontend.example',
    draftUrl: 'https://frontend.example/api/draft',
    assertionUrl: '/canvas-headless/assertion',
  }),
}));

vi.mock('@/hooks/useComponentSelection', () => ({
  default: () => ({ setSelectedComponent: vi.fn() }),
}));

const component: JSComponent = {
  id: 'js.example',
  name: 'Example',
  library: 'primary_components',
  source: 'Code component',
  type: 'external',
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
  version: '1',
  broken: false,
  transforms: [],
};

describe('ListItem', () => {
  it('shows an app preview for an external component without default markup', async () => {
    const { user } = renderWithProviders(
      <MemoryRouter initialEntries={['/editor/canvas_page/7']}>
        <ListItem item={component} type={LayoutItemType.COMPONENT} />
      </MemoryRouter>,
    );

    await user.hover(screen.getByText('Example'));

    expect(await screen.findByText('Example app preview')).toBeInTheDocument();
  });

  it('inserts at the end of the page when nothing is selected', async () => {
    const store = makeStore();
    const section = (uuid: string): ComponentNode => ({
      nodeType: NodeType.Component,
      uuid,
      type: 'js.section@abc',
      slots: [],
    });
    store.dispatch(
      setLayoutModel({
        layout: [
          {
            nodeType: NodeType.Region,
            id: 'content',
            name: 'Content',
            components: [section('first'), section('second')],
          },
        ],
        model: {},
        updatePreview: false,
      }),
    );
    const { user } = renderWithProviders(
      <MemoryRouter initialEntries={['/editor/canvas_page/7']}>
        <ListItem item={component} type={LayoutItemType.COMPONENT} />
      </MemoryRouter>,
      { store },
    );

    await user.click(screen.getByRole('menuitem', { name: 'Insert' }));

    const components = selectLayout(store.getState())[0].components;
    expect(components).toHaveLength(3);
    expect(components.slice(0, 2).map(({ uuid }) => uuid)).toEqual([
      'first',
      'second',
    ]);
    expect(components[2].type).toBe('js.example@1');
  });
});
