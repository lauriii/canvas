import { act } from 'react';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PrimaryPanel from '@/components/sidePanel/PrimaryPanel';
import { setActivePanel } from '@/features/ui/primaryPanelSlice';
import { selectPreviewAsEditor, setReturnTo } from '@/features/ui/uiSlice';

import type { useGetExtensionsQuery } from '@/services/extensions';
import type { Extension } from '@/types/Extensions';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

const hasPermissionMock = vi.fn<(permission: string) => boolean>(() => true);

vi.mock('@/hooks/useHidePanelClasses', () => ({
  default: () => [],
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (...args: Parameters<typeof hasPermissionMock>) =>
    hasPermissionMock(...args),
  hasPermissions: (permissions: string[]) =>
    permissions.every((permission) => hasPermissionMock(permission)),
  hasAnyPermission: (permissions: string[]) =>
    permissions.some((permission) => hasPermissionMock(permission)),
}));

vi.mock('@/features/brandKit/BrandKitPanel', () => ({
  default: () => <div>Brand kit panel content</div>,
}));

vi.mock('@/features/layout/preview/useHeadlessDraftSession', () => ({
  useHeadlessDraftSession: vi.fn(),
}));

vi.mock('@/components/extensions/ExtensionsList', () => ({
  default: () => <div>Extensions list</div>,
}));

let extensions: Extension[] | undefined;
vi.mock(import('@/services/extensions'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetExtensionsQuery: (() => ({
    data: extensions,
    isLoading: false,
  })) as unknown as typeof useGetExtensionsQuery,
}));

vi.mock('@/components/sidePanel/Library', () => ({
  default: ({ insertOnly }: { insertOnly?: boolean }) => (
    <div>{insertOnly ? 'Insert-only library' : 'Full library'}</div>
  ),
}));

vi.mock('@/components/aiExtension/AiWizard', () => ({
  default: () => <div>AI wizard</div>,
}));

vi.mock('@/components/aiExtension/AiWizardLegacy', () => ({
  default: () => <div>AI wizard legacy</div>,
}));

vi.mock('@/utils/drupal-globals', () => ({
  getDrupal: () => ({}),
  getBaseUrl: () => '/',
  getCanvasSettings: () => ({ devMode: true }),
  getCanvasPermissions: () => ({}),
  getCanvasModuleBaseUrl: () => '/modules/contrib/canvas',
  getDrupalSettings: () => ({}),
  setCanvasDrupalSetting: () => undefined,
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderPanel = (activePanel: string, location: string) => {
  const store = makeStore({
    primaryPanel: {
      activePanel,
      isHidden: false,
      aiPanelOpen: false,
      manageLibraryTab: null,
    },
  });
  render(
    <AppWrapper store={store} location={location} path="*">
      <PrimaryPanel />
      <Location />
    </AppWrapper>,
  );
  return store;
};

describe('PrimaryPanel', () => {
  beforeEach(() => {
    hasPermissionMock.mockReset();
    hasPermissionMock.mockReturnValue(true);
  });

  it('opens the Brand kit panel for ?task=brand-kit', () => {
    const store = renderPanel('', '/editor/canvas_page/1?task=brand-kit');

    expect(
      screen.getByRole('heading', { name: 'Brand kit' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Brand kit panel content')).toBeInTheDocument();
    expect(store.getState().primaryPanel.activePanel).toBe('brandKit');
  });

  it('does not render the Brand kit panel without permission', () => {
    hasPermissionMock.mockImplementation((permission: string) => {
      return permission !== 'brandKit';
    });
    renderPanel('', '/editor/canvas_page/1?task=brand-kit');

    expect(
      screen.queryByText('Brand kit panel content'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/1$/,
    );
  });

  it('adds ?task=brand-kit when the Brand kit panel is opened', () => {
    // As code that opens the panel directly does.
    const store = renderPanel('', '/template/node/article/full/1');
    act(() => {
      store.dispatch(setActivePanel('brandKit'));
    });

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/template/node/article/full/1?task=brand-kit',
    );
    expect(screen.getByText('Brand kit panel content')).toBeInTheDocument();
  });

  it('removes ?task=brand-kit when the Brand kit panel is closed', () => {
    const store = renderPanel('', '/editor/canvas_page/1?task=brand-kit');
    fireEvent.click(
      screen
        .getByRole('heading', { name: 'Brand kit' })
        .parentElement!.querySelector('button')!,
    );

    expect(store.getState().primaryPanel.activePanel).toBe('');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/1$/,
    );
  });

  it('removes ?task=brand-kit when another panel opens', () => {
    const store = renderPanel('', '/editor/canvas_page/1?task=brand-kit');
    act(() => {
      store.dispatch(setActivePanel('layers'));
    });

    expect(store.getState().primaryPanel.activePanel).toBe('layers');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/1$/,
    );
  });

  it('closes a Brand kit panel left open without ?task=brand-kit', () => {
    // E.g. after the Build segment moved from a page to the Build home.
    const store = renderPanel('brandKit', '/build');

    expect(store.getState().primaryPanel.activePanel).toBe('');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
  });

  it('closes a Build panel on an Edit route', () => {
    // The Templates panel is restored from local storage.
    const store = renderPanel('templates', '/editor/canvas_page/1');

    expect(store.getState().primaryPanel.activePanel).toBe('');
  });

  it('closes an Edit panel on a Build route', () => {
    const store = renderPanel('pages', '/template/node/article/full/1');

    expect(store.getState().primaryPanel.activePanel).toBe('');
  });

  it('titles the Library "Add" in Edit, where it only inserts', () => {
    renderPanel('library', '/editor/canvas_page/1');
    expect(screen.getByRole('heading', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByText('Insert-only library')).toBeInTheDocument();
  });

  it('titles the Library "Add" in Build too, where it also manages items', () => {
    renderPanel('library', '/build');
    expect(screen.getByRole('heading', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByText('Full library')).toBeInTheDocument();
  });

  it('labels its panels "Build" in Build only', () => {
    renderPanel('layers', '/pattern/hero');
    expect(screen.getByTestId('canvas-build-label')).toHaveTextContent('Build');
  });

  it('shows no "Build" label in Edit', () => {
    renderPanel('layers', '/editor/canvas_page/1');
    expect(screen.queryByTestId('canvas-build-label')).not.toBeInTheDocument();
  });

  it('closes a panel it is not limited to', () => {
    const store = makeStore({
      primaryPanel: {
        activePanel: 'code',
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });
    render(
      <AppWrapper store={store} location="/pattern/hero" path="*">
        <PrimaryPanel panels={['library', 'layers']} />
      </AppWrapper>,
    );

    expect(store.getState().primaryPanel.activePanel).toBe('');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it("shows Edit's Library of the page as editors see it from Build's", () => {
    const store = makeStore({
      primaryPanel: {
        activePanel: 'library',
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Services' }),
    );
    render(
      <AppWrapper store={store} location="/pattern/hero" path="*">
        <PrimaryPanel />
        <Location />
      </AppWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'See as editors' }));

    expect(selectPreviewAsEditor(store.getState())).toBe(true);
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
    // The Library stays open: Edit's now.
    expect(screen.getByText('Insert-only library')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'See as editors' }),
    ).not.toBeInTheDocument();
  });

  it('offers no "See as editors" to users who cannot build', () => {
    hasPermissionMock.mockImplementation(
      (permission: string) => permission === 'patterns',
    );
    renderPanel('library', '/pattern/hero');

    expect(screen.getByText('Full library')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'See as editors' }),
    ).not.toBeInTheDocument();
  });

  it('returns to the Build route the brand kit was opened from when another panel opens', () => {
    const store = renderPanel(
      '',
      '/editor/canvas_page/1?task=brand-kit&from=%2Fbuild',
    );
    act(() => {
      store.dispatch(setActivePanel('code'));
    });

    expect(store.getState().primaryPanel.activePanel).toBe('code');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
    expect(screen.getByTestId('canvas-code-panel-content')).toBeInTheDocument();
  });

  describe('extensions', () => {
    const extension = (type: Extension['type']): Extension => ({
      id: `${type}-extension`,
      name: `${type} extension`,
      description: '',
      url: '',
      type,
      api_version: '1.0',
    });

    let originalDrupalSettings: typeof window.drupalSettings;

    beforeEach(() => {
      originalDrupalSettings = window.drupalSettings;
      window.drupalSettings = {
        canvas: { extensionsAvailable: true },
      } as typeof window.drupalSettings;
    });

    afterEach(() => {
      window.drupalSettings = originalDrupalSettings;
      extensions = undefined;
    });

    it('closes Extensions on a route whose mode has none', () => {
      extensions = [extension('canvas')];
      const store = renderPanel('extensions', '/build');

      expect(store.getState().primaryPanel.activePanel).toBe('');
    });

    it('keeps Extensions on a route whose mode has some', () => {
      extensions = [extension('code-editor')];
      const store = renderPanel('extensions', '/build');

      expect(store.getState().primaryPanel.activePanel).toBe('extensions');
      expect(screen.getByText('Extensions list')).toBeInTheDocument();
    });
  });

  it('keeps a Build panel on a Build route, without changing the route', () => {
    const store = renderPanel('templates', '/build');

    expect(store.getState().primaryPanel.activePanel).toBe('templates');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
    expect(screen.getByTestId('big-add-template-button')).toBeInTheDocument();
  });
});
