import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu, Theme } from '@radix-ui/themes';
import { act, fireEvent, screen } from '@testing-library/react';

import { UnifiedMenu } from '@/components/UnifiedMenu';
import {
  LayerFacts,
  LayerMenuItems,
  registerLayerFactProvider,
  setExtensionComponentActions,
  setExtensionLayerFacts,
} from '@/features/layout/layers/layerFacts';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import { renderWithProviders } from '@/utils/test-utils';

import type { LayerFact } from '@/features/layout/layers/layerFacts';
import type { ComponentNode } from '@/features/layout/layoutModelSlice';

const node: ComponentNode = {
  uuid: 'hero-uuid',
  nodeType: NodeType.Component,
  type: 'sdc.example.hero@abc',
  slots: [],
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  setExtensionLayerFacts('test-extension', {});
  setExtensionLayerFacts('other-extension', {});
  setExtensionComponentActions([]);
});

// A provider whose hooks throw, registered before a working one.
const registerProviders = (onSelect = () => {}) => {
  // React and jsdom report the errors the boundaries catch.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const quiet = (event: ErrorEvent) => event.preventDefault();
  window.addEventListener('error', quiet);
  cleanups.push(() => window.removeEventListener('error', quiet));
  cleanups.push(
    registerLayerFactProvider({
      id: 'test-throws',
      useFacts: () => {
        throw new Error('Broken provider');
      },
      useMenuItems: () => {
        throw new Error('Broken provider');
      },
    }),
    registerLayerFactProvider({
      id: 'test-works',
      useFacts: () => {
        const [label] = useState('Works');
        return [{ tone: 'info', label, testId: 'test-works-fact' }];
      },
      useMenuItems: () => [{ id: 'works', label: 'Do it', onSelect }],
    }),
  );
};

describe('layer facts', () => {
  it('keeps the other facts when a provider throws, and shows extension facts', () => {
    registerProviders();
    setExtensionLayerFacts('test-extension', {
      [node.uuid]: [
        { tone: 'warning', label: 'Not translated', testId: 'test-ext-fact' },
      ],
    });
    setExtensionLayerFacts('other-extension', {
      [node.uuid]: [
        { tone: 'info', label: 'Checked' },
        { tone: 'info', label: 'Checked' },
        { tone: 'warning', label: 'Not translated' },
      ],
      'other-uuid': [{ tone: 'info', label: 'Elsewhere' }],
    });
    renderWithProviders(
      <Theme>
        <LayerFacts node={node} />
      </Theme>,
    );

    expect(screen.getByTestId('test-works-fact')).toBeInTheDocument();
    // A fact contributed twice shows once.
    expect(screen.getAllByLabelText('Not translated')).toHaveLength(1);
    expect(screen.getAllByLabelText('Checked')).toHaveLength(1);
    expect(screen.queryByLabelText('Elsewhere')).not.toBeInTheDocument();
    // An extension's contribution replaces only its own facts.
    act(() => {
      setExtensionLayerFacts('test-extension', {});
    });
    expect(screen.queryByTestId('test-ext-fact')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Checked')).toBeInTheDocument();

    // A replacement with the same ID but more hooks takes over cleanly.
    act(() => {
      cleanups.push(
        registerLayerFactProvider({
          id: 'test-works',
          useFacts: () => {
            const [tone] = useState<LayerFact['tone']>('info');
            const [label] = useState('Replaced');
            return [{ tone, label }];
          },
        }),
      );
    });
    expect(screen.queryByTestId('test-works-fact')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Replaced')).toBeInTheDocument();
  });

  it('keeps the other menu items when a provider throws', () => {
    const onSelect = vi.fn();
    registerProviders(onSelect);
    renderWithProviders(
      <Theme>
        <DropdownMenu.Root open>
          <DropdownMenu.Trigger>
            <button>Menu</button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content menuType="dropdown">
            <LayerMenuItems node={node} />
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      </Theme>,
    );

    fireEvent.click(screen.getByRole('menuitem', { name: 'Do it' }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('offers extension actions on the components they apply to', () => {
    const onSelect = vi.fn();
    setExtensionComponentActions([
      { id: 'all', label: 'Check everything', onSelect },
      {
        id: 'heroes',
        label: 'Check hero',
        appliesTo: ['sdc.example.hero'],
        onSelect,
      },
      {
        id: 'cards',
        label: 'Check card',
        appliesTo: ['sdc.example.card'],
        onSelect,
      },
    ]);
    renderWithProviders(
      <Theme>
        <DropdownMenu.Root open>
          <DropdownMenu.Trigger>
            <button>Menu</button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content menuType="dropdown">
            <LayerMenuItems node={node} />
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      </Theme>,
    );

    expect(
      screen.getByRole('menuitem', { name: 'Check everything' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'Check card' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Check hero' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(node.uuid);

    act(() => {
      setExtensionComponentActions([]);
    });
    expect(
      screen.queryByRole('menuitem', { name: 'Check everything' }),
    ).not.toBeInTheDocument();
  });

  it('marks a linked pattern with a link', () => {
    const { rerender } = renderWithProviders(
      <Theme>
        <LayerFacts node={{ ...node, type: 'pattern.hero@abc' }} />
      </Theme>,
    );
    expect(
      screen.getByTestId('canvas-layer-linked-pattern'),
    ).toBeInTheDocument();

    rerender(
      <Theme>
        <LayerFacts node={node} />
      </Theme>,
    );
    expect(
      screen.queryByTestId('canvas-layer-linked-pattern'),
    ).not.toBeInTheDocument();
  });

  it('marks a component in a region whose structure the server locks', () => {
    const { store } = renderWithProviders(
      <Theme>
        <LayerFacts node={node} />
      </Theme>,
    );
    expect(
      screen.queryByTestId('canvas-layer-structure-locked'),
    ).not.toBeInTheDocument();

    const loadLayout = (structure: boolean) =>
      act(() => {
        store.dispatch(
          setInitialLayoutModel({
            layout: [
              {
                id: 'content',
                name: 'Content',
                nodeType: NodeType.Region,
                components: [node],
              },
            ],
            model: {},
            updatePreview: false,
            capabilities: {
              regions: { content: { structure } },
              nodes: {},
              style: { use: false, custom: false },
            },
          }),
        );
      });
    loadLayout(true);
    expect(
      screen.queryByTestId('canvas-layer-structure-locked'),
    ).not.toBeInTheDocument();

    loadLayout(false);
    expect(
      screen.getByLabelText(
        'Placed in a layout shared by all languages. Move or remove it in the default language.',
      ),
    ).toBeInTheDocument();
  });
});
