import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import ComponentList from '@/components/list/ComponentList';

import type { ComponentsList } from '@/types/Component';

const queryMocks = vi.hoisted(() => ({
  components: vi.fn(),
  folders: vi.fn(),
  frontends: vi.fn(),
  headlessSettings: vi.fn(),
  patterns: vi.fn(),
  params: vi.fn(),
}));

vi.mock('react-router', () => ({ useParams: queryMocks.params }));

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
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('@/components/list/ListItem', () => ({
  default: () => null,
}));

vi.mock('@/components/list/LibraryItemList', () => ({
  default: ({
    items,
  }: {
    items?: Record<string, { id: string; name: string }>;
  }) => (
    <div>
      {Object.values(items ?? {}).map((item) => (
        <span key={item.id}>{item.name}</span>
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
    library: 'extension_components',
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
    queryMocks.patterns.mockReturnValue({ data: undefined });
    queryMocks.params.mockReturnValue({});
  });

  it('hides components that contain the edited component', () => {
    const noCode = (id: string, name: string) => ({
      ...baseComponent,
      id: `no_code.${id}`,
      name,
      library: 'primary_components',
      source: 'No-code component',
      propSources: {},
      metadata: {},
      transforms: {},
    });
    const pattern = (id: string, type: string) => ({
      id,
      name: id,
      synced: true,
      layoutModel: {
        layout: [{ nodeType: 'component', uuid: id, type, slots: [] }],
        model: {},
      },
    });
    queryMocks.components.mockReturnValue({
      data: {
        'no_code.inner': noCode('inner', 'Inner component'),
        'no_code.outer': noCode('outer', 'Outer component'),
        'no_code.other': noCode('other', 'Other component'),
      },
      error: undefined,
      isLoading: false,
    });
    queryMocks.patterns.mockReturnValue({
      data: {
        inner: pattern('inner', 'sdc.heading@1'),
        outer: pattern('outer', 'no_code.inner@1'),
        other: pattern('other', 'sdc.heading@1'),
      },
    });
    queryMocks.params.mockReturnValue({ patternId: 'inner' });

    render(<ComponentList searchTerm="" visibility="all" />);

    expect(screen.queryByText('Inner component')).not.toBeInTheDocument();
    expect(screen.queryByText('Outer component')).not.toBeInTheDocument();
    expect(screen.getByText('Other component')).toBeInTheDocument();
  });

  it('shows all component sources by default', () => {
    render(<ComponentList searchTerm="" visibility="all" />);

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
    render(<ComponentList searchTerm="" visibility="external-only" />);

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

    render(<ComponentList searchTerm="" visibility="external-only" />);

    expect(
      screen.queryByText('Metadata-only external component'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Converted external component'),
    ).not.toBeInTheDocument();
  });

  it('shows only standard components without headless preview access', () => {
    render(<ComponentList searchTerm="" visibility="non-external-only" />);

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
});
