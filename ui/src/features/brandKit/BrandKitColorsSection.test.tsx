import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { makeStore } from '@/app/store';
import BrandKitColorsSection from '@/features/brandKit/BrandKitColorsSection';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: (props: Record<string, unknown>) => <svg {...props} />,
}));

const mocks = vi.hoisted(() => ({ colors: [] as unknown[] }));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permission === 'folders',
}));

vi.mock('@/features/brandKit/hooks/useBrandKitColors', () => ({
  useBrandKitColors: () => ({
    colors: mocks.colors,
    errorMessage: null,
    isLoading: false,
  }),
}));

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const { url, method } = new Request(input, init);
      if (method === 'GET' && url.includes('usage/color/primary/details')) {
        const use = (component_uuid: string, component_id: string) => ({
          component_uuid,
          component_id,
          label: null,
          prop_name: 'color',
          ancestor_labels: [],
        });
        return jsonResponse({
          deletable: false,
          current: [
            {
              title: 'Services',
              type: 'canvas_page',
              bundle: 'canvas_page',
              id: '6',
              revision_id: '9',
              usages: [use('a', 'js.card'), use('b', 'js.hero')],
            },
          ],
          config: [
            {
              title: 'Default',
              type: 'page_variant',
              id: 'default',
              usages: [use('c', 'js.card')],
            },
          ],
        });
      }
      if (method === 'GET' && url.includes('config/component')) {
        return jsonResponse({
          'js.card': { id: 'js.card', name: 'Card' },
          'js.hero': { id: 'js.hero', name: 'Hero' },
        });
      }
      if (method === 'GET' && url.includes('config/folder')) {
        return jsonResponse({
          pocket: { name: 'Color Pocket', type: 'color', weight: 0, items: [] },
        });
      }
      if (method === 'GET') {
        return jsonResponse({});
      }
      throw new Error(`Unhandled request: ${method} ${url}`);
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  mocks.colors = [];
});

const renderSection = (location = '/') =>
  render(
    <Provider
      store={makeStore({
        configuration: {
          ...configurationInitialState,
          baseUrl: 'http://localhost/',
        },
      })}
    >
      <MemoryRouter initialEntries={[location]}>
        <Theme>
          <BrandKitColorsSection />
        </Theme>
      </MemoryRouter>
    </Provider>,
  );

const openFolderMenu = async () => {
  renderSection();
  const trigger = (
    await screen.findByText('Color Pocket')
  ).closest<HTMLElement>('[data-canvas-folder-name]')!;
  const menuTrigger = trigger.querySelector<HTMLElement>(
    '[aria-label="Open contextual menu"]',
  )!;
  menuTrigger.focus();
  fireEvent.keyDown(menuTrigger, { key: 'Enter' });
  await screen.findByTestId('canvas-brand-kit-colors-folder-add-color-button');
  return menuTrigger;
};

describe('BrandKitColorsSection folder menu', () => {
  it('keeps focus in the add color popover after the folder menu closes', async () => {
    await openFolderMenu();

    // The menu returns focus from a timer after it closes. Hold timers so the
    // invalid alpha is entered before that timer runs, as a fast user would.
    vi.useFakeTimers();
    fireEvent.click(
      screen.getByTestId('canvas-brand-kit-colors-folder-add-color-button'),
    );
    fireEvent.change(screen.getByTestId('canvas-color-name-input'), {
      target: { value: 'New Blue' },
    });
    const alpha = screen.getByLabelText('Alpha value');
    act(() => alpha.focus());
    fireEvent.change(alpha, { target: { value: '-0.5' } });
    act(() => vi.runAllTimers());

    expect(alpha).toHaveFocus();
    expect(alpha).toHaveValue(-0.5);
    expect(screen.getByTestId('canvas-color-save-button')).toBeDisabled();
  });

  it('still returns focus to the folder menu trigger on dismissal', async () => {
    const menuTrigger = await openFolderMenu();

    fireEvent.keyDown(
      screen.getByTestId('canvas-brand-kit-colors-folder-add-color-button'),
      { key: 'Escape' },
    );

    await vi.waitFor(() => expect(menuTrigger).toHaveFocus());
  });
});

const PRIMARY = {
  id: 'primary',
  name: 'Primary',
  cssVariable: '--primary',
  value: {
    colorSpace: 'srgb',
    components: [0, 0, 1],
    alpha: null,
    hex: '#0000ff',
  },
  weight: 0,
};

describe('BrandKitColorsSection color menu', () => {
  it('moves a color to a folder from its menu, with the keyboard', async () => {
    mocks.colors = [PRIMARY];
    renderSection();
    const trigger = await screen.findByRole('button', {
      name: 'Actions for Primary',
    });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    // Go, manage, then delete, each with an icon.
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Edit color…',
      "Where it's used",
      'Rename',
      'Move to folderNo folder',
      'Delete…',
    ]);
    const move = within(menu).getByRole('menuitem', {
      name: /Move to folder/,
    });
    move.focus();
    fireEvent.keyDown(move, { key: 'ArrowRight' });
    const folders = await screen.findAllByRole('menuitemradio');
    expect(folders.map((item) => item.textContent)).toEqual([
      'No folder',
      'Color Pocket',
    ]);
    expect(folders[0]).toHaveAttribute('aria-checked', 'true');
  });
});

describe('BrandKitColorsSection states', () => {
  it('says when a search matches nothing, and clears it', async () => {
    mocks.colors = [PRIMARY];
    renderSection();
    const search = await screen.findByRole('textbox', {
      name: 'Search colors',
    });
    fireEvent.change(search, { target: { value: 'teal' } });
    expect(screen.getByText('No colors match')).toBeInTheDocument();
    // The field's "×", then the message's button.
    const [, clear] = screen.getAllByRole('button', { name: 'Clear search' });
    fireEvent.click(clear);
    expect(search).toHaveValue('');
    expect(screen.getByTestId('canvas-color-row-Primary')).toBeInTheDocument();
  });
});

describe('BrandKitColorsSection color usage', () => {
  it('says how many components use a color, and lists where in a sheet', async () => {
    mocks.colors = [PRIMARY];
    renderSection();
    fireEvent.click(await screen.findByText('Used in 2 components'));
    const sheet = await screen.findByRole('dialog', {
      name: 'Where Primary is used',
    });
    expect(sheet).toHaveTextContent(/Used in 2 components(?!\.)/);
    expect(
      within(sheet).getByRole('group', { name: 'Card' }),
    ).toHaveTextContent(/1 page · 1 page template.*Services.*Default/);
    expect(
      within(sheet).getByRole('group', { name: 'Hero' }),
    ).toHaveTextContent(/1 page.*Services/);
    // The row's edit popover stays closed.
    expect(screen.queryByTestId('canvas-color-save-button')).toBeNull();
  });

  it('lights up the row of the color a link points at', async () => {
    mocks.colors = [PRIMARY];
    renderSection(`/build/brand-kit?color=${PRIMARY.id}`);
    expect(
      await screen.findByTestId('canvas-color-row-Primary'),
    ).toHaveAttribute('data-pointed-at', 'true');
    await vi.waitFor(
      () =>
        expect(
          screen.getByTestId('canvas-color-row-Primary'),
        ).not.toHaveAttribute('data-pointed-at'),
      { timeout: 2000 },
    );
  });
});
