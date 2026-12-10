import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import CodeComponentItem from '@/components/list/CodeComponentItem';
import ListItem from '@/components/list/ListItem';
import PatternItem from '@/components/list/PatternItem';
import UnifiedMenu from '@/components/UnifiedMenu';
import { describeItemInEditMode } from '@/features/build/editModeKit';
import {
  LayoutItemType,
  setActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { setPreviewAsEditor } from '@/features/ui/uiSlice';

import type { ReactElement } from 'react';
import type { AppStore } from '@/app/store';
import type { JSComponent, PropSourceComponent } from '@/types/Component';
import type { Pattern } from '@/types/Pattern';

const permissions = new Set<string>();

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permissions.has(permission),
  hasAnyPermission: (list: string[]) => list.some((p) => permissions.has(p)),
  hasPermissions: (list: string[]) => list.every((p) => permissions.has(p)),
}));

const mutations = vi.hoisted(() => ({
  setComponentHidden: vi.fn(),
  setPatternHidden: vi.fn(),
}));

// The Edit-mode kit's toggles.
vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSetComponentHiddenInEditModeMutation: () => [mutations.setComponentHidden],
}));
vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSetPatternHiddenInEditModeMutation: () => [mutations.setPatternHidden],
}));

vi.mock('@/components/ComponentPreview', () => ({
  default: () => null,
}));

const card = {
  id: 'js.card',
  name: 'Card',
  library: 'primary_components',
  source: 'Code component',
  type: 'component',
} as unknown as JSComponent;

const hero = { id: 'hero', name: 'Hero' } as unknown as Pattern;

const heading = {
  id: 'sdc.theme.heading',
  name: 'Heading',
  library: 'elements',
  source: 'Module component',
  default_markup: '',
} as unknown as PropSourceComponent;

const Location = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

const renderRow = (
  row: ReactElement,
  {
    store = makeStore(),
    location = '/editor/canvas_page/7',
    path = '*',
  }: { store?: AppStore; location?: string; path?: string } = {},
) => {
  store.dispatch(setActivePanel('library'));
  render(
    <AppWrapper store={store} location={location} path={path}>
      {row}
      <Location />
    </AppWrapper>,
  );
  // Open the row's dropdown menu.
  const trigger = screen.getByRole('button', {
    name: 'Open contextual menu',
  });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return store;
};

const menuItemNames = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent);

const insertItem = <UnifiedMenu.Item>Insert</UnifiedMenu.Item>;

describe('Library row menus', () => {
  beforeEach(() => {
    permissions.clear();
    for (const mutation of Object.values(mutations)) {
      mutation.mockReset();
      mutation.mockReturnValue({ unwrap: () => Promise.resolve() });
    }
  });

  describe('in Edit', () => {
    it('offers Insert and "Edit code component" under "Change for all pages"', async () => {
      permissions.add('codeComponents');
      const store = renderRow(
        <CodeComponentItem component={card} insertMenuItem={insertItem} />,
      );

      expect(await screen.findByText('Change for all pages')).toBeVisible();
      expect(menuItemNames()).toEqual(['Insert', 'Edit code component']);

      fireEvent.click(
        screen.getByRole('menuitem', { name: 'Edit code component' }),
      );
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/code-editor/component/card',
      );
      // The way back leads to the page the link was clicked on.
      expect(store.getState().ui.returnTo?.path).toBe('/editor/canvas_page/7');
    });

    it('offers only Insert to users who may not edit code', async () => {
      renderRow(
        <CodeComponentItem component={card} insertMenuItem={insertItem} />,
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
      expect(
        screen.queryByText('Change for all pages'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('No actions available'),
      ).not.toBeInTheDocument();
    });

    it('offers Insert and "Edit pattern" under "Change for new uses"', async () => {
      permissions.add('patterns');
      renderRow(
        <PatternItem
          pattern={hero}
          onMenuOpenChange={() => {}}
          disabled={false}
          insertMenuItem={insertItem}
        />,
      );

      // Adding a pattern copies it, so a change only reaches new uses.
      expect(await screen.findByText('Change for new uses')).toBeVisible();
      expect(
        screen.queryByText('Change for all pages'),
      ).not.toBeInTheDocument();
      expect(menuItemNames()).toEqual(['Insert', 'Edit pattern']);

      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit pattern' }));
      expect(screen.getByTestId('location')).toHaveTextContent('/pattern/hero');
    });

    it('offers only Insert to users who may not edit patterns', async () => {
      renderRow(
        <PatternItem
          pattern={hero}
          onMenuOpenChange={() => {}}
          disabled={false}
          insertMenuItem={insertItem}
        />,
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
      expect(
        screen.queryByText('No actions available'),
      ).not.toBeInTheDocument();
    });

    it('offers builders previewing Edit as an editor only Insert', async () => {
      permissions.add('codeComponents');
      permissions.add('patterns');
      const store = makeStore();
      store.dispatch(setPreviewAsEditor(true));
      renderRow(
        <CodeComponentItem component={card} insertMenuItem={insertItem} />,
        { store },
      );
      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
      expect(
        screen.queryByText('Change for all pages'),
      ).not.toBeInTheDocument();
    });

    it('offers builders previewing Edit as an editor only Insert for patterns', async () => {
      permissions.add('patterns');
      permissions.add('codeComponents');
      const store = makeStore();
      store.dispatch(setPreviewAsEditor(true));
      renderRow(
        <PatternItem
          pattern={hero}
          onMenuOpenChange={() => {}}
          disabled={false}
          insertMenuItem={insertItem}
        />,
        { store },
      );
      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
      expect(screen.queryByText('Change for new uses')).not.toBeInTheDocument();
    });
  });

  describe("in Build's editors", () => {
    it('offers "Edit code", as the component\'s own menu there does, without the warning', async () => {
      permissions.add('codeComponents');
      renderRow(
        <CodeComponentItem component={card} insertMenuItem={insertItem} />,
        {
          location: '/pattern/hero',
          path: '/pattern/:patternId',
        },
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert', 'Edit code']);
      expect(
        screen.queryByText('Change for all pages'),
      ).not.toBeInTheDocument();
    });

    it('offers "Edit layout" for a pattern, as Build\'s pattern menus do', async () => {
      permissions.add('patterns');
      renderRow(
        <PatternItem
          pattern={hero}
          onMenuOpenChange={() => {}}
          disabled={false}
          insertMenuItem={insertItem}
        />,
        { location: '/pattern/hero', path: '/pattern/:patternId' },
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert', 'Edit layout']);
      expect(screen.queryByText('Change for new uses')).not.toBeInTheDocument();
    });
  });

  // The lists decide where the kit is chosen, and pass each row whether Edit
  // offers its item (see ComponentList.test.tsx and PatternList.test.tsx).
  describe('Edit-mode kit', () => {
    const blocksFolder = (hiddenInEditMode: boolean | null) => ({
      folders: {
        blocks: {
          name: 'Blocks',
          type: 'component',
          items: ['sdc.theme.heading'],
          hiddenInEditMode,
        },
      },
      componentIndexedFolders: { 'sdc.theme.heading': 'blocks' },
    });

    it('hides a pattern in Edit mode where the kit is chosen', async () => {
      permissions.add('patterns');
      renderRow(
        <ListItem
          item={hero}
          type={LayoutItemType.PATTERN}
          inEditMode={describeItemInEditMode('pattern', hero, undefined)}
        />,
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual([
        'Insert',
        'Hide in Edit mode',
        'Edit pattern',
      ]);
      expect(
        screen.queryByRole('img', {
          name: 'Hidden in Edit mode',
          // The open menu hides the rest of the page from assistive tech.
          hidden: true,
        }),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('menuitem', { name: 'Hide in Edit mode' }),
      );
      expect(mutations.setPatternHidden).toHaveBeenCalledWith({
        id: 'hero',
        hidden: true,
      });
    });

    it('marks a hidden component, and shows it again by following its folder', async () => {
      permissions.add('components');
      const item = { ...heading, hiddenInEditMode: true };
      renderRow(
        <ListItem
          item={item}
          type={LayoutItemType.COMPONENT}
          inEditMode={describeItemInEditMode(
            'component',
            item,
            blocksFolder(null),
          )}
        />,
      );

      expect(
        screen.getByRole('img', {
          name: 'Hidden in Edit mode',
          // The open menu hides the rest of the page from assistive tech.
          hidden: true,
        }),
      ).toBeInTheDocument();
      // Its folder shows its items: no setting of its own is needed.
      expect(
        screen.getByTestId('canvas-overrides-in-edit-mode'),
      ).toHaveTextContent('Overrides folder');
      fireEvent.click(
        await screen.findByRole('menuitem', { name: 'Show in Edit mode' }),
      );
      expect(mutations.setComponentHidden).toHaveBeenCalledWith({
        id: 'sdc.theme.heading',
        hidden: null,
      });
    });

    it('shows a component in a hidden folder with its own setting', async () => {
      permissions.add('components');
      renderRow(
        <ListItem
          item={heading}
          type={LayoutItemType.COMPONENT}
          inEditMode={describeItemInEditMode(
            'component',
            heading,
            blocksFolder(true),
          )}
        />,
      );

      expect(screen.queryByTestId('canvas-overrides-in-edit-mode')).toBeNull();
      fireEvent.click(
        await screen.findByRole('menuitem', { name: 'Show in Edit mode' }),
      );
      expect(mutations.setComponentHidden).toHaveBeenCalledWith({
        id: 'sdc.theme.heading',
        hidden: false,
      });
    });

    it('marks items that are never offered in Edit, without a toggle', async () => {
      permissions.add('components');
      const marker = {
        ...heading,
        editModeVisibility: {
          hidden: true,
          from: 'default',
          default: 'never',
        },
      } as typeof heading;
      renderRow(
        <ListItem
          item={marker}
          type={LayoutItemType.COMPONENT}
          inEditMode={describeItemInEditMode('component', marker, undefined)}
        />,
      );

      expect(screen.getByText('Only in page templates')).toBeVisible();
      expect(screen.queryByTestId('canvas-hidden-in-edit-mode')).toBeNull();
      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
    });

    it('offers no toggle to users who may not manage the item', async () => {
      permissions.add('patterns');
      renderRow(
        <ListItem
          item={heading}
          type={LayoutItemType.COMPONENT}
          inEditMode={describeItemInEditMode('component', heading, undefined)}
        />,
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert']);
    });

    it('offers the toggle in Edit where the list says the kit is chosen', async () => {
      permissions.add('components');
      const item = { ...heading, hiddenInEditMode: true };
      renderRow(
        <ListItem
          item={item}
          type={LayoutItemType.COMPONENT}
          inEditMode={describeItemInEditMode('component', item, undefined)}
        />,
      );

      expect(
        screen.getByRole('img', {
          name: 'Hidden in Edit mode',
          // The open menu hides the rest of the page from assistive tech.
          hidden: true,
        }),
      ).toBeInTheDocument();
      fireEvent.click(
        await screen.findByRole('menuitem', { name: 'Show in Edit mode' }),
      );
      expect(mutations.setComponentHidden).toHaveBeenCalledWith({
        id: 'sdc.theme.heading',
        hidden: null,
      });
    });

    it('offers no toggle in Edit otherwise', async () => {
      permissions.add('patterns');
      renderRow(
        <ListItem
          item={{ ...hero, hiddenInEditMode: true }}
          type={LayoutItemType.PATTERN}
        />,
      );

      await screen.findByRole('menuitem', { name: 'Insert' });
      expect(menuItemNames()).toEqual(['Insert', 'Edit pattern']);
      expect(
        screen.queryByRole('img', {
          name: 'Hidden in Edit mode',
          // The open menu hides the rest of the page from assistive tech.
          hidden: true,
        }),
      ).not.toBeInTheDocument();
    });
  });
});
