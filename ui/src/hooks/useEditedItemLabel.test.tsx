import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileTextIcon, HomeIcon } from '@radix-ui/react-icons';
import { renderHook, waitFor } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setHomepagePath } from '@/features/configuration/configurationSlice';
import { setPageData } from '@/features/pageData/pageDataSlice';
import {
  EditorFrameContext,
  setEditorFrameContext,
} from '@/features/ui/uiSlice';
import { useEditedItemLabel } from '@/hooks/useEditedItemLabel';
import { contentApi } from '@/services/content';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';
import type * as PatternsModule from '@/services/patterns';

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<typeof PatternsModule>()),
  useGetPatternsQuery: () => ({ data: { card: { id: 'card', name: 'Card' } } }),
}));

const itemOn = (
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
  return result;
};

const labelOn = (...args: Parameters<typeof itemOn>) =>
  itemOn(...args).current.label;

const inPatternContext = (store: AppStore) => {
  store.dispatch(setEditorFrameContext(EditorFrameContext.PATTERN));
};

describe('useEditedItemLabel', () => {
  beforeEach(() => {
    getCanvasSettings().entityTypeKeys = { canvas_page: { label: 'title' } };
  });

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
          store.dispatch(setPageData({ 'title[0][value]': 'Home' }));
        },
      ),
    ).toBe('Home');
  });

  it('uses the home icon only for the homepage', async () => {
    const onPage = (id: string) =>
      itemOn(
        `/editor/canvas_page/${id}`,
        '/editor/:entityType/:entityId',
        (store) => {
          store.dispatch(setHomepagePath('/page/1'));
          // Seed the first page of the pages list, which the hook reads.
          store.dispatch(
            contentApi.util.upsertQueryData(
              'getContentList',
              { entityType: 'canvas_page', search: '', offset: 0 },
              {
                items: [{ id: 1, internalPath: '/page/1' }],
              } as Parameters<
                typeof contentApi.util.upsertQueryData<'getContentList'>
              >[2],
            ),
          );
        },
      );
    const homepage = onPage('1');
    const otherPage = onPage('2');
    await waitFor(() => expect(homepage.current.Icon).toBe(HomeIcon));
    expect(otherPage.current.Icon).toBe(FileTextIcon);
  });
});
