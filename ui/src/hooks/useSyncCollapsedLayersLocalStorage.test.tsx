import { afterEach, describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setCollapsedLayers } from '@/features/ui/uiSlice';
import useSyncCollapsedLayersLocalStorage from '@/hooks/useSyncCollapsedLayersLocalStorage';

const Sync = () => {
  useSyncCollapsedLayersLocalStorage();
  return null;
};

const collapseOn = (location: string, path: string) => {
  const store = makeStore();
  render(
    <AppWrapper store={store} location={location} path={path}>
      <Sync />
    </AppWrapper>,
  );
  act(() => {
    store.dispatch(setCollapsedLayers(['some-uuid']));
  });
};

describe('useSyncCollapsedLayersLocalStorage', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('keeps the collapsed layers of each pattern apart', () => {
    collapseOn('/pattern/card', '/pattern/:patternId');

    expect(
      window.localStorage.getItem('Canvas.collapsedLayers.pattern.card'),
    ).toBe('["some-uuid"]');
    expect(
      window.localStorage.getItem('Canvas.collapsedLayers.pattern.hero'),
    ).toBeNull();
    expect(
      window.localStorage.getItem('Canvas.collapsedLayers.undefined.undefined'),
    ).toBeNull();
  });

  it('keeps the key of a page as it was', () => {
    collapseOn('/editor/canvas_page/1', '/editor/:entityType/:entityId');

    expect(
      window.localStorage.getItem('Canvas.collapsedLayers.canvas_page.1'),
    ).toBe('["some-uuid"]');
  });
});
