import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import { UnpublishedChangesSection } from '@/features/build/sections/changes';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fcanvas

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/global-css.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => '1',
}));

const now = Math.floor(Date.now() / 1000);
const change = (
  entity_type: string,
  entity_id: string,
  label: string,
  updated: number,
  owner = { id: 1, name: 'admin' },
) => ({
  owner: { ...owner, avatar: null, uri: '' },
  entity_type,
  entity_id,
  label,
  updated,
  langcode: 'en',
  data_hash: '',
});

// The sections the user may use: all but those listed.
const denied = vi.hoisted(() => new Set<string>());
vi.mock('@/features/build/shell/buildSections', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBuildSectionAccess: () => (id: string) => !denied.has(id),
}));

const pending = vi.hoisted(() => ({ isEmpty: false }));
vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({
    data: pending.isEmpty
      ? {}
      : {
          'canvas_page:6:en': change('canvas_page', '6', 'Services', now - 10),
          'js_component:card:en': change(
            'js_component',
            'card',
            'Card',
            now - 60,
          ),
          'asset_library:global:en': change(
            'asset_library',
            'global',
            'Global',
            now - 30,
            { id: 2, name: 'Ana K.' },
          ),
          'content_template:node.article.full:en': change(
            'content_template',
            'node.article.full',
            'Article · Full content',
            now - 7200,
          ),
          'page_region:stark.header:en': change(
            'page_region',
            'stark.header',
            'Header',
            now - 9000,
          ),
        },
    isLoading: false,
  }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const router = createMemoryRouter(
    [
      {
        path: '/build/changes',
        element: (
          <>
            <UnpublishedChangesSection />
            <Location />
          </>
        ),
      },
      { path: '*', element: <Location /> },
    ],
    { initialEntries: [location] },
  );
  render(
    <Provider store={makeStore()}>
      <Theme>
        <RouterProvider router={router} />
      </Theme>
    </Provider>,
  );
};

const location = () => screen.getByTestId('location').textContent;
// Each row's name and kind (its label), then who changed it and when.
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map(
      (row) =>
        `${row.getAttribute('aria-label')} | ${within(row).getAllByRole('cell')[1].textContent}`,
    );

describe('UnpublishedChangesSection', () => {
  afterEach(() => {
    denied.clear();
    pending.isEmpty = false;
  });

  it("lists the changes to Build's items, most recent first, by kind, author and time", () => {
    renderAt('/build/changes');
    expect(rows()).toEqual([
      'Global CSS · Stylesheet | Ana K. · 1m ago',
      'Card · Code component | You · 1m ago',
      'Article · Full content · Content template | You · 2h ago',
      'Header · Page region | You · 3h ago',
    ]);
    // The review button counts the page's change too.
    expect(screen.getByText(/Review 5 changes/)).toBeInTheDocument();
  });

  it('opens a row on its item page, keeping the page Build was entered from', () => {
    renderAt('/build/changes?from=%2Feditor%2Fcanvas_page%2F6');
    fireEvent.click(screen.getByRole('row', { name: 'Card · Code component' }));
    expect(location()).toBe(
      '/build/components/card?from=%2Feditor%2Fcanvas_page%2F6',
    );
  });

  it("opens an item's editor or overview from its menu, and gives rows that lead nowhere no menu", async () => {
    renderAt('/build/changes');
    const user = userEvent.setup();
    expect(
      within(
        screen.getByRole('row', { name: 'Header · Page region' }),
      ).queryByRole('button', { name: /More for/ }),
    ).toBeNull();
    await user.click(
      screen.getByRole('button', {
        name: 'More for Article · Full content · Content template',
      }),
    );
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Overview', 'Edit layout']);
    await user.click(screen.getByRole('menuitem', { name: 'Edit layout' }));
    expect(location()).toBe('/template/node/article/full');
  });

  it('leads nowhere from changes in sections the user may not use, or that have no page, and does not offer those rows as controls', () => {
    denied.add('global-css');
    renderAt('/build/changes');
    for (const name of ['Global CSS · Stylesheet', 'Header · Page region']) {
      const row = screen.getByRole('row', { name });
      expect(row).not.toHaveAttribute('tabindex');
      expect(
        within(row).queryByRole('button', { name: /More for/ }),
      ).toBeNull();
      fireEvent.click(row);
      expect(location()).toBe('/build/changes');
    }
    expect(
      screen.getByRole('row', { name: 'Card · Code component' }),
    ).toHaveAttribute('tabindex', '0');
  });

  it('does not point to a review button that has nothing to review', () => {
    pending.isEmpty = true;
    renderAt('/build/changes');
    expect(screen.queryByText(/Review 0 changes/)).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Everything is published' }),
    ).toBeInTheDocument();
  });
});
