import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  CodeComponentCrumb,
  CodeComponentEditorActions,
  CodeComponentItemPage,
  CodeComponentsSection,
} from '@/features/build/sections/components';
import { setReturnTo } from '@/features/ui/uiSlice';

import type { ComponentUsageResult } from '@/features/build/useComponentUsages';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fcanvas

const mocks = vi.hoisted(() => ({
  usages: {} as Record<string, unknown>,
  usageRequests: [] as string[][],
  changes: {} as Record<string, unknown>,
  // Whether the code components fail to load.
  codeComponentsFail: false,
  // Whether the code components are still loading.
  codeComponentsLoading: false,
  refetch: vi.fn(),
  // Whether the usage of a component fails to load.
  usageFail: false,
  refetchUsage: vi.fn(),
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => true,
  hasPermissions: () => true,
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => '1',
}));

const codeComponent = (
  machineName: string,
  name: string,
  status: boolean,
  extra: Record<string, unknown> = {},
) => ({
  machineName,
  name,
  status,
  props: {},
  slots: {},
  required: [],
  dataDependencies: {},
  ...extra,
});

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetCodeComponentsQuery: (() => ({
    refetch: mocks.refetch,
    data:
      mocks.codeComponentsFail || mocks.codeComponentsLoading
        ? undefined
        : {
            paragraph: codeComponent('paragraph', 'Paragraph', true, {
              props: {
                text: {
                  title: 'Text',
                  type: 'string',
                  examples: ['Hello'],
                },
                variant: {
                  title: 'Variant',
                  type: 'string',
                  enum: ['body', 'eyebrow'],
                },
              },
              required: ['text'],
            }),
            card: codeComponent('card', 'Card', true),
            draft: codeComponent('draft', 'Pricing table', false, {
              links: { 'delete-form': '/delete' },
            }),
            // Removed from the Library while pages still use it.
            retired: codeComponent('retired', 'Retired banner', false),
            remote: codeComponent('remote', 'Remote', true, {
              type: 'external',
            }),
          },
    isLoading: mocks.codeComponentsLoading,
    isError: mocks.codeComponentsFail,
  })) as never,
  useGetComponentsQuery: (() => ({
    data: {
      'js.paragraph': { id: 'js.paragraph', hiddenInEditMode: null },
      'js.card': { id: 'js.card', hiddenInEditMode: true },
    },
  })) as never,
  useGetFoldersQuery: (() => ({
    data: {
      folders: {
        other: {
          id: 'other',
          name: 'Other',
          type: 'component',
          items: ['js.paragraph', 'js.card'],
          hiddenInEditMode: null,
        },
      },
      componentIndexedFolders: {},
    },
  })) as never,
  useGetComponentUsageDetailsQuery: ((id: string) => ({
    data: mocks.usageFail ? undefined : mocks.usages[id],
    isFetching: false,
    isError: mocks.usageFail,
    refetch: mocks.refetchUsage,
  })) as never,
}));

vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({ data: mocks.changes }),
}));

vi.mock('@/features/build/useComponentUsages', () => ({
  useComponentUsages: (ids: string[]) => {
    mocks.usageRequests.push(ids);
    return Object.fromEntries(
      ids.map((id): [string, ComponentUsageResult] => [
        id,
        { status: 'done', usage: (mocks.usages[id] ?? null) as never },
      ]),
    );
  },
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const store = makeStore();
  store.dispatch(
    setReturnTo({ path: '/editor/canvas_page/6', label: 'Services' }),
  );
  const withLocation = (element: React.ReactNode) => (
    <>
      {element}
      <Location />
    </>
  );
  const router = createMemoryRouter(
    [
      {
        path: '/build/components',
        element: withLocation(<CodeComponentsSection />),
      },
      {
        path: '/build/components/:itemId',
        element: withLocation(
          <>
            <CodeComponentCrumb />
            <CodeComponentItemPage />
          </>,
        ),
      },
      {
        path: '/code-editor/component/:codeComponentId',
        element: withLocation(
          <>
            <CodeComponentCrumb />
            <CodeComponentEditorActions />
          </>,
        ),
      },
      { path: '*', element: <Location /> },
    ],
    { initialEntries: [location] },
  );
  render(
    <Provider store={store}>
      <Theme>
        <RouterProvider router={router} />
      </Theme>
    </Provider>,
  );
  return store;
};

const location = () =>
  decodeURIComponent(screen.getByTestId('location').textContent ?? '');

const rowNames = () =>
  screen
    .getAllByRole('row')
    .map((row) => row.getAttribute('aria-label'))
    .filter(Boolean);

describe('CodeComponentsSection', () => {
  beforeEach(() => {
    mocks.usageRequests = [];
    mocks.changes = {};
    mocks.usages = {
      'js.paragraph': {
        content: [
          { id: '6', type: 'canvas_page', title: 'Services' },
          { id: '5', type: 'canvas_page', title: 'Home' },
        ],
        pattern: [{ id: 'about', title: 'About layout' }],
      },
      'js.card': { content: [{ id: '5', type: 'canvas_page', title: 'Home' }] },
      'js.retired': {
        content: [{ id: '6', type: 'canvas_page', title: 'Services' }],
      },
    };
  });

  it('lists code components with their folder, Library, usage, Edit visibility and changes', () => {
    mocks.changes = {
      a: {
        entity_type: 'js_component',
        entity_id: 'draft',
        owner: { id: 1, name: 'Lauri' },
        updated: Date.now() / 1000,
      },
    };
    renderAt('/build/components');
    // The table is named, and rows say how to use them.
    expect(
      screen.getByRole('table', { name: 'Code components' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: 'Card' }),
    ).toHaveAccessibleDescription(
      'Press Enter to open, or Shift+F10 for more actions.',
    );

    // Components from a headless frontend are left out.
    expect(rowNames()).toEqual([
      'Card',
      'Paragraph',
      'Pricing table',
      'Retired banner',
    ]);
    const paragraph = within(screen.getByRole('row', { name: 'Paragraph' }));
    expect(paragraph.getByText('Other')).toBeInTheDocument();
    expect(paragraph.getByText('In Library')).toBeInTheDocument();
    expect(paragraph.getByText('2 pages · 1 pattern')).toBeInTheDocument();
    expect(paragraph.getByText('Published')).toBeInTheDocument();
    expect(
      paragraph.getByRole('switch', { name: 'Show Paragraph in Edit' }),
    ).toBeChecked();
    const card = within(screen.getByRole('row', { name: 'Card' }));
    expect(card.getByText('Hidden')).toBeInTheDocument();
    const draft = within(screen.getByRole('row', { name: 'Pricing table' }));
    expect(draft.getByText('Code only')).toBeInTheDocument();
    expect(draft.getByText('Draft')).toBeInTheDocument();
    expect(draft.getByText(/^You · /)).toBeInTheDocument();
    expect(draft.getAllByText('—')).not.toHaveLength(0);
    // Never in the Library: not used, and the dash says so.
    expect(
      draft.getByText('Never in the Library, so not used.'),
    ).toBeInTheDocument();
    // Code only: editors aren't offered it, and the dash says why.
    expect(draft.queryByRole('switch')).not.toBeInTheDocument();
    expect(draft.getByText('Add it to the Library first.')).toBeInTheDocument();
    // A component removed from the Library keeps its usage.
    const retired = within(screen.getByRole('row', { name: 'Retired banner' }));
    expect(retired.getByText('Code only')).toBeInTheDocument();
    expect(retired.getByText('1 page')).toBeInTheDocument();
    // A component nothing may use has no usage to ask for.
    expect(mocks.usageRequests.at(-1)).toEqual([
      'js.card',
      'js.paragraph',
      'js.retired',
    ]);
  });

  it('opens the item page on a row click', () => {
    renderAt('/build/components');

    fireEvent.click(screen.getByText('Paragraph'));
    expect(location()).toBe('/build/components/paragraph');
  });

  it('opens the editor with ⌘-click', () => {
    renderAt('/build/components');

    fireEvent.click(screen.getByText('Card'), { metaKey: true });
    expect(location()).toBe('/code-editor/component/card');
  });

  it('opens the editor with the row\'s "Edit" button, keeping the page Build was entered from', () => {
    renderAt('/build/components?from=/editor/canvas_page/6&on=all');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Card' }));
    expect(location()).toBe(
      '/code-editor/component/card?from=/editor/canvas_page/6',
    );
  });

  it('narrows to the components the page uses, until "Show all"', () => {
    renderAt('/build/components?from=/editor/canvas_page/6');

    expect(
      screen.getByRole('button', { name: 'On Services 2' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(rowNames()).toEqual(['Paragraph', 'Retired banner']);
    expect(
      screen.getByText("2 more components aren't on Services."),
    ).toBeInTheDocument();
    // The chip counts what it shows: the toolbar doesn't say "2 of 4" too.
    expect(screen.queryByText('2 of 4')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
    expect(rowNames()).toEqual([
      'Card',
      'Paragraph',
      'Pricing table',
      'Retired banner',
    ]);
    expect(location()).toContain('on=all');
  });

  it('offers Delete only when the server allows it, and says why not', async () => {
    renderAt('/build/components');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Pricing table' }),
    );
    let menu = within(screen.getByRole('menu'));
    expect(menu.getByRole('menuitem', { name: 'Delete…' })).not.toHaveAttribute(
      'aria-disabled',
    );
    await userEvent.keyboard('{Escape}');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Paragraph' }),
    );
    menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Edit code',
      "Where it's used2 pages · 1 pattern",
      'Rename…',
      'Move to folderOther',
      'Remove from Library…',
      'Delete…',
    ]);
    // Delete stays reachable, to say why it is unavailable.
    const remove = menu.getByRole('menuitem', { name: 'Delete…' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    // Where it is used, once known.
    expect(remove).toHaveAccessibleDescription(
      'Used on 2 pages and 1 pattern. Remove it there first.',
    );
    // Choosing it does nothing.
    await userEvent.click(remove);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(location()).toBe('/build/components');
  });

  it("shows where a component is used from its row's menu, and gives focus back to the menu's button", async () => {
    renderAt('/build/components');
    const more = screen.getByRole('button', { name: 'More for Paragraph' });
    await userEvent.click(more);
    await userEvent.click(
      screen.getByRole('menuitem', { name: /Where it's used/ }),
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Paragraph');
    expect(location()).toBe('/build/components');
    expect(
      within(screen.getByRole('dialog')).getByRole('link', {
        name: 'Overview',
      }),
    ).toHaveAttribute('href', '/build/components/paragraph');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it('loads where a component is used again from the sheet, after an error', async () => {
    mocks.usageFail = true;
    try {
      renderAt('/build/components');
      await userEvent.click(
        screen.getByRole('button', { name: 'More for Paragraph' }),
      );
      await userEvent.click(
        screen.getByRole('menuitem', { name: /Where it's used/ }),
      );
      const sheet = within(screen.getByRole('dialog'));
      mocks.refetchUsage.mockClear();
      expect(sheet.getByRole('alert')).toHaveTextContent(
        "Couldn't load where it's used.",
      );
      await userEvent.click(sheet.getByRole('button', { name: 'Try again' }));
      expect(mocks.refetchUsage).toHaveBeenCalled();
    } finally {
      mocks.usageFail = false;
    }
  });

  it('makes one row a tab stop, moves between rows with the arrow keys, and opens the menu with Shift+F10', async () => {
    renderAt('/build/components');
    const row = (name: string) => screen.getByRole('row', { name });
    expect(row('Card')).toHaveAttribute('tabindex', '0');
    expect(row('Paragraph')).toHaveAttribute('tabindex', '-1');
    // Only the tab stop row's controls are tab stops.
    expect(
      within(row('Paragraph')).getByRole('button', {
        name: 'More for Paragraph',
      }),
    ).toHaveAttribute('tabindex', '-1');
    expect(
      within(row('Card')).getByRole('button', { name: 'More for Card' }),
    ).not.toHaveAttribute('tabindex');

    row('Card').focus();
    fireEvent.keyDown(row('Card'), { key: 'ArrowDown' });
    expect(row('Paragraph')).toHaveFocus();
    expect(row('Paragraph')).toHaveAttribute('tabindex', '0');
    expect(row('Card')).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(row('Paragraph'), { key: 'End' });
    expect(row('Retired banner')).toHaveFocus();
    fireEvent.keyDown(row('Retired banner'), { key: 'Home' });
    expect(row('Card')).toHaveFocus();

    fireEvent.keyDown(row('Card'), { key: 'F10', shiftKey: true });
    expect(await screen.findByRole('menu')).toBeInTheDocument();
  });

  it('keeps the header, the toolbar and the columns while loading', () => {
    mocks.codeComponentsLoading = true;
    try {
      renderAt('/build/components');
      expect(
        screen.getByTestId('canvas-build-new-code-component-button'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', { name: 'Search code components' }),
      ).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Unpublished only' }),
      ).toBeDisabled();
      // Selects look disabled too, not only act it.
      expect(screen.getByRole('combobox', { name: 'Show' })).toBeDisabled();
      const table = screen.getByRole('table');
      expect(table.closest('[aria-busy="true"]')).not.toBeNull();
      expect(
        within(table).getByRole('columnheader', { name: 'Used on' }),
      ).toBeInTheDocument();
      // The header row, then the skeleton rows.
      expect(within(table).getAllByRole('row')).toHaveLength(7);
    } finally {
      mocks.codeComponentsLoading = false;
    }
  });

  it('keeps the header on a load error, and tries again', () => {
    mocks.codeComponentsFail = true;
    try {
      renderAt('/build/components');
      expect(
        screen.getByRole('heading', { name: 'Code components', level: 1 }),
      ).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        "Couldn't load code components.",
      );
      expect(
        screen.queryByTestId('canvas-build-new-code-component-button'),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(mocks.refetch).toHaveBeenCalled();
    } finally {
      mocks.codeComponentsFail = false;
    }
  });

  it('keeps search and filters in the query string', () => {
    renderAt('/build/components?show=code');

    expect(rowNames()).toEqual(['Pricing table', 'Retired banner']);
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search code components' }),
      {
        target: { value: 'zzz' },
      },
    );
    expect(location()).toContain('q=zzz');
    expect(screen.getByText('No code components match')).toBeInTheDocument();

    // The filter in use names its value; the count says how many show.
    expect(screen.getByRole('combobox', { name: 'Show' })).toHaveTextContent(
      'Show: Code only',
    );
    expect(
      within(screen.getByRole('group', { name: 'Filters' })).getByRole(
        'status',
      ),
    ).toHaveTextContent('0 of 4');

    // "Clear filters" clears the search and every filter at once.
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(location()).not.toContain('q=');
    expect(location()).not.toContain('show=');
    expect(rowNames()).toHaveLength(4);
    expect(screen.queryByText(/ of 4$/)).not.toBeInTheDocument();
  });

  it('names the way out when only the search matches nothing', () => {
    renderAt('/build/components?q=zzz');
    const table = within(screen.getByRole('table'));
    expect(
      table.getByText('Check the spelling, or try another name.'),
    ).toBeInTheDocument();
    fireEvent.click(table.getByRole('button', { name: 'Clear search' }));
    expect(location()).not.toContain('q=');
    expect(rowNames()).toHaveLength(4);
  });

  it('clears the search with its button or Escape', () => {
    renderAt('/build/components?q=card');
    const search = screen.getByRole('textbox', {
      name: 'Search code components',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(location()).not.toContain('q=');
    expect(search).toHaveFocus();

    fireEvent.change(search, { target: { value: 'card' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(
      screen.queryByRole('button', { name: 'Clear search' }),
    ).not.toBeInTheDocument();
  });
});

describe('CodeComponentCrumb', () => {
  it("offers the component's actions next to its name in the code editor", async () => {
    renderAt('/code-editor/component/paragraph');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Paragraph' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Overview',
      "Where it's used2 pages · 1 pattern",
      'Rename…',
      'Move to folderOther',
      'Remove from Library…',
      'Delete…',
    ]);
    expect(menu.getByRole('menuitem', { name: 'Delete…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.click(menu.getByRole('menuitem', { name: 'Overview' }));
    expect(location()).toBe('/build/components/paragraph');
  });

  it('switches to the other code components in their editors', () => {
    renderAt('/code-editor/component/paragraph');

    fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
    const list = within(
      screen.getByRole('listbox', { name: 'Code components' }),
    );
    expect(
      list.getByRole('option', { name: 'Paragraph', current: true }),
    ).toBeInTheDocument();
    fireEvent.click(list.getByRole('option', { name: 'Card' }));
    expect(location()).toBe('/code-editor/component/card');
  });
});

describe('CodeComponentItemPage', () => {
  it('shows where it is used, grouped, its props and its facts', () => {
    mocks.usages = {
      'js.paragraph': {
        content: [
          {
            id: '6',
            type: 'canvas_page',
            title: 'Services',
            path: '/services',
            changed: Math.floor(Date.now() / 1000) - 2 * 86400,
          },
        ],
        pattern: [{ id: 'about', title: 'About layout' }],
      },
    };
    renderAt('/build/components/paragraph?from=/editor/canvas_page/6');

    expect(
      screen.getByRole('heading', { name: 'Paragraph', level: 1 }),
    ).toBeInTheDocument();
    const usage = within(screen.getByTestId('canvas-build-item-usage'));
    expect(usage.getByText('1 page · 1 pattern')).toBeInTheDocument();
    // Pages open in Edit; Build's items keep the page Build was entered from.
    expect(
      within(usage.getByRole('group', { name: 'Pages' })).getByRole('link', {
        name: 'Open Services in Edit',
      }),
    ).toHaveAttribute('href', '/editor/canvas_page/6');
    // A page shows where it is and when it was edited, as titles repeat.
    const pages = within(usage.getByRole('group', { name: 'Pages' }));
    expect(pages.getByText('/services')).toBeInTheDocument();
    expect(pages.getByText('Edited 2d ago')).toBeInTheDocument();
    expect(
      within(usage.getByRole('group', { name: 'Patterns' })).getByRole('link'),
    ).toHaveAttribute(
      'href',
      '/build/patterns/about?from=%2Feditor%2Fcanvas_page%2F6',
    );
    const props = within(screen.getByRole('region', { name: 'Props' }));
    expect(props.getByText('List: body, eyebrow')).toBeInTheDocument();
    expect(props.getByText('Hello')).toBeInTheDocument();
    // One of two props is required: that one says so.
    expect(props.getAllByText('Required')).toHaveLength(1);
    const details = within(screen.getByRole('region', { name: 'Details' }));
    expect(details.getByText('In Library')).toBeInTheDocument();
    expect(
      details.getByText('Editors can place it on pages.'),
    ).toBeInTheDocument();
    expect(
      details.getByText('By default, editors find it in Add.'),
    ).toBeInTheDocument();
    expect(details.getByText('Published')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeChecked();
    // Only the header shows the machine name.
    expect(details.queryByText('paragraph')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy machine name' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit code' }));
    expect(location()).toBe(
      '/code-editor/component/paragraph?from=/editor/canvas_page/6',
    );
  });

  it('shows where a component removed from the Library is still used', () => {
    mocks.usages = {
      'js.retired': {
        content: [{ id: '6', type: 'canvas_page', title: 'Services' }],
      },
    };
    renderAt('/build/components/retired');

    const usage = within(screen.getByTestId('canvas-build-item-usage'));
    expect(usage.getByText(/^Not in the Library\./)).toBeInTheDocument();
    // Code only: no Shown in Edit, and the Library fact offers to add it.
    const details = within(screen.getByRole('region', { name: 'Details' }));
    expect(details.queryByText('Shown in Edit')).not.toBeInTheDocument();
    expect(
      details.getByRole('button', { name: 'Add to Library…' }),
    ).toBeInTheDocument();
    expect(
      within(usage.getByRole('group', { name: 'Pages' })).getByRole('link'),
    ).toHaveAttribute('href', '/editor/canvas_page/6');
  });

  it('says when the component no longer exists', () => {
    renderAt('/build/components/gone');
    expect(
      screen.getByText("Couldn't find this code component"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Back to Code components' }),
    ).toHaveAttribute('href', '/build/components');
    // The breadcrumb says so too, with no switcher for an item that isn't.
    expect(screen.queryByTestId('canvas-build-item-crumb')).toBeNull();
    expect(
      screen
        .getAllByText('Not found')
        .some((crumb) => crumb.getAttribute('aria-current') === 'page'),
    ).toBe(true);
  });

  it('says when it is not used yet, and loads its usage again after an error', () => {
    renderAt('/build/components/card');
    const usage = within(screen.getByTestId('canvas-build-item-usage'));
    expect(usage.getByText('Not used yet')).toBeInTheDocument();
    expect(
      usage.getByText('No saved page, template or pattern uses it.'),
    ).toBeInTheDocument();

    mocks.usageFail = true;
    try {
      renderAt('/build/components/card');
      const failed = within(
        screen.getAllByTestId('canvas-build-item-usage').at(-1)!,
      );
      expect(
        failed.getByText("Couldn't load where it's used."),
      ).toBeInTheDocument();
      fireEvent.click(failed.getByRole('button', { name: 'Try again' }));
      expect(mocks.refetchUsage).toHaveBeenCalled();
    } finally {
      mocks.usageFail = false;
    }
  });

  it('tells a load error from a missing component, and tries again', () => {
    mocks.codeComponentsFail = true;
    try {
      renderAt('/build/components/card');
      expect(screen.queryByText(/couldn't find/)).not.toBeInTheDocument();
      expect(
        screen.getByText("Couldn't load code components."),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(mocks.refetch).toHaveBeenCalled();
    } finally {
      mocks.codeComponentsFail = false;
    }
  });
});
