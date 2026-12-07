import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import PatternList from '@/components/list/PatternList';
import { NodeType } from '@/features/layout/layoutModelSlice';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { PatternsList } from '@/types/Pattern';

const queryMocks = vi.hoisted(() => ({
  components: vi.fn(),
  patterns: vi.fn(),
  folders: vi.fn(),
  frontends: vi.fn(),
  headlessSettings: vi.fn(),
  showBoundary: vi.fn(),
}));

vi.mock('@/services/patterns', () => ({
  useGetPatternsQuery: queryMocks.patterns,
}));

vi.mock('@/services/componentAndLayout', () => ({
  useGetComponentsQuery: queryMocks.components,
  useGetFoldersQuery: queryMocks.folders,
}));

vi.mock('@/services/headlessFrontends', () => ({
  useGetFrontendsQuery: queryMocks.frontends,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: queryMocks.headlessSettings,
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: queryMocks.showBoundary }),
}));

vi.mock('@/components/list/ListItem', () => ({
  default: () => null,
}));

vi.mock('@/components/list/LibraryItemList', () => ({
  default: ({
    items,
    isLoading,
  }: {
    items?: Record<string, { id: string; name: string }>;
    isLoading: boolean;
  }) =>
    isLoading ? (
      <div>Loading patterns</div>
    ) : (
      <div>
        {Object.values(items ?? {}).map((item) => (
          <span key={item.id}>{item.name}</span>
        ))}
      </div>
    ),
}));

const node = (type: string, children: ComponentNode[] = []): ComponentNode => ({
  nodeType: NodeType.Component,
  uuid: `${type}-uuid`,
  type: `${type}@abc123`,
  slots: [
    {
      nodeType: NodeType.Slot,
      id: `${type}-uuid/items`,
      name: 'items',
      components: children,
    },
  ],
});

const pattern = (id: string, name: string, layout: ComponentNode[]) => ({
  id,
  name,
  layoutModel: { layout, model: {} },
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
});

const patterns: PatternsList = {
  frontend: pattern('frontend', 'Frontend cards', [
    node('js.collection', [node('js.card'), node('js.card')]),
  ]),
  nestedBlock: pattern('nested_block', 'Cards with a block', [
    node('js.collection', [node('block.example')]),
  ]),
  otherFrontend: pattern('other_frontend', 'Other frontend cards', [
    node('js.other_card'),
  ]),
};

const component = (id: string, disabled?: boolean) => ({
  id,
  name: id,
  library: 'primary_components',
  source: 'Code component',
  version: 'abc123',
  broken: false,
  transforms: [],
  ...(disabled ? { disabled } : {}),
});

describe('PatternList', () => {
  beforeEach(() => {
    queryMocks.components.mockReturnValue({
      data: Object.fromEntries(
        ['js.collection', 'js.card', 'js.other_card', 'block.example'].map(
          (id) => [id, component(id)],
        ),
      ),
      error: undefined,
      isLoading: false,
    });
    queryMocks.patterns.mockReturnValue({
      data: patterns,
      error: undefined,
      isLoading: false,
    });
    queryMocks.folders.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: false,
    });
    queryMocks.headlessSettings.mockReturnValue({
      frontendUrl: 'https://frontend.example',
      frontends: ['https://frontend.example'],
      frontendOrigin: 'https://frontend.example',
      draftUrl: 'https://frontend.example/api/draft',
      assertionUrl: '/canvas-headless/assertion',
    });
    queryMocks.frontends.mockReturnValue({
      data: {
        frontends: [
          {
            url: 'https://frontend.example',
            components: ['js.collection', 'js.card'],
          },
          { url: 'https://other.example', components: ['js.other_card'] },
        ],
      },
      error: undefined,
      isLoading: false,
    });
  });

  it('shows all patterns by default', () => {
    render(<PatternList searchTerm="" />);

    expect(screen.getByText('Frontend cards')).toBeInTheDocument();
    expect(screen.getByText('Cards with a block')).toBeInTheDocument();
    expect(screen.getByText('Other frontend cards')).toBeInTheDocument();
  });

  it('shows only patterns built from the active frontend components', () => {
    render(<PatternList searchTerm="" frontendComponentsOnly={true} />);

    expect(screen.getByText('Frontend cards')).toBeInTheDocument();
    expect(screen.queryByText('Cards with a block')).not.toBeInTheDocument();
    expect(screen.queryByText('Other frontend cards')).not.toBeInTheDocument();
  });

  it('does not offer patterns that contain a disabled or unknown component', () => {
    queryMocks.components.mockReturnValue({
      data: {
        'js.collection': component('js.collection'),
        'js.card': component('js.card'),
        'block.example': component('block.example', true),
      },
      error: undefined,
      isLoading: false,
    });

    render(<PatternList searchTerm="" />);

    expect(screen.getByText('Frontend cards')).toBeInTheDocument();
    // Contains a disabled component, nested in a slot.
    expect(screen.queryByText('Cards with a block')).not.toBeInTheDocument();
    // Contains a component the editor does not know.
    expect(screen.queryByText('Other frontend cards')).not.toBeInTheDocument();
  });

  it('shows the patterns as loading until the components are loaded', () => {
    queryMocks.components.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: true,
    });

    render(<PatternList searchTerm="" />);

    expect(screen.getByText('Loading patterns')).toBeInTheDocument();
  });

  it('hides listed patterns while the listing is fetched again', () => {
    // After publishing, the listing still holds the previous version until
    // the refetch completes. Listing it would let Insert copy that version
    // while the frontend thumbnail already shows the published one.
    queryMocks.patterns.mockReturnValue({
      data: patterns,
      error: undefined,
      isLoading: false,
      isFetching: true,
    });

    render(<PatternList searchTerm="" />);

    expect(screen.getByText('Loading patterns')).toBeInTheDocument();
    expect(screen.queryByText('Frontend cards')).not.toBeInTheDocument();
  });

  it('reports a failed refetch instead of listing the previous version', () => {
    const error = { status: 500 };
    queryMocks.patterns.mockReturnValue({
      data: patterns,
      error,
      isLoading: false,
      isFetching: false,
    });

    render(<PatternList searchTerm="" />);

    expect(queryMocks.showBoundary).toHaveBeenCalledWith(error);
  });
});
