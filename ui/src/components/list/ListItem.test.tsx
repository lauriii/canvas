import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';

import ListItem from '@/components/list/ListItem';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import { renderWithProviders } from '@/utils/test-utils';

import type React from 'react';
import type { CanvasComponent, JSComponent } from '@/types/Component';

vi.mock('@/components/ComponentPreview', () => ({
  default: () => null,
}));

vi.mock('@/components/HeadlessComponentPreview', () => ({
  default: ({ component }: { component: JSComponent }) => (
    <div>{component.name} app preview</div>
  ),
}));

vi.mock('@/components/list/CodeComponentItem', () => ({
  default: ({ component }: { component: JSComponent }) => (
    <div>{component.name}</div>
  ),
}));

// Renders the Insert menu item in an open menu, so its label can be read.
vi.mock('@/components/list/ComponentItem', async () => {
  const { DropdownMenu, Theme } = await import('@radix-ui/themes');
  const { default: UnifiedMenu } = await import('@/components/UnifiedMenu');
  return {
    default: ({ insertMenuItem }: { insertMenuItem?: React.ReactNode }) => (
      <Theme>
        <DropdownMenu.Root open>
          <DropdownMenu.Trigger>
            <button type="button">Menu</button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content menuType="dropdown">
            {insertMenuItem}
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      </Theme>
    ),
  };
});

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

  it.each([
    [true, 'Insert (override the slot first)'],
    // A locked inherited slot cannot be overridden, so do not ask for it.
    [false, 'Insert (the layout is shared by all languages)'],
  ])(
    'labels Insert into an inherited slot whose structure is allowed: %s',
    async (structure, label) => {
      const { store } = renderWithProviders(
        <MemoryRouter initialEntries={['/editor/node/7']}>
          <ListItem
            item={{ ...component, source: 'SDC' } as unknown as CanvasComponent}
            type={LayoutItemType.COMPONENT}
          />
        </MemoryRouter>,
      );
      act(() => {
        store.dispatch(
          setInitialLayoutModel({
            layout: [
              {
                id: 'field_main',
                name: 'Main',
                nodeType: NodeType.Region,
                components: [],
              },
            ],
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

      const insert = await screen.findByRole('menuitem', { name: label });
      expect(insert).toHaveAttribute('aria-disabled', 'true');
    },
  );
});
