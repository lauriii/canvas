import { act } from 'react';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import ModeSwitch, {
  BUILD_TOOLTIP,
  EDIT_TOOLTIP,
} from '@/components/topbar/ModeSwitch';
import {
  setLastBuildLocation,
  setPreviewAsEditor,
  setReturnTo,
} from '@/features/ui/uiSlice';
import { pageDataFormApi } from '@/services/pageDataForm';

import type { ReturnTo } from '@/features/ui/uiSlice';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fcanvas Fnode Fcomponent Fabc Fbuild Fpatterns

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderSwitch = (location = '/', returnTo: ReturnTo | null = null) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  const dispatch = vi.spyOn(store, 'dispatch');
  render(
    <AppWrapper store={store} location={location} path="*">
      <ModeSwitch />
      <Location />
    </AppWrapper>,
  );
  return { store, dispatch };
};

describe('ModeSwitch', () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  beforeEach(() => {
    mocks.permissions = ['contentTemplates'];
    mocks.settings = {
      contentEntityCreateOperations: { canvas_page: { canvas_page: 'Page' } },
    };
  });

  it('is absent for users without build permissions', () => {
    mocks.permissions = [];
    renderSwitch();
    expect(screen.queryByRole('radio', { name: 'Edit' })).toBeNull();
  });

  it('is absent for users who may only edit patterns', () => {
    mocks.permissions = ['patterns'];
    renderSwitch('/pattern/hero');
    expect(screen.queryByRole('radio', { name: 'Build' })).toBeNull();
  });

  it('is absent on the personalization screens', () => {
    renderSwitch('/segments');
    expect(screen.queryByRole('radio', { name: 'Edit' })).toBeNull();
  });

  it.each([
    ['/editor', 'Edit'],
    ['/editor/canvas_page/1', 'Edit'],
    ['/review', 'Edit'],
    ['/build', 'Build'],
    ['/template/node/article/full/1', 'Build'],
    ['/code-editor/component/card', 'Build'],
    ['/pattern/hero', 'Build'],
    ['/editor/page_variant/default', 'Build'],
    ['/editor/canvas_page/1?task=brand-kit', 'Build'],
  ])('shows %s as %s', (location, mode) => {
    renderSwitch(location);
    expect(screen.getByRole('radio', { name: mode })).toBeChecked();
  });

  it('describes each mode to keyboard and screen reader users', () => {
    renderSwitch('/editor');
    expect(
      screen.getByRole('radio', { name: 'Edit' }),
    ).toHaveAccessibleDescription(EDIT_TOOLTIP);
    expect(
      screen.getByRole('radio', { name: 'Build' }),
    ).toHaveAccessibleDescription(BUILD_TOOLTIP);
  });

  it('shows the Build segment in violet', () => {
    renderSwitch('/build');
    expect(
      screen
        .getByRole('radio', { name: 'Build' })
        .closest('[data-accent-color]'),
    ).toHaveAttribute('data-accent-color', 'violet');
  });

  it('goes to Build from a page, carrying the page and its selected component', () => {
    const { store } = renderSwitch('/editor/canvas_page/1/component/abc', {
      path: '/editor/canvas_page/1',
      label: 'Pricing',
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Build' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/build\?from=%2Feditor%2Fcanvas_page%2F1%2Fcomponent%2Fabc$/,
    );
    expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
    // The page, with its component, is the page to return to.
    expect(store.getState().ui.returnTo).toEqual({
      path: '/editor/canvas_page/1/component/abc',
      label: 'Pricing',
    });
  });

  it('goes back to the last Build location', () => {
    const { store } = renderSwitch('/editor');
    act(() => {
      store.dispatch(
        setLastBuildLocation({ path: '/pattern/hero', section: 'patterns' }),
      );
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Build' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/pattern\/hero$/,
    );
  });

  it('goes back to a page extension in both modes, keeping it in Build', () => {
    mocks.settings = {
      ...mocks.settings,
      pageExtensions: [{ id: 'both', name: 'Both', modes: ['edit', 'build'] }],
    };
    const { store } = renderSwitch('/editor/node/3');
    act(() => {
      store.dispatch(
        setLastBuildLocation({
          path: '/app/both?from=%2Fbuild%2Fpatterns',
          section: null,
        }),
      );
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Build' }));

    // Its ?from= stays the Build route; the page is stored to return to.
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/app\/both\?from=%2Fbuild%2Fpatterns$/,
    );
    expect(store.getState().ui.returnTo?.path).toBe('/editor/node/3');
  });

  it('goes back to the page Build was opened from (?from=)', () => {
    renderSwitch(
      '/code-editor/component/card?from=%2Feditor%2Fnode%2F3%2Fcomponent%2Fabc',
      { path: '/editor/canvas_page/7', label: 'Pricing' },
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/node\/3\/component\/abc$/,
    );
  });

  it('goes back to the page from Build, with a fresh page data form', () => {
    const { dispatch } = renderSwitch('/code-editor/component/card', {
      path: '/editor/canvas_page/7',
      label: 'Pricing',
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
    expect(screen.getByRole('radio', { name: 'Edit' })).toBeChecked();
    expect(dispatch).toHaveBeenCalledWith(
      pageDataFormApi.util.invalidateTags([
        { type: 'PageDataForm', id: 'FORM' },
      ]),
    );
  });

  it('goes to the Edit home from Build when no page is known', () => {
    renderSwitch('/template/node/article/full');
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
  });

  // @todo Remove in phase 6 of the Build workspace: WorkspaceShell redirects ?task=brand-kit before this renders.
  it('closes the brand kit when switching to Edit over a page', () => {
    renderSwitch('/editor/canvas_page/7?task=brand-kit', {
      path: '/editor/canvas_page/7',
      label: 'Pricing',
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
  });

  describe('Preview as editor', () => {
    it('is offered to builders in Edit', () => {
      renderSwitch('/editor/canvas_page/1');
      expect(
        screen.getByRole('button', { name: 'Preview as editor' }),
      ).toBeInTheDocument();
    });

    it('is not offered in Build', () => {
      renderSwitch('/build');
      expect(
        screen.queryByRole('button', { name: 'Preview as editor' }),
      ).not.toBeInTheDocument();
    });

    // @todo Remove in phase 6 of the Build workspace: WorkspaceShell redirects ?task=brand-kit before this renders.
    it('is not offered with the brand kit open over an Edit page', () => {
      renderSwitch('/editor/canvas_page/1?task=brand-kit');
      expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
      expect(
        screen.queryByRole('button', { name: 'Preview as editor' }),
      ).not.toBeInTheDocument();
    });

    it('replaces the switch until it is stopped', () => {
      const { store } = renderSwitch('/editor/canvas_page/1');
      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();
      screen.getByRole('button', { name: 'Preview as editor' }).focus();
      fireEvent.click(
        screen.getByRole('button', { name: 'Preview as editor' }),
      );

      // Editors have no switch.
      expect(screen.queryByRole('radio', { name: 'Edit' })).toBeNull();
      expect(screen.getByTestId('canvas-preview-as-editor')).toHaveTextContent(
        'Previewing as editor',
      );
      expect(store.getState().ui.previewAsEditor).toBe(true);
      // The live region stays mounted, and focus moves to the way back.
      expect(screen.getByRole('status')).toBe(status);
      expect(status).toHaveTextContent('Previewing as editor');
      expect(
        screen.getByRole('button', { name: 'Stop previewing' }),
      ).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Stop previewing' }));
      expect(screen.getByRole('radio', { name: 'Edit' })).toBeChecked();
      expect(store.getState().ui.previewAsEditor).toBe(false);
      expect(screen.getByRole('status')).toBe(status);
      expect(status).toHaveTextContent('Stopped previewing as editor');
      expect(
        screen.getByRole('button', { name: 'Preview as editor' }),
      ).toHaveFocus();
    });

    // @todo Remove in phase 6 of the Build workspace: WorkspaceShell redirects ?task=brand-kit before this renders.
    it('keeps the switch with the brand kit open while the preview is on', () => {
      const { store } = renderSwitch('/editor/canvas_page/1?task=brand-kit');
      store.dispatch(setPreviewAsEditor(true));
      expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
      expect(
        screen.queryByRole('button', { name: 'Stop previewing' }),
      ).not.toBeInTheDocument();
    });

    it('keeps the switch in Build while the preview is on', () => {
      const store = makeStore();
      store.dispatch(setPreviewAsEditor(true));
      render(
        <AppWrapper store={store} location="/build" path="*">
          <ModeSwitch />
        </AppWrapper>,
      );
      expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
      expect(
        screen.queryByRole('button', { name: 'Stop previewing' }),
      ).not.toBeInTheDocument();
    });
  });
});
