import { useHotkeys } from 'react-hotkeys-hook';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import UndoRedo from '@/components/UndoRedo';
import {
  selectPageData,
  setInitialPageData,
  setPageData,
} from '@/features/pageData/pageDataSlice';
import { componentShortcutOptions } from '@/utils/editorShortcuts';

// Registers the shortcuts that act on the selected component the way
// EditorFrame does.
const ComponentShortcuts = ({ onShortcut }: { onShortcut: () => void }) => {
  useHotkeys(
    ['Backspace', 'Delete', 'mod+c', 'mod+v'],
    onShortcut,
    componentShortcutOptions,
  );
  return null;
};

const renderEditor = ({ draft = true } = {}) => {
  const store = makeStore();
  // An edit to undo.
  store.dispatch(
    setInitialPageData({ values: { title: 'Before' }, owner: null }),
  );
  store.dispatch(setPageData({ title: 'After' }));
  const onShortcut = vi.fn();
  render(
    <AppWrapper store={store} location="/" path="/">
      <UndoRedo />
      <ComponentShortcuts onShortcut={onShortcut} />
      <button>On the canvas</button>
      <div data-canvas-skip-component-shortcuts>
        <button>In the Settings panel</button>
        {draft && (
          <div data-canvas-unapplied-draft>
            <button>In an edit that is not applied</button>
            <input aria-label="Text that is not applied" />
          </div>
        )}
      </div>
      <div role="dialog" aria-label="A popover">
        <button>In a dialog</button>
      </div>
      <div role="menu" aria-label="A menu">
        <div role="menuitem" tabIndex={-1}>
          In a menu
        </div>
      </div>
      <div role="menu" aria-label="Context menu" data-canvas-component-menu>
        <div role="menuitem" tabIndex={-1}>
          In the context menu of the component
        </div>
      </div>
      <div role="listbox" aria-label="A select">
        <div role="option" aria-selected={false} tabIndex={-1}>
          In a select
        </div>
      </div>
    </AppWrapper>,
  );
  return { store, onShortcut };
};

const pressComponentShortcuts = () =>
  userEvent.keyboard(
    '{Delete}{Backspace}{Control>}c{/Control}{Control>}v{/Control}',
  );

describe('editor shortcuts', () => {
  it('act on the selected component from the canvas', async () => {
    const { onShortcut } = renderEditor();
    screen.getByRole('button', { name: 'On the canvas' }).focus();

    await pressComponentShortcuts();

    expect(onShortcut).toHaveBeenCalledTimes(4);
  });

  it('act on the component from its context menu, which shows them', async () => {
    const { onShortcut } = renderEditor();
    screen
      .getByRole('menuitem', { name: 'In the context menu of the component' })
      .focus();

    await pressComponentShortcuts();

    expect(onShortcut).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['button', 'In the Settings panel'],
    ['button', 'In an edit that is not applied'],
    ['button', 'In a dialog'],
    ['menuitem', 'In a menu'],
    ['option', 'In a select'],
  ] as const)(
    'leave the keys of a control to it: %s "%s"',
    async (role, name) => {
      const { onShortcut } = renderEditor();
      screen.getByRole(role, { name }).focus();

      await pressComponentShortcuts();

      expect(onShortcut).not.toHaveBeenCalled();
    },
  );

  it('undo in the Settings panel', async () => {
    const { store } = renderEditor();
    screen.getByRole('button', { name: 'In the Settings panel' }).focus();

    await userEvent.keyboard('{Control>}z{/Control}');

    expect(selectPageData(store.getState()).title).toBe('Before');
  });

  it('leave undo and redo to an edit that is not applied', async () => {
    const { store } = renderEditor();
    const input = screen.getByRole('textbox', {
      name: 'Text that is not applied',
    });
    await userEvent.type(input, 'Typed');

    await userEvent.keyboard('{Control>}z{/Control}');
    expect(selectPageData(store.getState()).title).toBe('After');
    screen
      .getByRole('button', { name: 'In an edit that is not applied' })
      .focus();
    await userEvent.keyboard('{Control>}z{/Control}{Control>}y{/Control}');
    expect(selectPageData(store.getState()).title).toBe('After');

    // Outside it, they apply to the layout again.
    screen.getByRole('button', { name: 'In the Settings panel' }).focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(selectPageData(store.getState()).title).toBe('Before');
    await userEvent.keyboard('{Control>}y{/Control}');
    expect(selectPageData(store.getState()).title).toBe('After');
  });

  // The menus and selects of the edit are portaled out of it: those of the
  // test are outside the element of the edit.
  it.each([
    ['menuitem', 'In a menu'],
    ['option', 'In a select'],
  ] as const)(
    'leave undo and redo to an edit that is not applied, in its %s "%s"',
    async (role, name) => {
      const { store } = renderEditor();
      screen.getByRole(role, { name }).focus();

      await userEvent.keyboard('{Control>}z{/Control}');
      expect(selectPageData(store.getState()).title).toBe('After');
    },
  );

  it('undo in a menu when no edit is open', async () => {
    const { store } = renderEditor({ draft: false });
    screen.getByRole('menuitem', { name: 'In a menu' }).focus();

    await userEvent.keyboard('{Control>}z{/Control}');
    expect(selectPageData(store.getState()).title).toBe('Before');
  });
});
