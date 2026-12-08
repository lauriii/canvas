import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import {
  EditorFrameContext,
  setEditorFrameContext,
  setSelection,
} from '@/features/ui/uiSlice';
import useSettingsSelection from '@/hooks/useSettingsSelection';

import type { PropsWithChildren } from 'react';

const slotId = 'section/content';

const renderSelection = (selected: string, context: EditorFrameContext) => {
  const store = makeStore({});
  store.dispatch(
    setInitialLayoutModel({
      layout: [
        {
          nodeType: NodeType.Region,
          id: 'content',
          name: 'Content',
          components: [
            {
              nodeType: NodeType.Component,
              uuid: 'section',
              type: 'sdc.canvas_test.section@a',
              slots: [
                {
                  nodeType: NodeType.Slot,
                  id: slotId,
                  name: 'content',
                  components: [],
                },
              ],
            },
          ],
        },
      ],
      model: {},
      updatePreview: false,
    }),
  );
  store.dispatch(setEditorFrameContext(context));
  store.dispatch(setSelection({ items: [selected], consecutive: true }));
  return renderHook(() => useSettingsSelection(), {
    wrapper: ({ children }: PropsWithChildren) => (
      <Provider store={store}>{children}</Provider>
    ),
  }).result.current;
};

describe('useSettingsSelection', () => {
  it('returns a selected component', () => {
    expect(renderSelection('section', EditorFrameContext.ENTITY)).toBe(
      'section',
    );
  });

  it('ignores a selected slot outside the template editor', () => {
    expect(renderSelection(slotId, EditorFrameContext.ENTITY)).toBeUndefined();
    expect(renderSelection(slotId, EditorFrameContext.PATTERN)).toBeUndefined();
  });

  it('returns a selected slot in the template editor', () => {
    expect(renderSelection(slotId, EditorFrameContext.TEMPLATE)).toBe(slotId);
  });
});
