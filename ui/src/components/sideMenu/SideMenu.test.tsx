import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ComponentType } from 'react';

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

const renderSideMenu = (location = '/', path = '*') => {
  const store = makeStore();
  return render(
    <AppWrapper store={store} location={location} path={path}>
      <SideMenu />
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

  it.each([
    ['a page', '/editor/canvas_page/1', '/editor/:entityType/:entityId'],
    [
      'a content template',
      '/template/node/article/full/1',
      '/template/:entityType/:bundle/:viewMode/:previewEntityId',
    ],
    ['a pattern', '/pattern/card', '/pattern/:patternId'],
  ])('enables Layers when editing %s', (_, location, path) => {
    renderSideMenu(location, path);

    expect(screen.getByRole('button', { name: 'Layers' })).toBeEnabled();
  });

  it('disables Layers outside an editor', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Layers' })).toBeDisabled();
  });

  it('shows the Code option without a configured headless frontend', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Code' })).toBeInTheDocument();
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
