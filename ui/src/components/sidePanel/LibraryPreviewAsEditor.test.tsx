import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  SeeAsEditorsButton,
  ViewingAsEditorNotice,
} from '@/components/sidePanel/LibraryPreviewAsEditor';
import {
  selectPreviewAsEditor,
  setPreviewAsEditor,
  setReturnTo,
} from '@/features/ui/uiSlice';

const permissions = new Set<string>();

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permissions.has(permission),
  hasAnyPermission: (list: string[]) => list.some((p) => permissions.has(p)),
  hasPermissions: (list: string[]) => list.every((p) => permissions.has(p)),
}));

const Location = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

// Where "See as editors" shows is covered by PrimaryPanel.test.tsx.
describe('ViewingAsEditorNotice', () => {
  beforeEach(() => {
    permissions.clear();
    permissions.add('codeComponents');
  });

  it('goes back to where "See as editors" was pressed', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Services' }),
    );
    render(
      <AppWrapper store={store} location="/pattern/hero" path="*">
        <SeeAsEditorsButton />
        <ViewingAsEditorNotice />
        <Location />
      </AppWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'See as editors' }));
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
    expect(screen.getByText('What editors can add here')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to Build' }));
    expect(selectPreviewAsEditor(store.getState())).toBe(false);
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/pattern\/hero$/,
    );
  });

  it('shows nothing when the preview was not started from "See as editors"', () => {
    // Such as from the top bar, which has its own "Stop".
    const store = makeStore();
    store.dispatch(setPreviewAsEditor(true));
    render(
      <AppWrapper store={store} location="/editor/canvas_page/7" path="*">
        <ViewingAsEditorNotice />
      </AppWrapper>,
    );

    expect(
      screen.queryByTestId('canvas-library-viewing-as-editor'),
    ).not.toBeInTheDocument();
  });

  it('shows nothing once the preview stops', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Services' }),
    );
    render(
      <AppWrapper store={store} location="/pattern/hero" path="*">
        <SeeAsEditorsButton />
        <ViewingAsEditorNotice />
      </AppWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'See as editors' }));
    expect(screen.getByText('What editors can add here')).toBeInTheDocument();
    act(() => {
      store.dispatch(setPreviewAsEditor(false));
    });
    expect(
      screen.queryByTestId('canvas-library-viewing-as-editor'),
    ).not.toBeInTheDocument();
  });

  it('offers no "See as editors" while no page is known', () => {
    render(
      <AppWrapper store={makeStore()} location="/pattern/hero" path="*">
        <SeeAsEditorsButton />
      </AppWrapper>,
    );

    expect(
      screen.queryByRole('button', { name: 'See as editors' }),
    ).not.toBeInTheDocument();
  });

  it('offers "See as editors" for the page a Build link came from', () => {
    const store = makeStore();
    render(
      <AppWrapper
        store={store}
        location="/pattern/hero?from=/editor/canvas_page/6"
        path="*"
      >
        <SeeAsEditorsButton />
        <Location />
      </AppWrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'See as editors' }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/editor/canvas_page/6',
    );
    expect(selectPreviewAsEditor(store.getState())).toBe(true);
  });
});
