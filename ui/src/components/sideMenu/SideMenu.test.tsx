import { useLocation } from 'react-router';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setReturnTo } from '@/features/ui/uiSlice';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ComponentType } from 'react';
import type { ReturnTo } from '@/features/ui/uiSlice';
import type { useGetExtensionsQuery } from '@/services/extensions';
import type { Extension } from '@/types/Extensions';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

let permissions: Set<string> | null = null;
vi.mock('@/utils/permissions', () => ({
  // All permissions, unless a test lists them.
  hasPermission: (permission: string) =>
    permissions ? permissions.has(permission) : true,
}));

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/extension-sm.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/cms.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/headless.svg?react', () => ({
  default: () => <svg />,
}));

let extensions: Extension[] | undefined;
vi.mock(import('@/services/extensions'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetExtensionsQuery: (() => ({
    data: extensions,
  })) as unknown as typeof useGetExtensionsQuery,
}));

let SideMenu: ComponentType<{ panels?: string[] }>;
let originalDrupalSettings: typeof window.drupalSettings;

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderSideMenu = ({
  location = '/build',
  returnTo = null,
  path = '*',
  panels,
}: {
  location?: string;
  returnTo?: ReturnTo | null;
  path?: string;
  panels?: string[];
} = {}) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  return render(
    <AppWrapper store={store} location={location} path={path}>
      <SideMenu panels={panels} />
      <Location />
    </AppWrapper>,
  );
};

// The side menu's items, in order.
const menuLabels = () =>
  [
    ...screen.getByTestId('canvas-side-menu').querySelectorAll('[aria-label]'),
  ].map((item) => item.getAttribute('aria-label'));

describe('SideMenu', () => {
  beforeAll(async () => {
    originalDrupalSettings = window.drupalSettings;
    window.drupalSettings = {
      canvas: {
        extensionsAvailable: false,
      },
    } as typeof window.drupalSettings;
    ({ SideMenu } = await import('./SideMenu'));
  });

  afterAll(() => {
    window.drupalSettings = originalDrupalSettings;
  });

  afterEach(() => {
    delete getCanvasSettings().headless;
    permissions = null;
  });

  it('lists Edit items on an Edit route', () => {
    renderSideMenu({ location: '/editor/canvas_page/1' });

    expect(menuLabels()).toEqual(['Add', 'Layers', 'Pages', 'Content']);
  });

  it('lists Build items on a Build route', () => {
    getCanvasSettings().canAdministerHeadlessFrontends = true;
    renderSideMenu({ location: '/template/node/article/full/1' });

    expect(menuLabels()).toEqual([
      'Overview',
      'Layers',
      'Library',
      'Templates',
      'Code',
      'Brand kit',
      'Headless frontends',
    ]);
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/build',
    );
    delete getCanvasSettings().canAdministerHeadlessFrontends;
  });

  it('lists only Layers and Library to users who may only edit patterns', () => {
    permissions = new Set(['patterns']);
    renderSideMenu({ location: '/pattern/hero' });

    expect(menuLabels()).toEqual(['Layers', 'Library']);
  });

  it('marks Overview as current on the Build home', () => {
    renderSideMenu({ location: '/build' });

    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('shows the Code option without a configured headless frontend', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Code' })).toBeInTheDocument();
  });

  it('hides Build tools on an Edit route', () => {
    renderSideMenu({ location: '/editor/canvas_page/1' });

    expect(screen.getByRole('button', { name: 'Pages' })).toBeInTheDocument();
    for (const name of ['Code', 'Templates', 'Brand kit', 'Library']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('hides Edit tools on a Build route', () => {
    renderSideMenu({ location: '/code-editor/component/card' });

    for (const name of ['Add', 'Pages', 'Content']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('keeps the Edit items while the brand kit is open over a page', () => {
    renderSideMenu({ location: '/editor/canvas_page/1?task=brand-kit' });

    expect(screen.getByRole('button', { name: 'Pages' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Templates' }),
    ).not.toBeInTheDocument();
  });

  it('shows Build tools on a Build route', () => {
    renderSideMenu({ location: '/template/node/article/full' });

    expect(
      screen.getByRole('button', { name: 'Templates' }),
    ).toBeInTheDocument();
  });

  it('opens the brand kit over the current route', () => {
    renderSideMenu({ location: '/template/node/article/full/1' });
    fireEvent.click(screen.getByRole('button', { name: 'Brand kit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/template/node/article/full/1?task=brand-kit',
    );
  });

  it('opens the brand kit from the Build home over the page to return to', () => {
    renderSideMenu({
      returnTo: { path: '/editor/canvas_page/7', label: 'Pricing' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Brand kit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7\?task=brand-kit&from=%2Fbuild$/,
    );
    // Opened from Build, the brand kit keeps Build's items over the page.
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Library' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pages' }),
    ).not.toBeInTheDocument();
  });

  it("lists only the panels it is limited to, such as in Build's rail", () => {
    renderSideMenu({
      location: '/pattern/hero',
      path: '/pattern/:patternId',
      panels: ['library', 'layers'],
    });

    expect(menuLabels()).toEqual(['Add', 'Layers']);
    // A pattern is open, so its layers can be shown.
    expect(screen.getByRole('button', { name: 'Layers' })).toBeEnabled();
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

    afterEach(() => {
      window.drupalSettings.canvas.extensionsAvailable = false;
      getCanvasSettings().pageExtensions = [];
      extensions = undefined;
    });

    it('shows Extensions in Edit while the list loads', () => {
      window.drupalSettings.canvas.extensionsAvailable = true;
      renderSideMenu({ location: '/editor/canvas_page/1' });

      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('shows Extensions only in the mode that has some', () => {
      window.drupalSettings.canvas.extensionsAvailable = true;
      extensions = [extension('code-editor')];
      const { unmount } = renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(
        screen.queryByRole('button', { name: 'Extensions' }),
      ).not.toBeInTheDocument();
      unmount();

      renderSideMenu({ location: '/code-editor/component/card' });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('lists "canvas" extensions in Edit, not in Build', () => {
      window.drupalSettings.canvas.extensionsAvailable = true;
      extensions = [extension('canvas')];
      const { unmount } = renderSideMenu({ location: '/build' });
      expect(
        screen.queryByRole('button', { name: 'Extensions' }),
      ).not.toBeInTheDocument();
      unmount();

      renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('lists an extension in the modes it declares, whatever its type', () => {
      window.drupalSettings.canvas.extensionsAvailable = true;
      extensions = [{ ...extension('code-editor'), modes: ['edit', 'build'] }];
      const { unmount } = renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
      unmount();

      renderSideMenu({ location: '/build' });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('links page extensions in the modes they appear in', () => {
      const pageExtension = (id: string, modes?: ('edit' | 'build')[]) => ({
        id,
        name: `${id} page`,
        url: `/canvas/app/${id}`,
        extension_url: '',
        icon: '',
        modes,
      });
      getCanvasSettings().pageExtensions = [
        pageExtension('reports'),
        pageExtension('tokens', ['build']),
        pageExtension('both', ['edit', 'build']),
      ];
      const { unmount } = renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(menuLabels()).toEqual(
        expect.arrayContaining(['reports page', 'both page']),
      );
      expect(menuLabels()).not.toContain('tokens page');
      unmount();

      renderSideMenu({ location: '/build' });
      expect(menuLabels()).toEqual(
        expect.arrayContaining(['tokens page', 'both page']),
      );
      expect(menuLabels()).not.toContain('reports page');
    });

    it('keeps Build for an extension in both modes opened from Build', () => {
      getCanvasSettings().pageExtensions = [
        {
          id: 'both',
          name: 'Both page',
          url: '/canvas/app/both',
          extension_url: '',
          icon: '',
          modes: ['edit', 'build'],
        },
      ];
      const { unmount } = renderSideMenu({
        location: '/template/node/article/full',
      });
      fireEvent.click(screen.getByRole('link', { name: 'Both page' }));
      expect(screen.getByTestId('location')).toHaveTextContent(
        `/app/both?from=${encodeURIComponent('/template/node/article/full')}`,
      );
      // Build's items stay, and the link is current.
      expect(screen.getByRole('link', { name: 'Overview' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Both page' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      // From the extension page, the link keeps where Build was left.
      expect(screen.getByRole('link', { name: 'Both page' })).toHaveAttribute(
        'href',
        `/app/both?from=${encodeURIComponent('/template/node/article/full')}`,
      );
      unmount();

      // Edit links it as is.
      renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(screen.getByRole('link', { name: 'Both page' })).toHaveAttribute(
        'href',
        '/app/both',
      );
    });

    it('opens a Build panel from a Build extension page on the Build home', () => {
      getCanvasSettings().pageExtensions = [
        {
          id: 'tokens',
          name: 'Tokens',
          url: '/canvas/app/tokens',
          extension_url: '',
          icon: '',
          modes: ['build'],
        },
      ];
      renderSideMenu({ location: '/app/tokens' });
      fireEvent.click(screen.getByRole('button', { name: 'Templates' }));
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
    });
  });

  it('hides the Code option when a headless frontend is configured', () => {
    getCanvasSettings().headless = {
      frontendUrl: 'https://frontend.example',
      frontends: ['https://frontend.example'],
      frontendOrigin: 'https://frontend.example',
      draftUrl: 'https://frontend.example/api/draft',
      assertionUrl: '/canvas-headless/assertion',
    };

    renderSideMenu();

    expect(
      screen.queryByRole('button', { name: 'Code' }),
    ).not.toBeInTheDocument();
  });
});
