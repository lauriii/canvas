import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import LibraryItemList from '@/components/list/LibraryItemList';
import { LayoutItemType } from '@/features/ui/primaryPanelSlice';

import type { ReactNode } from 'react';
import type { FolderInList } from '@/types/Component';
import type { PatternsList } from '@/types/Pattern';

vi.mock('@/components/list/FolderList', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: ({
    folder,
    children,
  }: {
    folder: FolderInList;
    children: ReactNode;
  }) => (
    <section aria-label={folder.name}>
      <h3>{folder.name}</h3>
      {children}
    </section>
  ),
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

const folders = {
  componentIndexedFolders: { hero: 'heroes' },
  folders: {
    heroes: { name: 'Heroes', weight: 0, type: 'pattern' },
    empty: { name: 'Empty', weight: 1, type: 'pattern' },
  },
};

const renderList = (
  items: PatternsList,
  readOnlyFolders: boolean,
  searchTerm = '',
) =>
  render(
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
    />,
  );

describe('LibraryItemList', () => {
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

  it('leaves out folders with no match for the search', () => {
    renderList({ hero: pattern('hero', 'Hero') }, false, 'zzz');

    expect(screen.queryByRole('heading', { name: 'Heroes' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Empty' })).toBeNull();
  });
});
