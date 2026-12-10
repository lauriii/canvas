import { useState } from 'react';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  countComponents,
  PatternCrumb,
  PatternEditorActions,
  PatternItemPage,
  PatternsSection,
} from '@/features/build/sections/patterns';
import DeletePatternDialog from '@/features/pattern/DeletePatternDialog';
import {
  selectDialogOpen,
  setDialogWithDataOpen,
} from '@/features/ui/dialogSlice';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fcanvas

const mocks = vi.hoisted(() => ({
  setHidden: vi.fn(),
  // Permissions the user lacks.
  denied: [] as string[],
  deletePattern: vi.fn(),
  changes: {} as Record<string, unknown>,
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => !mocks.denied.includes(permission),
  hasPermissions: () => true,
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => '1',
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({ urlForPatternEditor: (id: string) => `/pattern/${id}` }),
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

const node = (
  uuid: string,
  type: string,
  slots: Array<[string, ComponentNode[]]> = [],
) =>
  ({
    uuid,
    type: `${type}@abc`,
    nodeType: 'component',
    slots: slots.map(([name, components]) => ({
      id: `${uuid}/${name}`,
      name,
      nodeType: 'slot',
      components,
    })),
  }) as ComponentNode;

const patterns = {
  about: {
    id: 'about',
    name: 'About layout',
    hiddenInEditMode: null,
    layoutModel: {
      layout: [
        node('a', 'sdc.grid', [
          ['column_one', [node('b', 'js.card'), node('c', 'js.heading')]],
        ]),
      ],
      model: {},
    },
  },
  hero: {
    id: 'hero',
    name: 'Hero banner',
    hiddenInEditMode: true,
    layoutModel: { layout: [node('d', 'js.hero')], model: {} },
  },
};

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => ({
    data: patterns,
    isLoading: false,
    isFetching: false,
  }),
  useSetPatternHiddenInEditModeMutation: () => [
    (args: unknown) => {
      mocks.setHidden(args);
      return { unwrap: () => Promise.resolve() };
    },
  ],
  // Deleting succeeds at once.
  useDeletePatternMutation: () => {
    const [isSuccess, setIsSuccess] = useState(false);
    return [
      (id: string) => {
        mocks.deletePattern(id);
        setIsSuccess(true);
      },
      {
        isLoading: false,
        isSuccess,
        isError: false,
        reset: () => setIsSuccess(false),
      },
    ];
  },
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: (() => ({
    data: {
      'sdc.grid': { id: 'sdc.grid', name: 'Grid' },
      'js.card': { id: 'js.card', name: 'Card' },
    },
  })) as never,
  useGetFoldersQuery: (() => ({
    data: {
      folders: {
        layouts: {
          id: 'layouts',
          name: 'Layouts',
          type: 'pattern',
          items: ['about'],
          hiddenInEditMode: null,
        },
        heroes: {
          id: 'heroes',
          name: 'Heroes',
          type: 'pattern',
          items: [],
          hiddenInEditMode: true,
        },
      },
      componentIndexedFolders: {},
    },
    isLoading: false,
  })) as never,
}));

vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({ data: mocks.changes }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const store = makeStore();
  const withLocation = (element: React.ReactNode) => (
    <>
      {element}
      <DeletePatternDialog />
      <Location />
    </>
  );
  const router = createMemoryRouter(
    [
      {
        path: '/build/patterns',
        element: withLocation(<PatternsSection />),
      },
      {
        path: '/build/patterns/:itemId',
        element: withLocation(
          <>
            <PatternCrumb />
            <PatternItemPage />
          </>,
        ),
      },
      {
        path: '/pattern/:patternId',
        element: withLocation(
          <>
            <PatternCrumb />
            <PatternEditorActions />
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

beforeEach(() => {
  mocks.denied = [];
});

const location = () =>
  decodeURIComponent(screen.getByTestId('location').textContent ?? '');

describe('countComponents', () => {
  it('counts the components in slots too', () => {
    expect(countComponents(patterns.about.layoutModel.layout)).toBe(3);
  });
});

describe('PatternsSection', () => {
  beforeEach(() => {
    mocks.setHidden.mockClear();
    mocks.changes = {};
  });

  it('lists patterns with their folder, components, Edit visibility and changes', () => {
    mocks.changes = {
      a: {
        entity_type: 'pattern',
        entity_id: 'hero',
        owner: { id: 1, name: 'Admin' },
        updated: Date.now() / 1000,
      },
    };
    renderAt('/build/patterns');

    const about = within(screen.getByRole('row', { name: 'About layout' }));
    expect(about.getByText('Layouts')).toBeInTheDocument();
    expect(about.getByText('3 components')).toBeInTheDocument();
    expect(
      about.getByRole('switch', { name: 'Show About layout in Edit' }),
    ).toBeChecked();
    expect(about.getByRole('switch')).toHaveAccessibleDescription('by default');
    expect(about.getByText('by default')).toBeInTheDocument();
    expect(about.getByText('Published')).toBeInTheDocument();

    const hero = within(screen.getByRole('row', { name: 'Hero banner' }));
    // No folder: a dash that says why.
    expect(hero.getByText('Not in a folder.')).toBeInTheDocument();
    expect(hero.getByText('1 component')).toBeInTheDocument();
    expect(hero.getByRole('switch')).not.toBeChecked();
    expect(hero.getByText('Draft')).toBeInTheDocument();
    // No usage: pages keep their own copy.
    expect(
      screen.queryByRole('columnheader', { name: 'Used on' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/right-click a component, then choose Create pattern/),
    ).toBeInTheDocument();
  });

  it('shows or hides a pattern in Edit with the switch, without opening it', () => {
    renderAt('/build/patterns');
    fireEvent.click(
      within(screen.getByRole('row', { name: 'Hero banner' })).getByRole(
        'switch',
      ),
    );
    // Showing it again clears its own setting, as nothing hides it otherwise.
    expect(mocks.setHidden).toHaveBeenCalledWith({ id: 'hero', hidden: null });
    expect(location()).toBe('/build/patterns');
  });

  it('opens the item page from the row, and the editor from "Edit"', () => {
    renderAt('/build/patterns?from=/editor/canvas_page/6');
    fireEvent.click(screen.getByText('About layout'));
    expect(location()).toBe('/build/patterns/about?from=/editor/canvas_page/6');
  });

  it("offers the pattern's actions in its row menu", async () => {
    const store = renderAt('/build/patterns?from=/editor/canvas_page/6');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for About layout' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Edit layout', 'Rename…', 'Move to folderLayouts', 'Delete…']);

    // Move to folder is a submenu of the folders, the current one checked.
    await userEvent.click(
      menu.getByRole('menuitem', { name: /Move to folder/ }),
    );
    expect(
      screen.getByRole('menuitemradio', { name: 'Layouts', checked: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitemradio', { name: 'Heroes', checked: false }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{ArrowLeft}');

    await userEvent.click(menu.getByRole('menuitem', { name: 'Delete…' }));
    expect(selectDialogOpen(store.getState()).deletePatternConfirm.open).toBe(
      true,
    );
  });

  it('filters by folder in the query string', () => {
    renderAt('/build/patterns?folder=layouts');
    expect(
      screen.queryByRole('row', { name: 'Hero banner' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: 'About layout' }),
    ).toBeInTheDocument();
    // Set, the filter shows, though one folder leaves nothing to choose.
    expect(screen.getByRole('combobox', { name: 'Folder' })).toHaveTextContent(
      'Folder: Layouts',
    );
  });

  it('has no folder filter while the patterns are in one folder or none', () => {
    renderAt('/build/patterns');
    expect(
      screen.queryByRole('combobox', { name: 'Folder' }),
    ).not.toBeInTheDocument();
  });
});

describe('PatternItemPage', () => {
  it('outlines its components, linking code components to their pages', () => {
    renderAt('/build/patterns/about?from=/editor/canvas_page/6');

    expect(
      screen.getByRole('heading', { name: 'About layout', level: 1 }),
    ).toBeInTheDocument();
    const contains = within(screen.getByTestId('canvas-build-item-contains'));
    expect(contains.getByText('Grid')).toBeInTheDocument();
    expect(contains.getByText('column_one')).toBeInTheDocument();
    expect(contains.getByRole('link', { name: 'Open Card' })).toHaveAttribute(
      'href',
      '/build/components/card?from=%2Feditor%2Fcanvas_page%2F6',
    );
    // A component the Library doesn't list keeps its id.
    expect(
      contains.getByRole('link', { name: 'Open js.heading' }),
    ).toBeInTheDocument();
    expect(
      contains.getByText(
        "Changes apply where it's added next. Pages keep their own copy.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('By default, editors find it in Add.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
    expect(location()).toBe('/pattern/about?from=/editor/canvas_page/6');
  });

  it('offers the folders in its Details select as its "⋯" submenu does, "No folder" first', async () => {
    renderAt('/build/patterns/about');
    const folder = screen.getByRole('combobox', { name: 'Folder' });
    expect(folder).toHaveTextContent('Layouts');
    await userEvent.click(folder);
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['No folder', 'Heroes', 'Layouts']);
  });

  it('names code components without a link for users who may not use Code components', () => {
    mocks.denied = ['codeComponents'];
    renderAt('/build/patterns/about');
    const contains = within(screen.getByTestId('canvas-build-item-contains'));
    expect(contains.getByText('Card')).toBeInTheDocument();
    expect(contains.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says when the pattern no longer exists', () => {
    renderAt('/build/patterns/gone');
    expect(screen.getByText("Couldn't find this pattern")).toBeInTheDocument();
  });
});

describe('PatternCrumb', () => {
  it('offers the actions next to its name in the editor, Overview first', async () => {
    renderAt('/pattern/about?from=/editor/canvas_page/6');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for About layout' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Overview', 'Rename…', 'Move to folderLayouts', 'Delete…']);

    await userEvent.click(menu.getByRole('menuitem', { name: 'Overview' }));
    expect(location()).toBe('/build/patterns/about?from=/editor/canvas_page/6');
  });

  it('switches to the other item pages from an item page, by folder', () => {
    renderAt('/build/patterns/about');
    // The item page offers the actions in its header, not next to the crumb.
    expect(
      screen.getAllByRole('button', { name: 'More for About layout' }),
    ).toHaveLength(1);
    // The crumb says what it does.
    expect(
      screen.getByRole('button', { name: 'About layout, switch pattern' }),
    ).toBe(screen.getByTestId('canvas-build-item-crumb'));

    fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
    const list = within(screen.getByRole('listbox', { name: 'Patterns' }));
    expect(
      within(list.getByRole('group', { name: 'Layouts' })).getByRole('option', {
        name: 'About layout',
        current: true,
      }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(list.getByRole('group', { name: 'No folder' })).getByRole(
        'option',
        { name: 'Hero banner' },
      ),
    );
    expect(location()).toBe('/build/patterns/hero');
  });

  it('names the only pattern without a switcher: plain on its page, a link in its editor', () => {
    const { hero } = patterns;
    delete (patterns as Record<string, unknown>).hero;
    onTestFinished(() => {
      Object.assign(patterns, { hero });
    });

    renderAt('/build/patterns/about');
    const crumb = screen.getByTestId('canvas-build-item-crumb');
    expect(crumb).toHaveTextContent('About layout');
    expect(crumb).toHaveAttribute('aria-current', 'page');
    expect(crumb.querySelector('[aria-haspopup]')).toBeNull();
    cleanup();

    renderAt('/pattern/about');
    expect(screen.getByTestId('canvas-build-item-crumb')).toHaveAttribute(
      'href',
      '/build/patterns/about',
    );
  });

  it('finds patterns by name or machine name, flat, and says when none match', () => {
    // More than a few patterns: the switcher has a search field.
    const fillers = Array.from({ length: 6 }, (_, index) => `filler_${index}`);
    fillers.forEach((id) => {
      (patterns as Record<string, unknown>)[id] = {
        ...patterns.hero,
        id,
        name: `Filler ${id}`,
      };
    });
    onTestFinished(() =>
      fillers.forEach((id) => delete (patterns as Record<string, unknown>)[id]),
    );
    renderAt('/build/patterns/about');
    fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
    const search = screen.getByRole('combobox', { name: 'Search patterns' });
    fireEvent.change(search, { target: { value: 'hero' } });
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Hero banner']);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'he' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(location()).toBe('/build/patterns/hero');

    fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Search patterns' }),
      { target: { value: 'zzz' } },
    );
    expect(screen.getByText('No results for “zzz”')).toBeInTheDocument();

    // Tab leaves the switcher.
    fireEvent.keyDown(
      screen.getByRole('combobox', { name: 'Search patterns' }),
      { key: 'Tab' },
    );
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('DeletePatternDialog', () => {
  const confirmDelete = async (
    store: ReturnType<typeof renderAt>,
    id: keyof typeof patterns,
  ) => {
    act(() => {
      store.dispatch(
        setDialogWithDataOpen({
          operation: 'deletePatternConfirm',
          data: patterns[id],
        } as never),
      );
    });
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mocks.deletePattern).toHaveBeenCalledWith(id);
  };

  // The list keeps the filters it last had, from the tests before.
  const listLocation = () => {
    const [pathname, search = ''] = location().split('?');
    return { pathname, from: new URLSearchParams(search).get('from') };
  };

  beforeEach(() => {
    mocks.deletePattern.mockClear();
  });

  it("goes to the list when the open item page's pattern is deleted", async () => {
    const store = renderAt('/build/patterns/about?from=/editor/canvas_page/6');
    await confirmDelete(store, 'about');
    expect(listLocation()).toEqual({
      pathname: '/build/patterns',
      from: '/editor/canvas_page/6',
    });
  });

  it("goes back to the page when the open editor's pattern is deleted", async () => {
    const store = renderAt('/pattern/about?from=/editor/canvas_page/6');
    await confirmDelete(store, 'about');
    expect(location()).toBe('/editor/canvas_page/6');
  });

  it('goes to the list from the editor when not opened from a page', async () => {
    const store = renderAt('/pattern/about');
    await confirmDelete(store, 'about');
    expect(listLocation()).toEqual({ pathname: '/build/patterns', from: null });
  });

  it('stays put when another pattern is deleted', async () => {
    const store = renderAt('/pattern/about?from=/editor/canvas_page/6');
    await confirmDelete(store, 'hero');
    expect(location()).toBe('/pattern/about?from=/editor/canvas_page/6');
  });
});
