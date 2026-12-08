import { Provider } from 'react-redux';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import ComponentInstanceForm from '@/components/ComponentInstanceForm';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import { setSelection } from '@/features/ui/uiSlice';

import type { LayoutModelSliceState } from '@/features/layout/layoutModelSlice';

// Hook results are stable between renders, as in the app, so the form's
// effect only runs again when the layout or selection changes.
const mocks = vi.hoisted(() => ({
  errorBoundary: { showBoundary: () => {} },
  navigateToNoCodeComponentEditor: vi.fn(),
  componentsQuery: {
    data: {
      'no_code.banner': {
        id: 'no_code.banner',
        name: 'Banner',
        source: 'No-code component',
        propSources: {},
      },
      'no_code.card': {
        id: 'no_code.card',
        name: 'Card',
        source: 'No-code component',
        propSources: {
          heading: {
            required: false,
            jsonSchema: { type: 'string' },
            sourceType: 'static:field_item:string',
            expression: 'ℹ︎string␟value',
          },
        },
      },
    },
  },
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => mocks.errorBoundary,
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({
    navigateToNoCodeComponentEditor: mocks.navigateToNoCodeComponentEditor,
  }),
}));

vi.mock('@/utils/permissions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hasPermission: (permission: string) => permission === 'patterns',
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetComponentsQuery: () => mocks.componentsQuery,
}));

vi.mock('@/services/componentInstanceForm', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetComponentInstanceFormQuery: () => ({ isFetching: false }),
}));

const layoutModel = (
  resolved: Record<string, unknown>,
  type = 'no_code.banner@a',
): LayoutModelSliceState =>
  ({
    layout: [
      {
        nodeType: NodeType.Region,
        id: 'content',
        name: 'Content',
        components: [
          {
            nodeType: NodeType.Component,
            uuid: 'banner',
            type,
            slots: [],
          },
        ],
      },
    ],
    model: { banner: { resolved } },
    updatePreview: false,
  }) as LayoutModelSliceState;

describe('ComponentInstanceForm', () => {
  let store: ReturnType<typeof makeStore>;
  const renderForm = () =>
    render(
      <Provider store={store}>
        <ComponentInstanceForm />
      </Provider>,
    );

  beforeEach(() => {
    store = makeStore({});
    store.dispatch(setInitialLayoutModel(layoutModel({})));
    store.dispatch(setSelection({ items: ['banner'] }));
  });

  it('keeps saying a no-code component has no settings after the layout updates', () => {
    renderForm();
    const noSettings = () =>
      expect(
        screen.getByTestId('canvas-no-code-component-no-props'),
      ).toHaveTextContent('This component has no settings.');
    noSettings();

    // A preview update replaces the model while the component stays selected.
    act(() => {
      store.dispatch(setInitialLayoutModel(layoutModel({ updated: true })));
    });
    noSettings();
  });

  it('offers to edit the component from its settings', () => {
    const { unmount } = renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Edit component' }));
    expect(mocks.navigateToNoCodeComponentEditor).toHaveBeenLastCalledWith(
      'banner',
    );
    unmount();

    // An instance with props shows the button above its settings.
    act(() => {
      store.dispatch(
        setInitialLayoutModel(
          layoutModel({ heading: 'Hello' }, 'no_code.card@a'),
        ),
      );
    });
    renderForm();
    expect(
      screen.queryByTestId('canvas-no-code-component-no-props'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit component' }));
    expect(mocks.navigateToNoCodeComponentEditor).toHaveBeenLastCalledWith(
      'card',
    );
  });
});
