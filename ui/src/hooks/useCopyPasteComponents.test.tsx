import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  selectLayout,
  setLayoutModel,
} from '@/features/layout/layoutModelSlice';
import useCopyPasteComponents from '@/hooks/useCopyPasteComponents';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type {
  ComponentNode,
  LayoutModelPiece,
} from '@/features/layout/layoutModelSlice';
import type { ComponentsList } from '@/types/Component';

const mocks = vi.hoisted(() => ({
  components: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: mocks.components,
}));

vi.mock('sonner', () => ({
  toast: { error: mocks.toastError },
}));

const component = (id: string, name: string, disabled?: boolean) => ({
  id,
  name,
  library: 'dynamic_components' as const,
  source: 'Blocks',
  version: 'abc',
  broken: false,
  ...(disabled ? { disabled } : {}),
});

const components: ComponentsList = {
  'block.card': component('block.card', 'Card'),
  'block.old': component('block.old', 'Old card', true),
};

const node = (
  type: string,
  uuid: string,
  children: ComponentNode[] = [],
): ComponentNode =>
  ({
    nodeType: 'component',
    uuid,
    type: `${type}@abc`,
    slots: [
      {
        nodeType: 'slot',
        id: `${uuid}/body`,
        name: 'body',
        components: children,
      },
    ],
  }) as ComponentNode;

const CARD_UUID = '1f2c1b3a-2a0e-4c52-9a43-4b8e8e9c3a10';
const PARENT_UUID = '2a3d2c4b-3b1f-4d63-8b54-5c9f9fad4b21';
const OLD_UUID = '3b4e3d5c-4c2a-4e74-9c65-6daa0abe5c32';

const setup = () => {
  const store = makeStore();
  store.dispatch(
    setLayoutModel({
      layout: [
        {
          nodeType: 'region',
          id: 'content',
          name: 'Content',
          components: [
            node('block.card', CARD_UUID),
            node('block.card', PARENT_UUID, [node('block.old', OLD_UUID)]),
          ],
        },
      ],
      model: {
        [CARD_UUID]: { resolved: {} },
        [PARENT_UUID]: { resolved: {} },
        [OLD_UUID]: { resolved: {} },
      },
    } as never),
  );
  const wrapper = ({ children }: PropsWithChildren) => (
    <Provider store={store}>
      <MemoryRouter initialEntries={['/editor/canvas_page/1']}>
        <Routes>
          <Route path="/editor/:entityType/:entityId" element={children} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  const { result } = renderHook(() => useCopyPasteComponents(), { wrapper });
  return { store, result };
};

const topLevelTypes = (store: AppStore) =>
  selectLayout(store.getState())[0].components.map((n) => n.type);

const setClipboard = (piece: LayoutModelPiece) =>
  localStorage.setItem('copiedComponent', JSON.stringify(piece));

describe('useCopyPasteComponents', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.components.mockReturnValue({ data: components });
  });

  it('copies and pastes components that may be added', () => {
    const { store, result } = setup();

    act(() => result.current.copySelectedComponent(CARD_UUID));
    act(() => result.current.pasteAfterSelectedComponent(CARD_UUID));

    expect(topLevelTypes(store)).toEqual([
      'block.card@abc',
      'block.card@abc',
      'block.card@abc',
    ]);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('refuses to copy a subtree that contains a disabled component', () => {
    const { result } = setup();

    act(() => result.current.copySelectedComponent(PARENT_UUID));

    expect(localStorage.getItem('copiedComponent')).toBeNull();
    expect(mocks.toastError).toHaveBeenCalledWith("You can't add Old card.");
  });

  it('refuses to paste a disabled component, for example copied on another page', () => {
    const { store, result } = setup();
    setClipboard({
      layout: [node('block.card', 'x', [node('block.old', 'y')])],
      model: {},
    });

    act(() => result.current.pasteAfterSelectedComponent(CARD_UUID));

    expect(topLevelTypes(store)).toEqual(['block.card@abc', 'block.card@abc']);
    expect(mocks.toastError).toHaveBeenCalledWith("You can't add Old card.");
  });

  it('refuses to paste an unknown component', () => {
    const { store, result } = setup();
    setClipboard({ layout: [node('block.removed', 'x')], model: {} });

    act(() => result.current.pasteAfterSelectedComponent(CARD_UUID));

    expect(topLevelTypes(store)).toEqual(['block.card@abc', 'block.card@abc']);
    expect(mocks.toastError).toHaveBeenCalledWith(
      "You can't add this component.",
    );
  });
});
