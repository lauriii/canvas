import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import Library from '@/components/sidePanel/Library';
import { setActivePanel, setLibraryTab } from '@/features/ui/primaryPanelSlice';
import { getCanvasSettings } from '@/utils/drupal-globals';

vi.mock('@/components/list/ComponentList', () => ({
  default: ({
    visibility,
    insertOnly,
  }: {
    visibility: string;
    insertOnly?: boolean;
  }) => (
    <div data-testid="component-list" data-insert-only={!!insertOnly}>
      {visibility}
    </div>
  ),
}));

const mocks = vi.hoisted(() => ({
  offeredPatternCount: 0,
  patternsLoading: false,
}));

// Covered by LibraryPreviewAsEditor.test.tsx.
vi.mock('@/components/sidePanel/LibraryPreviewAsEditor', () => ({
  ViewingAsEditorNotice: () => null,
}));

vi.mock('@/components/list/PatternList', () => ({
  useListedPatterns: () => ({
    offeredCount: mocks.offeredPatternCount,
    isLoading: mocks.patternsLoading,
  }),
  default: ({
    frontendComponentsOnly,
  }: {
    frontendComponentsOnly?: boolean;
  }) => (
    <div data-testid="pattern-list">
      {frontendComponentsOnly ? 'frontend-components-only' : 'all-patterns'}
    </div>
  ),
}));

vi.mock('@/components/sidePanel/LibraryToolbar', () => ({
  default: ({ showNewMenu }: { showNewMenu?: boolean }) => (
    <div>{showNewMenu ? 'New menu available' : 'New menu unavailable'}</div>
  ),
}));

vi.mock('@/hooks/useDebounce', () => ({
  default: (value: string) => value,
}));

const renderLibrary = (store = makeStore(), insertOnly = false) =>
  render(
    <Provider store={store}>
      <Theme>
        <Library insertOnly={insertOnly} />
      </Theme>
    </Provider>,
  );

describe('Library', () => {
  afterEach(() => {
    mocks.offeredPatternCount = 0;
    mocks.patternsLoading = false;
    delete getCanvasSettings().canAccessHeadlessPreview;
    delete getCanvasSettings().canAdministerHeadlessFrontends;
    delete getCanvasSettings().headless;
  });

  it('opens the tab chosen elsewhere, such as on the Build home', () => {
    const store = makeStore();
    store.dispatch(setLibraryTab('patterns'));
    renderLibrary(store);

    expect(screen.getByTestId('pattern-list')).toBeVisible();
  });

  it('opens on Patterns in Edit when Edit offers any', () => {
    mocks.offeredPatternCount = 1;
    renderLibrary(makeStore(), true);

    expect(screen.getByTestId('pattern-list')).toBeVisible();
  });

  it('opens on Components in Edit when Edit offers no patterns, even if it lists hidden ones', () => {
    renderLibrary(makeStore(), true);

    expect(screen.getByTestId('component-list')).toBeVisible();
  });

  it('opens in Edit once the patterns are listed, and keeps that tab', () => {
    mocks.patternsLoading = true;
    mocks.offeredPatternCount = 0;
    const store = makeStore();
    const { rerender } = renderLibrary(store, true);

    expect(screen.queryByTestId('component-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pattern-list')).not.toBeInTheDocument();

    mocks.patternsLoading = false;
    mocks.offeredPatternCount = 1;
    rerender(
      <Provider store={store}>
        <Theme>
          <Library insertOnly />
        </Theme>
      </Provider>,
    );
    expect(screen.getByTestId('pattern-list')).toBeVisible();

    // Such as once a folder setting leaves every pattern out.
    mocks.offeredPatternCount = 0;
    rerender(
      <Provider store={store}>
        <Theme>
          <Library insertOnly />
        </Theme>
      </Provider>,
    );
    expect(screen.getByTestId('pattern-list')).toBeVisible();
  });

  it('opens on Components in Build, and on its own default in Edit', () => {
    mocks.offeredPatternCount = 1;
    const store = makeStore();
    const { rerender } = renderLibrary(store);

    expect(screen.getByTestId('component-list')).toBeVisible();

    // Such as after "See as editors", where the Library stays open.
    rerender(
      <Provider store={store}>
        <Theme>
          <Library insertOnly />
        </Theme>
      </Provider>,
    );
    expect(screen.getByTestId('pattern-list')).toBeVisible();
  });

  it('keeps a tab chosen in Build in Edit', () => {
    mocks.offeredPatternCount = 1;
    const store = makeStore();
    const { rerender } = renderLibrary(store);

    fireEvent.mouseDown(
      screen.getByTestId('canvas-library-patterns-tab-select'),
    );
    fireEvent.mouseDown(
      screen.getByTestId('canvas-library-components-tab-select'),
    );
    rerender(
      <Provider store={store}>
        <Theme>
          <Library insertOnly />
        </Theme>
      </Provider>,
    );
    expect(screen.getByTestId('component-list')).toBeVisible();
  });

  it('forgets the chosen tab when the Library opens again', () => {
    mocks.offeredPatternCount = 1;
    const store = makeStore();
    store.dispatch(setActivePanel('library'));
    store.dispatch(setLibraryTab('components'));
    store.dispatch(setActivePanel('layers'));
    store.dispatch(setActivePanel('library'));
    renderLibrary(store, true);

    expect(screen.getByTestId('pattern-list')).toBeVisible();
  });

  it('has no New menu and only inserts in Edit', () => {
    renderLibrary(makeStore(), true);

    expect(screen.getByText('New menu unavailable')).toBeInTheDocument();
    expect(screen.queryByText('New menu available')).not.toBeInTheDocument();
    expect(screen.getByTestId('component-list')).toHaveAttribute(
      'data-insert-only',
      'true',
    );
  });

  it('shows only standard components without headless preview access', () => {
    renderLibrary();

    expect(screen.getByTestId('component-list')).toHaveTextContent(
      'non-external-only',
    );
    expect(
      screen.getByTestId('canvas-library-patterns-tab-select'),
    ).toBeInTheDocument();
    expect(screen.getByText('New menu available')).toBeInTheDocument();
  });

  it('ignores configured headless settings without headless preview access', () => {
    getCanvasSettings().headless = {
      frontendUrl: 'https://frontend.example',
      frontends: ['https://frontend.example'],
      frontendOrigin: 'https://frontend.example',
      draftUrl: 'https://frontend.example/api/draft',
      assertionUrl: '/canvas-headless/assertion',
    };

    renderLibrary();

    expect(screen.getByTestId('component-list')).toHaveTextContent(
      'non-external-only',
    );
    expect(
      screen.getByTestId('canvas-library-patterns-tab-select'),
    ).toBeInTheDocument();
    expect(screen.getByText('New menu available')).toBeInTheDocument();
  });

  it('shows standard and converted components when no frontend is configured', () => {
    getCanvasSettings().canAccessHeadlessPreview = true;

    renderLibrary();

    expect(screen.getByTestId('component-list')).toHaveTextContent(
      'non-external-and-fallback-external',
    );
    expect(
      screen.getByTestId('canvas-library-patterns-tab-select'),
    ).toBeInTheDocument();
    expect(screen.getByText('New menu available')).toBeInTheDocument();
  });

  it('only exposes external components and patterns when a headless frontend is configured', () => {
    getCanvasSettings().canAccessHeadlessPreview = true;
    getCanvasSettings().headless = {
      frontendUrl: 'https://frontend.example',
      frontends: ['https://frontend.example'],
      frontendOrigin: 'https://frontend.example',
      draftUrl: 'https://frontend.example/api/draft',
      assertionUrl: '/canvas-headless/assertion',
    };

    renderLibrary();

    expect(screen.getByTestId('component-list')).toHaveTextContent(
      'external-only',
    );
    expect(screen.getByText('New menu unavailable')).toBeInTheDocument();

    fireEvent.mouseDown(
      screen.getByTestId('canvas-library-patterns-tab-select'),
    );
    expect(screen.getByTestId('pattern-list')).toHaveTextContent(
      'frontend-components-only',
    );
  });
});
