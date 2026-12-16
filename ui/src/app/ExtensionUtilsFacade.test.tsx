import { Provider } from 'react-redux';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';

import ExtensionUtilsFacade, {
  selectComponent,
} from '@/app/ExtensionUtilsFacade';
import { makeStore } from '@/app/store';
import { selectSelection } from '@/features/ui/uiSlice';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { NavigateFunction } from 'react-router';

describe('ExtensionUtilsFacade', () => {
  afterEach(() => {
    delete getCanvasSettings().componentSelectionUtils;
    delete getCanvasSettings().navUtils;
  });

  it('keeps a stable object whose kept functions act on the current route', () => {
    const store = makeStore();
    const router: { navigate?: NavigateFunction; pathname?: string } = {};
    const RouterProbe = () => {
      router.navigate = useNavigate();
      router.pathname = useLocation().pathname;
      return null;
    };

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/editor/canvas_page/1']}>
          <ExtensionUtilsFacade />
          <RouterProbe />
        </MemoryRouter>
      </Provider>,
    );

    // An extension keeps the object and one of its functions.
    const keptUtils = getCanvasSettings().componentSelectionUtils;
    const keptSetSelectedComponent = keptUtils.setSelectedComponent;

    act(() => router.navigate!('/editor/canvas_page/2'));
    act(() => keptSetSelectedComponent('a-uuid'));

    // The kept function navigates from the route the editor is on now, not
    // from the route of the render that created it.
    expect(router.pathname).toBe('/editor/canvas_page/2/component/a-uuid');
    expect(selectSelection(store.getState()).items).toEqual(['a-uuid']);
    // Value members read the latest hook result.
    expect(keptUtils.selectedComponent).toBe('a-uuid');
    // The re-renders did not replace the object.
    expect(getCanvasSettings().componentSelectionUtils).toBe(keptUtils);

    act(() =>
      getCanvasSettings().componentSelectionUtils.unsetSelectedComponent(),
    );
    expect(router.pathname).toBe('/editor/canvas_page/2');
    expect(selectSelection(store.getState()).items).toEqual([]);

    // The extensions API's select command acts on the current route too.
    act(() => router.navigate!('/editor/canvas_page/3'));
    act(() => selectComponent('b-uuid'));
    expect(router.pathname).toBe('/editor/canvas_page/3/component/b-uuid');
    expect(selectSelection(store.getState()).items).toEqual(['b-uuid']);
  });
});
