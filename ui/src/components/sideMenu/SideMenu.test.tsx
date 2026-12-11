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
import type { WorkspaceMode } from '@/features/ui/primaryPanelSlice';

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

const renderSideMenu = ({
  mode = null,
  location = '/',
}: { mode?: WorkspaceMode | null; location?: string } = {}) => {
  const store = makeStore({
    primaryPanel: {
      activePanel: '',
      mode,
      isHidden: false,
      aiPanelOpen: false,
      manageLibraryTab: null,
    },
  });
  return render(
    <AppWrapper store={store} location={location} path="*">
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

  it('shows the Code option without a configured headless frontend', () => {
    renderSideMenu();

    expect(screen.getByRole('button', { name: 'Code' })).toBeInTheDocument();
  });

  it('hides build tools in edit mode', () => {
    renderSideMenu({ mode: 'edit' });

    expect(screen.getByRole('button', { name: 'Pages' })).toBeInTheDocument();
    for (const name of ['Code', 'Templates', 'Brand kit']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('shows build tools on a build route, whatever the chosen mode', () => {
    renderSideMenu({ mode: 'edit', location: '/template/node/article/full' });

    expect(
      screen.getByRole('button', { name: 'Templates' }),
    ).toBeInTheDocument();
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
