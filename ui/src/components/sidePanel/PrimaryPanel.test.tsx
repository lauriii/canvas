import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PrimaryPanel from '@/components/sidePanel/PrimaryPanel';
import { setActivePanel } from '@/features/ui/primaryPanelSlice';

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

describe('PrimaryPanel', () => {
  it('renders the Brand kit panel when active', () => {
    hasPermissionMock.mockReturnValue(true);
    const store = makeStore({
      primaryPanel: {
        activePanel: 'brandKit',
        mode: null,
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });

    render(
      <AppWrapper store={store} location="/" path="/">
        <PrimaryPanel />
      </AppWrapper>,
    );

    expect(
      screen.getByRole('heading', { name: 'Brand kit' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Brand kit panel content')).toBeInTheDocument();
  });

  it('does not render the Brand kit panel without permission', () => {
    hasPermissionMock.mockImplementation((permission: string) => {
      return permission !== 'brandKit';
    });
    const store = makeStore({
      primaryPanel: {
        activePanel: 'brandKit',
        mode: null,
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });

    render(
      <AppWrapper store={store} location="/" path="/">
        <PrimaryPanel />
      </AppWrapper>,
    );

    expect(
      screen.queryByText('Brand kit panel content'),
    ).not.toBeInTheDocument();
  });

  it('closes a build panel in edit mode', () => {
    hasPermissionMock.mockReturnValue(true);
    const store = makeStore({
      primaryPanel: {
        activePanel: 'brandKit',
        mode: 'edit',
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });

    render(
      <AppWrapper store={store} location="/" path="/">
        <PrimaryPanel />
      </AppWrapper>,
    );

    expect(
      screen.queryByText('Brand kit panel content'),
    ).not.toBeInTheDocument();
    expect(store.getState().primaryPanel.activePanel).toBe('');
  });

  it('switches to build mode when a build panel is opened in edit mode', () => {
    hasPermissionMock.mockReturnValue(true);
    const store = makeStore({
      primaryPanel: {
        activePanel: '',
        mode: 'edit',
        isHidden: false,
        aiPanelOpen: false,
        manageLibraryTab: null,
      },
    });
    // As the color picker's brand kit link does.
    store.dispatch(setActivePanel('brandKit'));

    render(
      <AppWrapper store={store} location="/" path="/">
        <PrimaryPanel />
      </AppWrapper>,
    );

    expect(store.getState().primaryPanel.mode).toBe('build');
    expect(screen.getByText('Brand kit panel content')).toBeInTheDocument();
  });
});
