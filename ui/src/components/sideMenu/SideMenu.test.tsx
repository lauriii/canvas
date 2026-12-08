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

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => true,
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

let SideMenu: ComponentType;
let originalDrupalSettings: typeof window.drupalSettings;

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderSideMenu = ({
  location = '/build',
  returnTo = null,
}: { location?: string; returnTo?: ReturnTo | null } = {}) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  return render(
    <AppWrapper store={store} location={location} path="*">
      <SideMenu />
      <Location />
    </AppWrapper>,
  );
};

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
  });

  it('shows the Content option', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Content' })).toBeInTheDocument();
  });

  it('shows the Code option without a configured headless frontend', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Code' })).toBeInTheDocument();
  });

  it('hides Build tools on an Edit route', () => {
    renderSideMenu({ location: '/editor/canvas_page/1' });

    expect(screen.getByRole('button', { name: 'Pages' })).toBeInTheDocument();
    for (const name of ['Code', 'Templates', 'Brand kit']) {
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
      '/editor/canvas_page/7?task=brand-kit',
    );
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
