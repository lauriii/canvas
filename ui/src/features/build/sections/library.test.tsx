import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import { EditorsLibrarySection } from '@/features/build/sections/library';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';

const mocks = vi.hoisted(() => ({
  // Permissions the user lacks.
  denied: [] as string[],
  setComponentHidden: vi.fn(),
  setFolderHidden: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  deleteFolder: vi.fn(),
  moveToFolder: vi.fn(() => Promise.resolve()),
  toast: vi.fn(),
  // The folders as the server has them, when not `folders` below.
  folders: null as Record<string, unknown> | null,
  // Set when the components fail to load.
  componentsError: null as unknown,
  refetchComponents: vi.fn(),
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(mocks.toast, { error: vi.fn(), info: vi.fn() }),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => !mocks.denied.includes(permission),
  hasPermissions: () => true,
}));

vi.mock('@/hooks/useWorkspaceMode', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  canBuild: () => true,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/hooks/useActiveFrontendComponentIds', () => ({
  useActiveFrontendComponentIds: () => ({
    componentIds: null,
    isLoading: false,
  }),
}));

vi.mock('@/hooks/useDropOnFolderHandler', () => ({
  useDropOnFolderHandler: () => ({ moveToFolder: mocks.moveToFolder }),
}));

// Edit's Add panel, as the sheet shows it.
vi.mock('@/components/sidePanel/Library', () => ({
  default: ({ includeHidden }: { includeHidden?: boolean }) => {
    const { isPreviewingAsEditor } = usePreviewAsEditor();
    return (
      <div data-testid="library">
        {includeHidden ? 'every item' : "Edit's items"},{' '}
        {isPreviewingAsEditor ? 'as editor' : 'as builder'}
      </div>
    );
  },
}));

const visibility = (sourceDefault: 'shown' | 'hidden' | 'never') => ({
  hidden: sourceDefault !== 'shown',
  from: 'default',
  default: sourceDefault,
});

const components = {
  'js.card': {
    id: 'js.card',
    name: 'Card',
    source: 'Code component',
    library: 'primary_components',
    hiddenInEditMode: null,
  },
  'sdc.theme.heading': {
    id: 'sdc.theme.heading',
    name: 'Heading',
    source: 'Module component',
    library: 'elements',
    // Hidden, though its folder shows its items.
    hiddenInEditMode: true,
  },
  'block.system_messages_block': {
    id: 'block.system_messages_block',
    name: 'Messages',
    source: 'Blocks',
    library: 'dynamic_components',
    hiddenInEditMode: null,
    editModeVisibility: visibility('hidden'),
  },
  'block.system_breadcrumb_block': {
    id: 'block.system_breadcrumb_block',
    name: 'Breadcrumbs',
    source: 'Blocks',
    library: 'dynamic_components',
    hiddenInEditMode: null,
    editModeVisibility: visibility('hidden'),
  },
  'block.page_title_block': {
    id: 'block.page_title_block',
    name: 'Page title',
    source: 'Blocks',
    library: 'dynamic_components',
    hiddenInEditMode: null,
    editModeVisibility: visibility('never'),
  },
  // Never listed.
  'marker.page_content': {
    id: 'marker.page_content',
    name: 'Page content',
    source: 'Marker',
    library: 'elements',
  },
};

const folders = {
  other: {
    id: 'other',
    name: 'Other',
    type: 'component',
    weight: 0,
    items: ['js.card', 'sdc.theme.heading'],
    hiddenInEditMode: false,
  },
  system: {
    id: 'system',
    name: 'System',
    type: 'component',
    weight: 1,
    items: [
      'block.system_messages_block',
      'block.system_breadcrumb_block',
      'block.page_title_block',
    ],
    hiddenInEditMode: null,
  },
  empty: {
    id: 'empty',
    name: 'Archive',
    type: 'component',
    weight: 2,
    items: [],
    hiddenInEditMode: true,
  },
  // Holds only a block the listing leaves out, such as a disabled one.
  forms: {
    id: 'forms',
    name: 'Forms',
    type: 'component',
    weight: 3,
    items: ['block.disabled_form_block'],
    hiddenInEditMode: null,
  },
  layouts: {
    id: 'layouts',
    name: 'Layouts',
    type: 'pattern',
    weight: 0,
    items: ['about'],
    hiddenInEditMode: null,
  },
};

const patterns = {
  about: {
    id: 'about',
    name: 'About layout',
    hiddenInEditMode: null,
    layoutModel: { layout: [], model: {} },
  },
  hero: {
    id: 'hero',
    name: 'Hero banner',
    hiddenInEditMode: true,
    layoutModel: { layout: [], model: {} },
  },
};

const resolved = () => ({ unwrap: () => Promise.resolve({}) });

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => ({ data: patterns, isLoading: false }),
  useSetPatternHiddenInEditModeMutation: () => [resolved],
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: (() => ({
    data: mocks.componentsError ? undefined : components,
    isLoading: false,
    error: mocks.componentsError,
    refetch: mocks.refetchComponents,
  })) as never,
  useGetFoldersQuery: (() => ({
    data: { folders: mocks.folders ?? folders, componentIndexedFolders: {} },
    isLoading: false,
  })) as never,
  useSetComponentHiddenInEditModeMutation: (() => [
    (args: unknown) => {
      mocks.setComponentHidden(args);
      return resolved();
    },
  ]) as never,
  useSetFolderHiddenInEditModeMutation: (() => [
    (args: unknown) => {
      mocks.setFolderHidden(args);
      return resolved();
    },
  ]) as never,
  useCreateFolderMutation: (() => [
    (args: unknown) => {
      const folder = mocks.createFolder(args);
      return { unwrap: () => Promise.resolve(folder ?? {}) };
    },
    { isLoading: false },
  ]) as never,
  useUpdateFolderMutation: (() => [
    (args: unknown) => {
      mocks.updateFolder(args);
      return resolved();
    },
    { isLoading: false },
  ]) as never,
  useDeleteFolderMutation: (() => [
    (id: string) => {
      mocks.deleteFolder(id);
      return resolved();
    },
    { isLoading: false },
  ]) as never,
  useGetComponentUsageDetailsQuery: (() => ({
    data: null,
    isFetching: false,
    isSuccess: true,
    isError: false,
    refetch: () => {},
  })) as never,
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const router = createMemoryRouter(
    [
      {
        path: '/build/library',
        element: (
          <>
            <EditorsLibrarySection />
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

const row = (text: string) => screen.getByText(text).closest('tr')!;

// Flushes the mutation's promise, and the toast after it.
const flush = () => act(() => Promise.resolve());

beforeEach(() => {
  mocks.denied = [];
  mocks.setComponentHidden.mockClear();
  mocks.setFolderHidden.mockClear();
  mocks.createFolder.mockClear();
  mocks.updateFolder.mockClear();
  mocks.deleteFolder.mockClear();
  mocks.moveToFolder.mockClear();
  mocks.folders = null;
  mocks.componentsError = null;
  mocks.refetchComponents.mockClear();
  mocks.toast.mockClear();
});

describe('EditorsLibrarySection', () => {
  it('sums up what editors can add, as the navigation counts it', () => {
    renderAt('/build/library');

    // Page title is never offered on a page, and the marker is never listed.
    expect(
      screen.getByTestId('canvas-editors-library-summary'),
    ).toHaveTextContent(
      /^Editors can add 1 of 4 components and 1 of 2 patterns\.$/,
    );
    // Each tab counts its own.
    expect(screen.getByRole('tab', { name: /Components/ })).toHaveTextContent(
      'Components1 of 4',
    );
    expect(screen.getByRole('tab', { name: /Patterns/ })).toHaveTextContent(
      'Patterns1 of 2',
    );
  });

  it('lists the folders closed, with how many of their items Edit offers', () => {
    renderAt('/build/library');

    expect(
      within(row('Other')).getByRole('switch', {
        name: 'Show Other folder in Edit',
      }),
    ).toBeChecked();
    expect(within(row('Other')).getByText('1 of 2 shown')).toBeInTheDocument();
    expect(
      within(row('Other')).queryByText('by default'),
    ).not.toBeInTheDocument();
    // Unchanged, its blocks hidden by default.
    expect(within(row('System')).getByRole('switch')).not.toBeChecked();
    expect(within(row('System')).getByText('0 of 2 shown')).toBeInTheDocument();
    // The count leaves out Page title, and says so.
    expect(
      within(row('System')).getByRole('switch'),
    ).toHaveAccessibleDescription(
      '0 of 2 shown by default · 1 only in page templates',
    );
    // Nothing to count: items added later follow it.
    expect(within(row('Archive')).getByText('Empty')).toBeInTheDocument();
    expect(within(row('Archive')).getByText('Hidden')).toBeInTheDocument();
    expect(
      within(row('Archive')).getByText('new items follow'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Card')).not.toBeInTheDocument();
    expect(screen.queryByText('Page content')).not.toBeInTheDocument();
    // Edit's Add leaves it out too, and nothing in it can be moved.
    expect(screen.queryByText('Forms')).not.toBeInTheDocument();
  });

  it('shows a folder to editors, with a toast to undo it', async () => {
    renderAt('/build/library');

    fireEvent.click(within(row('System')).getByRole('switch'));
    await flush();
    // Its blocks are hidden by default: showing them is stored.
    expect(mocks.setFolderHidden).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'system', hidden: false }),
    );
    expect(mocks.toast).toHaveBeenCalledWith(
      'System folder shown to editors',
      expect.objectContaining({
        action: expect.objectContaining({ label: 'Undo' }),
      }),
    );

    // Undo puts back the folder's setting.
    mocks.toast.mock.calls[0][1].action.onClick();
    await flush();
    expect(mocks.setFolderHidden).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'system', hidden: null }),
    );
  });

  it('keeps a move made before Undo', async () => {
    renderAt('/build/library');

    fireEvent.click(within(row('System')).getByRole('switch'));
    await flush();
    // An item is moved into the folder while the toast is up.
    mocks.folders = {
      ...folders,
      system: {
        ...folders.system,
        items: [...folders.system.items, 'sdc.theme.heading'],
      },
    };
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search components' }),
      {
        target: { value: 's' },
      },
    );

    mocks.toast.mock.calls[0][1].action.onClick();
    await flush();
    expect(mocks.setFolderHidden).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'system',
        hidden: null,
        items: expect.arrayContaining(['sdc.theme.heading']),
      }),
    );
  });

  it("shows an open folder's items, where they come from, and their own setting", async () => {
    renderAt('/build/library');

    fireEvent.click(screen.getByRole('button', { name: 'Expand Other' }));
    const card = within(row('Card'));
    // Its name opens its page.
    expect(card.getByRole('link', { name: 'Card' })).toHaveAttribute(
      'href',
      '/build/components/card',
    );
    expect(card.getByText('Code component')).toBeInTheDocument();
    // Its "⋯" menu has the actions of Build's other lists, without
    // Overview: its name opens its page. Rows have no inline select.
    expect(card.queryByRole('combobox')).toBeNull();
    const more = card.getByRole('button', { name: 'More for Card' });
    await userEvent.click(more);
    expect(
      within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((menuItem) => menuItem.textContent),
    ).toEqual([
      'Edit code',
      // Its usage on the right, as in the other lists' menus.
      "Where it's usedNot used yet",
      'Move to folderOther',
    ]);
    expect(
      screen.getByRole('menuitem', { name: /^Move to folder/ }),
    ).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.click(
      screen.getByRole('menuitem', { name: /^Where it's used/ }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'Where Card is used' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Not used yet')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(more).toHaveFocus();
    expect(
      card.getByRole('switch', { name: 'Show Card in Edit' }),
    ).toBeChecked();
    expect(card.getByText('from folder')).toBeInTheDocument();

    const heading = within(row('Heading'));
    expect(heading.getByText('Module component')).toHaveTextContent(
      "Module component. Provided by a module or theme. It can't be changed in Canvas.",
    );
    // Provided by a module: nothing in Build to open.
    expect(heading.queryByRole('link')).toBeNull();
    expect(heading.getByRole('switch')).not.toBeChecked();
    expect(heading.getByText('overrides folder')).toBeInTheDocument();
    fireEvent.click(
      heading.getByRole('button', { name: 'Reset Heading to folder' }),
    );
    await flush();
    expect(mocks.setComponentHidden).toHaveBeenCalledWith({
      id: 'sdc.theme.heading',
      hidden: null,
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      'Heading shown to editors',
      expect.anything(),
    );
    // Undo puts back its own setting.
    mocks.toast.mock.calls[0][1].action.onClick();
    await flush();
    expect(mocks.setComponentHidden).toHaveBeenLastCalledWith({
      id: 'sdc.theme.heading',
      hidden: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Expand System' }));
    expect(
      within(row('Page title')).getByRole('switch', {
        name: 'Show Page title in Edit',
      }),
    ).toBeDisabled();
    expect(
      within(row('Page title')).getByText('only in page templates'),
    ).toBeInTheDocument();
  });

  it('moves an item from its menu, with a toast to undo it', async () => {
    renderAt('/build/library');

    fireEvent.click(screen.getByRole('button', { name: 'Expand Other' }));
    await userEvent.click(
      within(row('Card')).getByRole('button', { name: 'More for Card' }),
    );
    await userEvent.click(
      screen.getByRole('menuitem', { name: /^Move to folder/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'System' }),
    );
    expect(mocks.moveToFolder).toHaveBeenCalledWith(
      'js.card',
      'other',
      'system',
    );
    await flush();
    expect(mocks.toast).toHaveBeenCalledWith(
      'Card moved to System',
      expect.anything(),
    );
    // Undo moves it back.
    mocks.toast.mock.calls[0][1].action.onClick();
    expect(mocks.moveToFolder).toHaveBeenLastCalledWith(
      'js.card',
      'system',
      'other',
    );

    // "No folder" comes first, and takes it out of its folder.
    await userEvent.click(
      within(row('Card')).getByRole('button', { name: 'More for Card' }),
    );
    await userEvent.click(
      screen.getByRole('menuitem', { name: /^Move to folder/ }),
    );
    const radios = await screen.findAllByRole('menuitemradio');
    expect(radios[0]).toHaveAccessibleName('No folder');
    // The folders the tree lists, and no folder it leaves out, such as Forms.
    expect(radios.map((radio) => radio.textContent)).toEqual([
      'No folder',
      'Archive',
      'Other',
      'System',
    ]);
    await userEvent.click(radios[0]);
    expect(mocks.moveToFolder).toHaveBeenLastCalledWith(
      'js.card',
      'other',
      null,
    );
    await flush();
    expect(mocks.toast).toHaveBeenLastCalledWith(
      'Card moved out of Other',
      expect.anything(),
    );
  });

  it('opens the folders with a match while searching', () => {
    renderAt('/build/library?q=bread');

    expect(screen.getByText('Breadcrumbs')).toBeInTheDocument();
    expect(screen.queryByText('Messages')).not.toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    expect(screen.getByText('1 match')).toBeInTheDocument();
  });

  it('keeps the table when nothing matches, with a way out', async () => {
    renderAt('/build/library?q=zzz&show=hidden');

    expect(
      screen.getByRole('columnheader', { name: 'Shown in Edit' }),
    ).toBeInTheDocument();
    expect(screen.getByText('No components match')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear filters' }),
    );
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/build\/library$/,
    );
    expect(screen.getByText('Other')).toBeInTheDocument();
  });

  it('lists only hidden items with "Show: Hidden in Edit"', () => {
    renderAt('/build/library?show=hidden');

    expect(screen.getByText('Heading')).toBeInTheDocument();
    expect(screen.queryByText('Card')).not.toBeInTheDocument();
  });

  it('lists patterns on their tab', async () => {
    renderAt('/build/library');

    await userEvent.click(screen.getByRole('tab', { name: /Patterns/ }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/build/library?tab=patterns',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand Layouts' }));
    expect(
      within(row('About layout')).getByRole('link', { name: 'About layout' }),
    ).toHaveAttribute('href', '/build/patterns/about');
    // Every pattern is made in Canvas: there is no Source column.
    expect(
      screen.queryByRole('columnheader', { name: 'Source' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Expand patterns in no folder' }),
    );
    expect(within(row('Hero banner')).getByRole('switch')).not.toBeChecked();
    // Its row counts what Edit offers, as a folder's does, without a switch.
    expect(row('No folder')).toHaveTextContent('0 of 1 shown');
    expect(within(row('No folder')).queryByRole('switch')).toBeNull();
  });

  it('lists only the kinds the user manages', () => {
    mocks.denied = ['components'];
    renderAt('/build/library');

    expect(
      screen.getByTestId('canvas-editors-library-summary'),
    ).toHaveTextContent(/^Editors can add 1 of 2 patterns\.$/);
    expect(screen.queryByRole('tab', { name: /Components/ })).toBeNull();
    expect(screen.getByText('Layouts')).toBeInTheDocument();
  });

  it('keeps the tabs when the items fail to load, with Try again', () => {
    mocks.componentsError = { status: 500 };
    renderAt('/build/library');

    // The tabs stay, without counts; the error takes the toolbar's and the
    // tree's place.
    expect(
      screen.getByRole('tab', { name: /Components/ }),
    ).not.toHaveTextContent(/ of /);
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't load components.",
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.refetchComponents).toHaveBeenCalled();
  });

  it('adds a folder to the open tab', async () => {
    renderAt('/build/library');

    await userEvent.click(screen.getByRole('button', { name: 'New folder' }));
    expect(
      screen.getByRole('dialog', { name: 'New folder' }),
    ).toHaveAccessibleDescription(
      "Folders group components in Edit's Add panel.",
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Name' }),
      'Forms',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(mocks.createFolder).toHaveBeenCalledWith({
      name: 'Forms',
      type: 'component',
    });
    await flush();
    expect(mocks.toast).toHaveBeenCalledWith(
      'Forms folder created',
      expect.not.objectContaining({ action: expect.anything() }),
    );
  });

  it('opens a new folder and moves focus to it', async () => {
    // The server's answer: the new folder, here the empty Archive.
    mocks.createFolder.mockReturnValueOnce({ id: 'empty' });
    renderAt('/build/library');

    await userEvent.click(screen.getByRole('button', { name: 'New folder' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Name' }),
      'Archive{Enter}',
    );
    await flush();
    await act(
      () => new Promise((resolve) => window.requestAnimationFrame(resolve)),
    );
    expect(
      screen.getByRole('button', { name: 'Collapse Archive' }),
    ).toHaveFocus();
  });

  it('renames a folder', async () => {
    renderAt('/build/library');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Other' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }));
    expect(
      screen.getByRole('dialog', { name: 'Rename folder' }),
    ).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(field).toHaveValue('Other');
    // Unchanged, there is nothing to save.
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await userEvent.clear(field);
    // Enter saves.
    await userEvent.type(field, 'Misc{Enter}');
    expect(mocks.updateFolder).toHaveBeenCalledWith({
      id: 'other',
      changes: {
        name: 'Misc',
        weight: 0,
        items: ['js.card', 'sdc.theme.heading'],
      },
    });
    await flush();
    expect(mocks.toast).toHaveBeenCalledWith(
      'Folder renamed to Misc',
      expect.anything(),
    );
    // Undo puts back its name.
    mocks.toast.mock.calls[0][1].action.onClick();
    expect(mocks.updateFolder).toHaveBeenLastCalledWith({
      id: 'other',
      changes: {
        name: 'Other',
        weight: 0,
        items: ['js.card', 'sdc.theme.heading'],
      },
    });
  });

  it('deletes only empty folders', async () => {
    renderAt('/build/library');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Other' }),
    );
    const remove = screen.getByRole('menuitem', { name: 'Delete…' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove).toHaveAccessibleDescription(
      'Move its items to another folder first.',
    );
    await userEvent.keyboard('{Escape}');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Archive' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    expect(
      screen.getByRole('alertdialog', { name: 'Delete folder' }),
    ).toHaveAccessibleDescription(
      "Archive will be deleted. It's empty, so nothing else changes.",
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mocks.deleteFolder).toHaveBeenCalledWith('empty');
    await flush();
    expect(mocks.toast).toHaveBeenCalledWith(
      'Archive folder deleted',
      expect.anything(),
    );
  });

  it('offers no folder changes without the folders permission', () => {
    mocks.denied = ['folders'];
    renderAt('/build/library');

    expect(screen.queryByRole('button', { name: 'New folder' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More for Other' })).toBeNull();
    expect(within(row('Other')).getByRole('switch')).toBeDisabled();
  });

  it("shows Edit's Add panel as editors get it", async () => {
    renderAt('/build/library');

    await userEvent.click(
      screen.getByRole('button', { name: 'See as editors' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'See as editors' }),
    ).toHaveAccessibleDescription(
      'The Add panel, as people who only edit pages see it.',
    );
    expect(screen.getByTestId('library')).toHaveTextContent(
      "Edit's items, as editor",
    );
  });
});
