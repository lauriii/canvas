import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';

import PatternList, { useListedPatterns } from '@/components/list/PatternList';
import { NodeType } from '@/features/layout/layoutModelSlice';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { PatternsList } from '@/types/Pattern';

const queryMocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  patterns: vi.fn(),
  folders: vi.fn(),
  frontends: vi.fn(),
  headlessSettings: vi.fn(),
  showBoundary: vi.fn(),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => queryMocks.permissions.has(permission),
}));

vi.mock('@/services/patterns', () => ({
  useGetPatternsQuery: queryMocks.patterns,
}));

vi.mock('@/services/componentAndLayout', () => ({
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

describe('PatternList', () => {
  beforeEach(() => {
    queryMocks.permissions.clear();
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
  it('leaves out patterns hidden in Edit mode from Edit only', () => {
    queryMocks.patterns.mockReturnValue({
      data: {
        ...patterns,
        nestedBlock: { ...patterns.nestedBlock, hiddenInEditMode: true },
      },
      error: undefined,
      isLoading: false,
    });

    const { unmount } = render(<PatternList searchTerm="" insertOnly />);
    expect(screen.getByText('Frontend cards')).toBeInTheDocument();
    expect(screen.queryByText('Cards with a block')).not.toBeInTheDocument();
    unmount();

    // Build's Library lists it, to show it again.
    render(<PatternList searchTerm="" />);
    expect(screen.getByText('Cards with a block')).toBeInTheDocument();
  });

  it('leaves out patterns in a folder hidden in Edit mode', () => {
    queryMocks.folders.mockReturnValue({
      data: {
        folders: {
          blocks: {
            name: 'Blocks',
            type: 'pattern',
            items: ['nested_block'],
            hiddenInEditMode: true,
          },
        },
        componentIndexedFolders: { nested_block: 'blocks' },
      },
      error: undefined,
      isLoading: false,
    });

    render(<PatternList searchTerm="" insertOnly />);
    expect(screen.getByText('Frontend cards')).toBeInTheDocument();
    expect(screen.queryByText('Cards with a block')).not.toBeInTheDocument();
  });

  it('keeps hidden patterns in Edit for users who choose the kit there and may manage patterns', () => {
    queryMocks.patterns.mockReturnValue({
      data: {
        ...patterns,
        nestedBlock: { ...patterns.nestedBlock, hiddenInEditMode: true },
      },
      error: undefined,
      isLoading: false,
    });
    // May administer components, but can't reach Build.
    queryMocks.permissions.add('components');
    const { unmount } = render(<PatternList searchTerm="" insertOnly />);
    expect(screen.queryByText('Cards with a block')).not.toBeInTheDocument();
    unmount();

    queryMocks.permissions.add('patterns');
    render(<PatternList searchTerm="" insertOnly />);
    expect(screen.getByText('Cards with a block')).toBeInTheDocument();
  });

  it('counts only the patterns Edit offers, also where it lists hidden ones', () => {
    queryMocks.patterns.mockReturnValue({
      data: Object.fromEntries(
        Object.entries(patterns).map(([id, item]) => [
          id,
          { ...item, hiddenInEditMode: true },
        ]),
      ),
      error: undefined,
      isLoading: false,
    });
    queryMocks.permissions.add('components');
    queryMocks.permissions.add('patterns');

    const { result } = renderHook(() =>
      useListedPatterns({ insertOnly: true }),
    );
    // Listed to show them again, but Edit offers none of them.
    expect(Object.keys(result.current.patterns ?? {})).toHaveLength(3);
    expect(result.current.offeredCount).toBe(0);
  });
});
