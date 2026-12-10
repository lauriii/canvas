import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { ComponentContextMenuContent } from '@/features/layout/preview/ComponentContextMenu';
import { setPreviewAsEditor } from '@/features/ui/uiSlice';

import type { ComponentNode } from '@/features/layout/layoutModelSlice';
import type { useGetComponentsQuery } from '@/services/componentAndLayout';

const permissions = new Set<string>();

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permissions.has(permission),
  hasAnyPermission: (list: string[]) => list.some((p) => permissions.has(p)),
  hasPermissions: (list: string[]) => list.every((p) => permissions.has(p)),
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: (() => ({
    data: {
      'js.card': {
        id: 'js.card',
        name: 'Card',
        source: 'Code component',
        type: 'component',
      },
      'sdc.example.hero': { id: 'sdc.example.hero', name: 'Hero' },
    },
  })) as unknown as typeof useGetComponentsQuery,
}));

const node = (type: string): ComponentNode =>
  ({
    nodeType: 'component',
    uuid: 'a1b2',
    type,
    slots: [],
  }) as unknown as ComponentNode;

const Location = () => {
  const { pathname, search } = useLocation();
  return (
    <>
      <div data-testid="location">{pathname}</div>
      <div data-testid="from">{new URLSearchParams(search).get('from')}</div>
    </>
  );
};

const renderMenu = (
  location: string,
  type = 'js.card@abc',
  { previewAsEditor = false } = {},
) => {
  const store = makeStore();
  store.dispatch(setPreviewAsEditor(previewAsEditor));
  render(
    <AppWrapper store={store} location={location} path="*">
      <DropdownMenu.Root open>
        <DropdownMenu.Trigger>
          <button>Open</button>
        </DropdownMenu.Trigger>
        <ComponentContextMenuContent
          component={node(type)}
          menuType="dropdown"
        />
      </DropdownMenu.Root>
      <Location />
    </AppWrapper>,
  );
  return store;
};

const menuItemNames = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('ComponentContextMenuContent', () => {
  beforeEach(() => {
    permissions.clear();
  });

  it('lists "Edit code component" under "Change for all pages" before Delete in Edit', () => {
    permissions.add('codeComponents');
    // Another component is selected: the one right-clicked is selected on
    // the way back.
    const store = renderMenu('/editor/canvas_page/7/component/other');

    expect(screen.getByText('Change for all pages')).toBeInTheDocument();
    const items = menuItemNames();
    // Move, then the shared part, then Delete, which ends the menu.
    expect(items.slice(-3)).toEqual(['Move', 'Edit code component', 'Delete⌫']);
    expect(items).not.toContain('Edit code');

    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Edit code component' }),
    );
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/code-editor/component/card',
    );
    expect(screen.getByTestId('from')).toHaveTextContent(
      '/editor/canvas_page/7/component/a1b2',
    );
    expect(store.getState().ui.returnTo?.path).toBe('/editor/canvas_page/7');
  });

  it('has no "Change for all pages" group without the permission', () => {
    renderMenu('/editor/canvas_page/7');

    expect(screen.queryByText('Change for all pages')).not.toBeInTheDocument();
    expect(menuItemNames()).not.toContain('Edit code component');
  });

  it('has no "Change for all pages" group for components without code', () => {
    permissions.add('codeComponents');
    renderMenu('/editor/canvas_page/7', 'sdc.example.hero@abc');

    expect(screen.queryByText('Change for all pages')).not.toBeInTheDocument();
  });

  it('has no "Change for all pages" group or "Create pattern" while previewing Edit as an editor', () => {
    permissions.add('codeComponents');
    permissions.add('patterns');
    renderMenu('/editor/canvas_page/7', 'js.card@abc', {
      previewAsEditor: true,
    });

    expect(screen.queryByText('Change for all pages')).not.toBeInTheDocument();
    expect(menuItemNames()).not.toContain('Edit code component');
    expect(menuItemNames()).not.toContain('Create pattern…');
    expect(menuItemNames()).toContain('Duplicate⌘ D');
  });

  it('offers "Create pattern" to users who may edit patterns', () => {
    permissions.add('patterns');
    renderMenu('/editor/canvas_page/7');

    expect(menuItemNames()).toContain('Create pattern…');
  });

  it('keeps the full menu in Build while the preview is on', () => {
    permissions.add('codeComponents');
    renderMenu('/template/node/article/full/7', 'js.card@abc', {
      previewAsEditor: true,
    });

    expect(menuItemNames()[0]).toBe('Edit code');
  });

  it('leads with "Edit code" in Build', () => {
    permissions.add('codeComponents');
    renderMenu('/template/node/article/full/7');

    expect(screen.queryByText('Change for all pages')).not.toBeInTheDocument();
    expect(menuItemNames()[0]).toBe('Edit code');
  });
});
