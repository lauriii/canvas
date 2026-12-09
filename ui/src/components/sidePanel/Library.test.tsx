import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import Library from '@/components/sidePanel/Library';
import { setLibraryTab } from '@/features/ui/primaryPanelSlice';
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

// Covered by LibraryPreviewAsEditor.test.tsx.
vi.mock('@/components/sidePanel/LibraryPreviewAsEditor', () => ({
  ViewingAsEditorNotice: () => null,
}));

vi.mock('@/components/list/PatternList', () => ({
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
