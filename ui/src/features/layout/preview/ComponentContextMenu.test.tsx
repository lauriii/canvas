import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu, Theme } from '@radix-ui/themes';
import { render, screen, within } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { setLayoutModel } from '@/features/layout/layoutModelSlice';
import { ComponentContextMenuContent } from '@/features/layout/preview/ComponentContextMenu';

import type { ReactNode } from 'react';
import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { ComponentsList } from '@/types/Component';

const mocks = vi.hoisted(() => ({
  components: vi.fn(),
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: mocks.components,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => true,
  hasAnyPermission: () => true,
  hasPermissions: () => true,
}));

const component = (id: string, name: string, disabled?: boolean) => ({
  id,
  name,
  library: 'dynamic_components' as const,
  source: 'Blocks',
  version: 'abc',
  broken: false,
  ...(disabled ? { disabled } : {}),
});

const components: ComponentsList = {
  'block.card': component('block.card', 'Card'),
  'block.old': component('block.old', 'Old card', true),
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

const renderMenu = (menuNode: ComponentNode) => {
  renderWithStore(
    <DropdownMenu.Root open>
      <DropdownMenu.Trigger>
        <button>Open</button>
      </DropdownMenu.Trigger>
      <ComponentContextMenuContent component={menuNode} menuType="dropdown" />
    </DropdownMenu.Root>,
    [menuNode],
  );
  return screen.getByRole('menu');
};

describe('ComponentContextMenuContent', () => {
  beforeEach(() => {
    mocks.components.mockReturnValue({ data: components });
  });

  it('offers to add copies of components that may be added', () => {
    const menu = renderMenu(node('block.card', 'card-uuid'));

    for (const name of ['Duplicate', 'Copy', 'Paste', 'Create pattern']) {
      expect(
        within(menu).getByRole('menuitem', { name: new RegExp(name) }),
      ).toBeInTheDocument();
    }
  });

  it('offers no copies of a subtree that contains a disabled component, but keeps editing', () => {
    const menu = renderMenu(
      node('block.card', 'card-uuid', [node('block.old', 'old-uuid')]),
    );

    for (const name of ['Duplicate', 'Copy', 'Create pattern']) {
      expect(
        within(menu).queryByRole('menuitem', { name: new RegExp(name) }),
      ).toBeNull();
    }
    for (const name of ['Paste', 'Move', 'Delete']) {
      expect(
        within(menu).getByRole('menuitem', { name: new RegExp(name) }),
      ).toBeInTheDocument();
    }
  });
});
