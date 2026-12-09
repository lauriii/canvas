import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, within } from '@testing-library/react';

import LibraryItemList from '@/components/list/LibraryItemList';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';

import type { ReactNode } from 'react';
import type { FolderInList } from '@/types/Component';
import type { PatternsList } from '@/types/Pattern';

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  setFolderHidden: vi.fn(),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.has(permission),
}));

vi.mock('@/components/list/FolderList', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: ({
    folder,
    children,
    trailingSlot,
  }: {
    folder: FolderInList;
    children: ReactNode;
    trailingSlot?: ReactNode;
  }) => (
    <section aria-label={folder.name}>
      <h3>{folder.name}</h3>
      {trailingSlot}
      {children}
    </section>
  ),
}));

// The folder toggle saves the whole folder, as its record lists it.
vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetFoldersQuery: () => ({ data: folders }),
  useSetFolderHiddenInEditModeMutation: () => [mocks.setFolderHidden],
}));

vi.mock('@/components/list/List', () => ({
  default: ({ items }: { items?: Record<string, { name: string }> }) => (
    <ul>
      {Object.entries(items ?? {}).map(([id, item]) => (
        <li key={id}>{item.name}</li>
      ))}
    </ul>
  ),
}));

vi.mock('@/components/list/UncategorizedDropZone', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const pattern = (id: string, name: string) => ({
  id,
  name,
  layoutModel: { layout: [], model: {} },
  default_markup: '',
  css: '',
  js_header: '',
  js_footer: '',
});

const folders = vi.hoisted(() => ({
  // It keeps the last folder for an id, whatever the folder's type.
  componentIndexedFolders: { hero: 'code', promo: 'heroes' } as Record<
    string,
    string
  >,
  folders: {
    heroes: {
      name: 'Heroes',
      weight: 0,
      type: 'pattern',
      items: ['hero', 'promo'],
      hiddenInEditMode: null as boolean | null,
    },
    empty: { name: 'Empty', weight: 1, type: 'pattern' },
    code: {
      name: 'Code',
      weight: 2,
      type: 'js_component',
      items: ['hero'],
      hiddenInEditMode: true,
    },
  },
}));

const renderList = (
  items: PatternsList,
  readOnlyFolders: boolean,
  searchTerm = '',
  editModeKind: 'pattern' | null = null,
) =>
  render(
    <Theme>
      <LibraryItemList<{ id: string; name: string }>
        items={items}
        folders={folders}
        isLoading={false}
        searchTerm={searchTerm}
        layoutType={LayoutItemType.PATTERN}
        topLevelLabel="Patterns"
        itemType="pattern"
        renderItem={() => null}
        readOnlyFolders={readOnlyFolders}
        editModeKind={editModeKind}
      />
    </Theme>,
  );

describe('LibraryItemList', () => {
  beforeEach(() => {
    mocks.permissions.clear();
    mocks.setFolderHidden.mockReset();
    mocks.setFolderHidden.mockReturnValue({ unwrap: () => Promise.resolve() });
    folders.folders.heroes.hiddenInEditMode = null;
  });

  it('lists empty folders where items can be managed', () => {
    renderList({ hero: pattern('hero', 'Hero') }, false);

    expect(screen.getByRole('heading', { name: 'Heroes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Empty' })).toBeInTheDocument();
  });

  it('leaves out empty folders where items can only be inserted', () => {
    renderList(
      { hero: pattern('hero', 'Hero'), promo: pattern('promo', 'Promo') },
      true,
    );

    expect(screen.getByRole('heading', { name: 'Heroes' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Empty' })).toBeNull();
    expect(screen.getByText('Promo')).toBeInTheDocument();
  });

  it('shows the empty state when only empty folders are left', () => {
    // Every pattern was left out, e.g. because it is hidden in Edit mode.
    renderList({}, true);

    expect(screen.queryByRole('heading', { name: 'Heroes' })).toBeNull();
    expect(
      screen.getByText('No items to show in Patterns', { exact: false }),
    ).toBeInTheDocument();
  });

  describe('Edit-mode kit', () => {
    const items = {
      hero: pattern('hero', 'Hero'),
      promo: { ...pattern('promo', 'Promo'), hiddenInEditMode: true },
    };

    it('says how many items of each folder Edit offers, searched or not', () => {
      renderList(items, false, 'Hero', 'pattern');

      const heroes = screen.getByRole('region', { name: 'Heroes' });
      expect(heroes).toHaveTextContent('1 of 2 in Edit');
      expect(screen.queryByText('Promo')).toBeNull();
    });

    it('hides a folder in Edit, saving the whole folder', () => {
      mocks.permissions.add('folders');
      renderList(items, false, '', 'pattern');

      fireEvent.click(
        screen.getByRole('button', { name: 'Hide Heroes folder in Edit' }),
      );
      expect(mocks.setFolderHidden).toHaveBeenCalledWith({
        id: 'heroes',
        name: 'Heroes',
        weight: 0,
        items: ['hero', 'promo'],
        hidden: true,
      });
    });

    it('shows a hidden folder again by going back to its defaults', () => {
      mocks.permissions.add('folders');
      folders.folders.heroes.hiddenInEditMode = true;
      renderList(items, false, '', 'pattern');

      expect(screen.getByRole('region', { name: 'Heroes' })).toHaveTextContent(
        '0 of 2 in Edit',
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'Show Heroes folder in Edit' }),
      );
      expect(mocks.setFolderHidden).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'heroes', hidden: null }),
      );
    });

    it('offers no folder toggle to users who may not change folders', () => {
      mocks.permissions.add('patterns');
      renderList(items, false, '', 'pattern');

      expect(screen.getByRole('region', { name: 'Heroes' })).toHaveTextContent(
        '1 of 2 in Edit',
      );
      expect(
        screen.queryByRole('button', { name: /folder in Edit/ }),
      ).not.toBeInTheDocument();
    });

    it('counts nothing in an empty folder, which can still be hidden', () => {
      mocks.permissions.add('folders');
      renderList(items, false, '', 'pattern');

      expect(
        screen.getByRole('region', { name: 'Empty' }),
      ).not.toHaveTextContent('in Edit');
      fireEvent.click(
        screen.getByRole('button', { name: 'Hide Empty folder in Edit' }),
      );
      expect(mocks.setFolderHidden).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'empty', hidden: true }),
      );
    });

    it('lists and counts items in the folder of their own type', () => {
      // A code component with the same id is in a folder listed later.
      renderList(items, false, '', 'pattern');

      const heroes = screen.getByRole('region', { name: 'Heroes' });
      expect(within(heroes).getByText('Hero')).toBeInTheDocument();
      expect(heroes).toHaveTextContent('1 of 2 in Edit');
      expect(screen.queryByRole('region', { name: 'Code' })).toBeNull();
    });

    it('counts nothing where the kit is not chosen', () => {
      renderList(items, true);

      expect(screen.queryByText(/in Edit/)).not.toBeInTheDocument();
    });
  });

  it('leaves out folders with no match for the search', () => {
    renderList({ hero: pattern('hero', 'Hero') }, false, 'zzz');

    expect(screen.queryByRole('heading', { name: 'Heroes' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Empty' })).toBeNull();
  });
});
