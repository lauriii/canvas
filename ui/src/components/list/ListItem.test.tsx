import { MemoryRouter, Route, Routes } from 'react-router';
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
import type { Pattern } from '@/types/Pattern';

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

// Renders both Insert menu items in an open menu, so their labels can be read.
vi.mock('@/components/list/PatternItem', async () => {
  const { DropdownMenu, Theme } = await import('@radix-ui/themes');
  const { default: UnifiedMenu } = await import('@/components/UnifiedMenu');
  return {
    default: ({
      insertMenuItem,
      insertLinkedMenuItem,
    }: {
      insertMenuItem?: React.ReactNode;
      insertLinkedMenuItem?: React.ReactNode;
    }) => (
      <Theme>
        <DropdownMenu.Root open>
          <DropdownMenu.Trigger>
            <button type="button">Menu</button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content menuType="dropdown">
            {insertMenuItem}
            {insertLinkedMenuItem}
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      </Theme>
    ),
  };
});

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

  const linkingTree = (patternId: string): Pattern['layoutModel'] => ({
    layout: [
      {
        uuid: 'linked',
        nodeType: NodeType.Component,
        type: `pattern.${patternId}@1`,
        slots: [],
      },
    ],
    model: {},
  });

  it.each([
    {
      case: 'linking allowed',
      link: true,
      url: '/editor/canvas_page/7',
      tree: { layout: [], model: {} },
      insert: 'Insert',
      insertLinked: 'Insert linked',
    },
    // Patterns are not translatable, so the server refuses linked patterns in
    // translatable content. Inserting a copy stays possible.
    {
      case: 'translatable content',
      link: false,
      url: '/editor/canvas_page/7',
      tree: { layout: [], model: {} },
      insert: 'Insert',
      insertLinked: 'Insert linked (not in translatable content)',
    },
    // A copy keeps the linked patterns inside the pattern.
    {
      case: 'translatable content, a pattern with linked patterns',
      link: false,
      url: '/editor/canvas_page/7',
      tree: linkingTree('banner'),
      insert: 'Insert (contains linked patterns)',
      insertLinked: 'Insert linked (not in translatable content)',
    },
    // A pattern may not link to itself, directly or through another pattern.
    {
      case: 'the pattern editor of the same pattern',
      link: true,
      url: '/pattern/hero',
      tree: { layout: [], model: {} },
      insert: 'Insert',
      insertLinked: 'Insert linked (this pattern)',
    },
    {
      case: 'the pattern editor of a pattern that this one links to',
      link: true,
      url: '/pattern/banner',
      tree: linkingTree('banner'),
      insert: 'Insert (links to this pattern)',
      insertLinked: 'Insert linked (links to this pattern)',
    },
  ])(
    'offers inserting a pattern only where the server allows it: $case',
    async ({ link, url, tree, insert, insertLinked }) => {
      const pattern: Pattern = {
        id: 'hero',
        name: 'Hero',
        layoutModel: tree,
        default_markup: '',
        css: '',
        js_header: '',
        js_footer: '',
      };
      const { store } = renderWithProviders(
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            {['/editor/:entityType/:entityId', '/pattern/:patternId'].map(
              (path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    <ListItem item={pattern} type={LayoutItemType.PATTERN} />
                  }
                />
              ),
            )}
          </Routes>
        </MemoryRouter>,
      );
      act(() => {
        store.dispatch(
          setInitialLayoutModel({
            layout: [
              {
                id: 'content',
                name: 'Content',
                nodeType: NodeType.Region,
                components: [],
              },
            ],
            model: {},
            updatePreview: false,
            capabilities: {
              regions: { content: { structure: true } },
              nodes: {},
              style: { use: false, custom: false },
              patterns: { link },
            },
          }),
        );
      });

      for (const label of [insert, insertLinked]) {
        const item = await screen.findByRole('menuitem', { name: label });
        if (label.includes('(')) {
          expect(item).toHaveAttribute('aria-disabled', 'true');
        } else {
          expect(item).not.toHaveAttribute('aria-disabled');
        }
      }
      // Dragging copies, so it is blocked where Insert is: the item then
      // gets no drag attributes.
      // The open menu hides the rest of the page from the accessibility tree.
      const listItem = screen.getByRole('listitem', { hidden: true });
      if (insert === 'Insert') {
        expect(listItem).toHaveAttribute('aria-roledescription', 'draggable');
      } else {
        expect(listItem).not.toHaveAttribute('aria-roledescription');
      }
    },
  );
});
