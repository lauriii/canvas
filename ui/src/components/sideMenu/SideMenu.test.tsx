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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ComponentType } from 'react';
import type { useGetExtensionsQuery } from '@/services/extensions';
import type { Extension } from '@/types/Extensions';

vi.mock('@assets/icons/extension-sm.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/cms.svg?react', () => ({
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
  location = '/editor/canvas_page/1',
  path = '*',
  panels,
}: {
  location?: string;
  path?: string;
  panels?: string[];
} = {}) => {
  const store = makeStore();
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

  it('lists Edit items on an Edit route', () => {
    renderSideMenu({ location: '/editor/canvas_page/1' });

    expect(menuLabels()).toEqual(['Add', 'Layers', 'Pages', 'Content']);
  });

  it("lists only the panels it is limited to, such as in Build's rail", async () => {
    renderSideMenu({
      location: '/pattern/hero',
      path: '/pattern/:patternId',
      panels: ['library', 'layers'],
    });

    expect(menuLabels()).toEqual(['Add', 'Layers']);
    // A pattern is open, so its layers can be shown.
    expect(screen.getByRole('button', { name: 'Layers' })).toBeEnabled();
    // A toolbar: one tab stop, the arrow keys move between the toggles.
    expect(
      screen.getByRole('toolbar', { name: 'Editor panels' }),
    ).toHaveAttribute('aria-orientation', 'vertical');
    const add = screen.getByRole('button', { name: 'Add' });
    expect(screen.getByRole('button', { name: 'Layers' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    act(() => add.focus());
    fireEvent.keyDown(add, { key: 'ArrowDown' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Layers' })).toHaveFocus(),
    );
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

      // Build's rail lists Build's.
      renderSideMenu({
        location: '/code-editor/component/card',
        panels: ['extensions'],
      });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('lists "canvas" extensions in Edit, not in Build', () => {
      window.drupalSettings.canvas.extensionsAvailable = true;
      extensions = [extension('canvas')];
      const { unmount } = renderSideMenu({
        location: '/code-editor/component/card',
        panels: ['extensions'],
      });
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

      renderSideMenu({
        location: '/code-editor/component/card',
        panels: ['extensions'],
      });
      expect(
        screen.getByRole('button', { name: 'Extensions' }),
      ).toBeInTheDocument();
    });

    it('links the page extensions that appear in Edit', () => {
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
      renderSideMenu({ location: '/editor/canvas_page/1' });
      expect(menuLabels()).toEqual(
        expect.arrayContaining(['reports page', 'both page']),
      );
      expect(menuLabels()).not.toContain('tokens page');
      expect(screen.getByRole('link', { name: 'both page' })).toHaveAttribute(
        'href',
        '/app/both',
      );
    });

    it('opens a panel from an extension page on the Edit home', () => {
      getCanvasSettings().pageExtensions = [
        {
          id: 'reports',
          name: 'Reports',
          url: '/canvas/app/reports',
          extension_url: '',
          icon: '',
        },
      ];
      renderSideMenu({ location: '/app/reports' });
      fireEvent.click(screen.getByRole('button', { name: 'Pages' }));
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    });
  });
});
