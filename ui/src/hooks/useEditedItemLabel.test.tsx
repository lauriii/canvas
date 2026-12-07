import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setPageData } from '@/features/pageData/pageDataSlice';
import {
  EditorFrameContext,
  setEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useEditedItemLabel } from '@/hooks/useEditedItemLabel';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type * as PatternsModule from '@/services/patterns';

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<typeof PatternsModule>()),
  useGetPatternsQuery: () => ({ data: { card: { id: 'card', name: 'Card' } } }),
}));

const labelOn = (
  location: string,
  path: string,
  setUp: (store: AppStore) => void = () => {},
) => {
  const store = makeStore();
  setUp(store);
  const { result } = renderHook(() => useEditedItemLabel(), {
    wrapper: ({ children }: PropsWithChildren) => (
      <AppWrapper store={store} location={location} path={path}>
        {children}
      </AppWrapper>
    ),
  });
  return result.current.label;
};

const inPatternContext = (store: AppStore) => {
  store.dispatch(setEditorFrameContext(EditorFrameContext.PATTERN));
};

describe('useEditedItemLabel', () => {
  afterEach(() => {
    delete getCanvasSettings().entityTypeKeys;
  });

  it('names a pattern after the pattern', () => {
    expect(
      labelOn('/pattern/card', '/pattern/:patternId', inPatternContext),
    ).toBe('Card');
  });

  it('falls back to a generic label for an unlisted pattern', () => {
    expect(
      labelOn('/pattern/gone', '/pattern/:patternId', inPatternContext),
    ).toBe('Pattern');
  });

  it('names a page after its title', () => {
    expect(
      labelOn(
        '/editor/canvas_page/1',
        '/editor/:entityType/:entityId',
        (store) => {
          getCanvasSettings().entityTypeKeys = {
            canvas_page: { label: 'title' },
          };
          store.dispatch(setPageData({ 'title[0][value]': 'Home' }));
        },
      ),
    ).toBe('Home');
  });
});
