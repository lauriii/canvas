import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

import { makeStore } from '@/app/store';

import EditorFrame from './EditorFrame';

vi.mock('@/features/layout/preview/Preview', () => ({
  default: () => null,
}));
vi.mock('@/features/layout/preview/ViewportToolbar', () => ({
  default: () => null,
}));
vi.mock('@/features/layout/previewOverlay/PreviewOverlay', () => ({
  default: () => null,
}));
vi.mock('@/hooks/useComponentSelection', () => ({
  default: () => ({ unsetSelectedComponent: vi.fn() }),
}));
vi.mock('@/hooks/useCopyPasteComponents', () => ({
  default: () => ({
    copySelectedComponent: vi.fn(),
    pasteAfterSelectedComponent: vi.fn(),
  }),
}));
vi.mock('@/hooks/useProtectedDeleteNode', () => ({
  default: () => vi.fn(),
}));
vi.mock('@/hooks/useUndoRedo', () => ({
  useUndoRedo: () => ({ isUndoable: false, dispatchUndo: vi.fn() }),
}));

const renderEditorFrame = () =>
  render(
    <Provider store={makeStore({})}>
      <MemoryRouter>
        <EditorFrame />
      </MemoryRouter>
    </Provider>,
  );

const addFocusableElement = (attributes: Record<string, string> = {}) => {
  const element = document.createElement('div');
  element.tabIndex = 0;
  Object.entries(attributes).forEach(([name, value]) =>
    element.setAttribute(name, value),
  );
  document.body.appendChild(element);
  element.focus();
  return element;
};

describe('EditorFrame space key', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  it('prevents the default action of Space to start panning', () => {
    renderEditorFrame();
    const element = addFocusableElement();

    const notPrevented = fireEvent.keyDown(element, {
      key: ' ',
      code: 'Space',
    });

    expect(notPrevented).toBe(false);
  });

  it('leaves Space to a focused sortable item so it can be reordered', () => {
    renderEditorFrame();
    const handle = addFocusableElement({
      role: 'button',
      'aria-roledescription': 'sortable',
    });

    const notPrevented = fireEvent.keyDown(handle, {
      key: ' ',
      code: 'Space',
    });

    expect(notPrevented).toBe(true);
  });
});
