import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import ComponentList from '@/components/list/ComponentList';

import type { ReactNode } from 'react';
import type { ComponentsList } from '@/types/Component';

const queryMocks = vi.hoisted(() => ({
  components: vi.fn(),
  folders: vi.fn(),
  frontends: vi.fn(),
  headlessSettings: vi.fn(),
  permissions: new Set<string>(),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => queryMocks.permissions.has(permission),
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
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('@/components/list/ListItem', () => ({
  // Says whether Edit offers the item, where the kit is chosen.
  default: ({
    item,
    inEditMode,
    hiddenFromEditors,
  }: {
    item: { name: string };
    inEditMode?: { hidden: boolean };
    hiddenFromEditors?: boolean;
  }) => (
    <span
      data-in-edit-mode={
        inEditMode ? (inEditMode.hidden ? 'hidden' : 'shown') : undefined
      }
      data-hidden-from-editors={hiddenFromEditors || undefined}
    >
      {item.name}
    </span>
  ),
}));

vi.mock('@/components/list/LibraryItemList', () => ({
  default: ({
    items,
    renderItem,
    editModeKind,
  }: {
    items?: Record<string, { id: string; name: string }>;
    renderItem: (item: { id: string; name: string }) => ReactNode;
    editModeKind?: string | null;
  }) => (
    <div data-testid="library" data-edit-mode-kind={editModeKind ?? ''}>
      {Object.values(items ?? {}).map((item) => (
        <div key={item.id}>{renderItem(item)}</div>
      ))}
    </div>
  ),
}));

const baseComponent = {
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
  version: '1',
  broken: false,
};

const components: ComponentsList = {
  external: {
    ...baseComponent,
    id: 'js.external',
    name: 'Metadata-only external component',
    library: 'primary_components',
    source: 'Code component',
    type: 'external',
    hasFallbackImplementation: false,
    transforms: [],
  },
  convertedExternal: {
    ...baseComponent,
    id: 'js.converted_external',
    name: 'Converted external component',
    library: 'primary_components',
    source: 'Code component',
    type: 'external',
    hasFallbackImplementation: true,
    transforms: [],
  },
  react: {
    ...baseComponent,
    id: 'js.react',
    name: 'React component',
    library: 'primary_components',
    source: 'Code component',
    type: 'react',
    transforms: [],
  },
  sdc: {
    ...baseComponent,
    id: 'sdc.example',
    name: 'SDC component',
    library: 'elements',
    source: 'SDC',
    propSources: {},
    metadata: {},
    transforms: {},
  },
  block: {
    ...baseComponent,
    id: 'block.example',
    name: 'Block component',
    library: 'dynamic_components',
    source: 'Blocks',
  },
  extension: {
    ...baseComponent,
    id: 'extension.example',
    name: 'Extension component',
    library: 'extension_components',
    source: 'Extension',
    propSources: {},
    metadata: {},
    transforms: {},
  },
};

describe('ComponentList', () => {
  beforeEach(() => {
    queryMocks.components.mockReturnValue({
      data: components,
      error: undefined,
      isLoading: false,
    });
    queryMocks.folders.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: false,
    });
    queryMocks.frontends.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: false,
    });
    queryMocks.headlessSettings.mockReturnValue(undefined);
  });

  it('shows all component sources by default', () => {
    render(<ComponentList searchTerm="" visibility="all" includeHidden />);

    expect(
      screen.getByText('Metadata-only external component'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Converted external component'),
    ).toBeInTheDocument();
    expect(screen.getByText('React component')).toBeInTheDocument();
    expect(screen.getByText('SDC component')).toBeInTheDocument();
    expect(screen.getByText('Block component')).toBeInTheDocument();
    expect(screen.getByText('Extension component')).toBeInTheDocument();
  });

  it('shows only external Code Components in configured headless mode', () => {
    queryMocks.headlessSettings.mockReturnValue({
      frontendUrl: 'https://frontend.example/app',
    });
    queryMocks.frontends.mockReturnValue({
      data: {
        frontendUrlsHash: 'initial',
        frontends: [
          {
            url: 'HTTPS://FRONTEND.EXAMPLE:443/app',
            components: ['js.external'],
          },
        ],
      },
      error: undefined,
      isLoading: false,
    });
    render(
      <ComponentList searchTerm="" visibility="external-only" includeHidden />,
    );

    expect(
      screen.getByText('Metadata-only external component'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Converted external component'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('React component')).not.toBeInTheDocument();
    expect(screen.queryByText('SDC component')).not.toBeInTheDocument();
    expect(screen.queryByText('Block component')).not.toBeInTheDocument();
    expect(screen.queryByText('Extension component')).not.toBeInTheDocument();
  });

  it('shows no external components when the active frontend owns none', () => {
    queryMocks.headlessSettings.mockReturnValue({
      frontendUrl: 'https://frontend.example',
    });
    queryMocks.frontends.mockReturnValue({
      data: {
        frontendUrlsHash: 'initial',
        frontends: [{ url: 'https://frontend.example', components: [] }],
      },
      error: undefined,
      isLoading: false,
    });

    render(
      <ComponentList searchTerm="" visibility="external-only" includeHidden />,
    );

    expect(
      screen.queryByText('Metadata-only external component'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Converted external component'),
    ).not.toBeInTheDocument();
  });

  it('shows only standard components without headless preview access', () => {
    render(
      <ComponentList
        searchTerm=""
        visibility="non-external-only"
        includeHidden
      />,
    );

    expect(
      screen.queryByText('Metadata-only external component'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Converted external component'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('React component')).toBeInTheDocument();
    expect(screen.getByText('SDC component')).toBeInTheDocument();
    expect(screen.getByText('Block component')).toBeInTheDocument();
    expect(screen.getByText('Extension component')).toBeInTheDocument();
  });

  it('shows standard and converted components in fallback mode', () => {
    render(
      <ComponentList
        searchTerm=""
        visibility="non-external-and-fallback-external"
        includeHidden
      />,
    );

    expect(
      screen.queryByText('Metadata-only external component'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Converted external component'),
    ).toBeInTheDocument();
    expect(screen.getByText('React component')).toBeInTheDocument();
    expect(screen.getByText('SDC component')).toBeInTheDocument();
    expect(screen.getByText('Block component')).toBeInTheDocument();
    expect(screen.getByText('Extension component')).toBeInTheDocument();
  });
  describe('Edit-mode kit', () => {
    beforeEach(() => {
      queryMocks.permissions.clear();
      queryMocks.components.mockReturnValue({
        data: {
          ...components,
          sdc: { ...components.sdc, hiddenInEditMode: true },
          block: { ...components.block, hiddenInEditMode: false },
        },
        error: undefined,
        isLoading: false,
      });
    });

    it('leaves out components hidden in Edit mode from Edit', () => {
      render(<ComponentList searchTerm="" visibility="all" />);

      expect(screen.queryByText('SDC component')).not.toBeInTheDocument();
      expect(screen.getByText('Block component')).toBeInTheDocument();
      expect(screen.getByText('React component')).toBeInTheDocument();
    });

    it('keeps them in Edit for users who choose the kit there', () => {
      // May administer components, but can't reach Build.
      queryMocks.permissions.add('components');
      render(<ComponentList searchTerm="" visibility="all" />);
      expect(screen.getByText('SDC component')).toBeInTheDocument();
    });

    it('leaves them out in Edit for builders, who choose the kit in Build', () => {
      queryMocks.permissions.add('components');
      queryMocks.permissions.add('codeComponents');
      render(<ComponentList searchTerm="" visibility="all" />);
      expect(screen.queryByText('SDC component')).not.toBeInTheDocument();
    });

    it("lists components hidden in Edit mode in Build's editors, to insert only", () => {
      render(<ComponentList searchTerm="" visibility="all" includeHidden />);

      // Build's Editors' library section chooses the kit, not its editors.
      expect(screen.getByText('SDC component')).not.toHaveAttribute(
        'data-in-edit-mode',
      );
      expect(screen.getByTestId('library')).toHaveAttribute(
        'data-edit-mode-kind',
        '',
      );
      // It marks what editors don't get.
      expect(screen.getByText('SDC component')).toHaveAttribute(
        'data-hidden-from-editors',
        'true',
      );
      expect(screen.getByText('Block component')).not.toHaveAttribute(
        'data-hidden-from-editors',
      );
    });

    it('chooses the kit in Edit only for users who choose it there', () => {
      queryMocks.permissions.add('components');
      queryMocks.permissions.add('codeComponents');
      const { unmount } = render(
        <ComponentList searchTerm="" visibility="all" />,
      );
      expect(screen.getByTestId('library')).toHaveAttribute(
        'data-edit-mode-kind',
        '',
      );
      expect(screen.getByText('Block component')).not.toHaveAttribute(
        'data-in-edit-mode',
      );
      unmount();

      queryMocks.permissions.delete('codeComponents');
      render(<ComponentList searchTerm="" visibility="all" />);
      expect(screen.getByTestId('library')).toHaveAttribute(
        'data-edit-mode-kind',
        'component',
      );
      expect(screen.getByText('SDC component')).toHaveAttribute(
        'data-in-edit-mode',
        'hidden',
      );
    });

    it('follows folders, then source defaults', () => {
      queryMocks.components.mockReturnValue({
        data: {
          ...components,
          // Hidden by default, like Drupal's "System" blocks.
          block: {
            ...components.block,
            editModeVisibility: {
              hidden: true,
              from: 'default',
              default: 'hidden',
            },
          },
          // Shown against its folder.
          react: { ...components.react, hiddenInEditMode: false },
        },
        error: undefined,
        isLoading: false,
      });
      queryMocks.folders.mockReturnValue({
        data: {
          folders: {
            code: {
              name: 'Code',
              type: 'component',
              items: ['js.react', 'js.external'],
              hiddenInEditMode: true,
            },
          },
          componentIndexedFolders: {
            'js.react': 'code',
            'js.external': 'code',
          },
        },
        error: undefined,
        isLoading: false,
      });
      render(<ComponentList searchTerm="" visibility="all" />);

      expect(screen.queryByText('Block component')).not.toBeInTheDocument();
      expect(
        screen.queryByText('Metadata-only external component'),
      ).not.toBeInTheDocument();
      expect(screen.getByText('React component')).toBeInTheDocument();
      expect(screen.getByText('SDC component')).toBeInTheDocument();
    });

    it('never offers page template components in Edit, even to users who choose the kit there', () => {
      queryMocks.permissions.add('components');
      queryMocks.components.mockReturnValue({
        data: {
          ...components,
          block: {
            ...components.block,
            hiddenInEditMode: false,
            editModeVisibility: {
              hidden: true,
              from: 'default',
              default: 'never',
            },
          },
        },
        error: undefined,
        isLoading: false,
      });
      const { unmount } = render(
        <ComponentList searchTerm="" visibility="all" />,
      );
      expect(screen.queryByText('Block component')).not.toBeInTheDocument();
      unmount();

      // Build's editors list it, for page templates.
      render(<ComponentList searchTerm="" visibility="all" includeHidden />);
      expect(screen.getByText('Block component')).toBeInTheDocument();
    });
  });
});
