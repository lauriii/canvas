import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PrimaryPanel from '@/components/sidePanel/PrimaryPanel';
import { selectPreviewAsEditor, setReturnTo } from '@/features/ui/uiSlice';

import type { useGetExtensionsQuery } from '@/services/extensions';
import type { Extension } from '@/types/Extensions';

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
  default: ({ includeHidden }: { includeHidden?: boolean }) => (
    <div>{includeHidden ? 'Library of every item' : "Edit's library"}</div>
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

  it.each(['templates', 'code', 'brandKit'])(
    'closes the former %s panel, restored from local storage',
    (panel) => {
      const store = renderPanel(panel, '/editor/canvas_page/1');

      expect(store.getState().primaryPanel.activePanel).toBe('');
      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    },
  );

  it('titles the Library "Add" in Edit, where it lists what Edit offers', () => {
    renderPanel('library', '/editor/canvas_page/1');
    expect(screen.getByRole('heading', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByText("Edit's library")).toBeInTheDocument();
  });

  it('titles the Library "Add" in Build too, where it lists every item', () => {
    renderPanel('library', '/pattern/hero');
    expect(screen.getByRole('heading', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByText('Library of every item')).toBeInTheDocument();
  });

  it("takes Build's accent in Build only", () => {
    renderPanel('layers', '/pattern/hero');
    expect(screen.getByTestId('canvas-primary-panel')).toHaveAttribute(
      'data-accent-color',
      'violet',
    );
  });

  it("keeps Edit's accent in Edit", () => {
    renderPanel('layers', '/editor/canvas_page/1');
    expect(screen.getByTestId('canvas-primary-panel')).not.toHaveAttribute(
      'data-accent-color',
    );
  });

  it('closes a panel it is not limited to', () => {
    const store = makeStore({
      primaryPanel: {
        activePanel: 'pages',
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
    expect(screen.getByText("Edit's library")).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'See as editors' }),
    ).not.toBeInTheDocument();
  });

  it('offers no "See as editors" to users who cannot build', () => {
    hasPermissionMock.mockImplementation(
      (permission: string) => permission === 'patterns',
    );
    renderPanel('library', '/pattern/hero');

    expect(screen.getByText('Library of every item')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'See as editors' }),
    ).not.toBeInTheDocument();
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
});
