import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import ReviewErrors from '@/components/review/ReviewErrors';
import {
  selectCodeComponentProperty,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import { deserializeProps } from '@/features/code-editor/utils/utils';
import {
  NodeType,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import NoCodeComponentPanel from '@/features/no-code-component/NoCodeComponentPanel';
import {
  selectSelectedComponentUuid,
  setSelection,
} from '@/features/ui/uiSlice';

import type { AppStore } from '@/app/store';
import type { ErrorResponse } from '@/services/pendingChangesApi';
import type { UnpublishedChange } from '@/types/Review';

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: (props: Record<string, unknown>) => (
    <svg data-testid="brand-kit-icon" {...props} />
  ),
}));

vi.mock('@/components/review/changes/ChangeIcon', () => ({
  default: ({ isComponent }: { isComponent?: boolean }) => (
    <span data-testid="change-icon" data-component={String(!!isComponent)} />
  ),
}));

// The Component panel is rendered with the props in the store, without the
// pattern editor that loads and saves them.
vi.mock('@/features/no-code-component/useNoCodeComponentSync', () => ({
  default: () => ({
    isLoaded: true,
    flushPendingSync: () => {},
    reservedPropNames: { names: [], message: '' },
    namedPropIds: new Set(),
    hasInvalidProps: false,
    slotNameErrors: new Map(),
  }),
}));
vi.mock('@/features/no-code-component/ComponentSlots', () => ({
  default: () => null,
}));

const renderReviewErrors = (
  errorState: ErrorResponse,
  {
    store = makeStore(),
    location = '/',
    path = '*',
    changes,
  }: {
    store?: AppStore;
    location?: string;
    path?: string;
    changes?: UnpublishedChange[];
  } = {},
) => {
  render(
    <AppWrapper store={store} location={location} path={path}>
      <ReviewErrors errorState={errorState} changes={changes} />
    </AppWrapper>,
  );
};

// The changes that tell the errors of "Promo" are about a component.
const componentChanges = [
  {
    pointer: 'pattern:promo',
    entity_type: 'pattern',
    entity_id: 'promo',
    isComponent: true,
  } as UnpublishedChange,
];

const slotError: ErrorResponse = {
  errors: [
    {
      code: 0,
      detail: 'Remove the content from the "Cards" slot.',
      source: { pointer: 'slots.cards' },
      meta: { entity_type: 'pattern', entity_id: 'promo', label: 'Promo' },
    },
  ],
};

describe('ReviewErrors', () => {
  it('does not render an editor link for Brand kit publish errors', () => {
    renderReviewErrors({
      errors: [
        {
          code: 3,
          detail:
            'When publishing components you must also publish the Global CSS and any pending Brand kit changes. Please select them and retry.',
          source: {
            pointer: 'brand_kit:global',
          },
          meta: {
            entity_type: 'brand_kit',
            entity_id: 'global',
            label: 'Global brand kit',
          },
        },
      ],
    });

    expect(screen.getByText('Brand kit')).toBeInTheDocument();
    expect(screen.queryByTestId('publish-error-link')).not.toBeInTheDocument();
  });

  it('keeps editor links for routable entity types', () => {
    const componentUuid = '7f0b0d6d-5ec6-4f1a-bf53-0c5df5e2d2a1';

    renderReviewErrors({
      errors: [
        {
          code: 2,
          detail: 'Component publish failed.',
          source: {
            pointer: `model.components.${componentUuid}`,
          },
          meta: {
            entity_type: 'js_component',
            entity_id: 'hero_banner',
            label: 'Hero banner',
          },
        },
      ],
    });

    expect(screen.getByText('Hero banner')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Go to the problem' }),
    ).toHaveAttribute(
      'href',
      `/editor/js_component/hero_banner/component/${componentUuid}`,
    );
  });

  it('links pattern errors to the pattern editor and renders their markup', () => {
    renderReviewErrors({
      errors: [
        {
          code: 0,
          detail:
            'The <em class="placeholder">&quot;Cards&quot;</em> slot must be empty.',
          source: {
            pointer: 'slots.cards',
          },
          meta: {
            entity_type: 'pattern',
            entity_id: 'promo',
            label: 'Promo',
          },
        },
      ],
    });

    expect(screen.getByTestId('publish-error-detail')).toHaveTextContent(
      'The "Cards" slot must be empty.',
    );
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      '/pattern/promo',
    );
  });

  it('links component errors to the component editor, with its icon', () => {
    renderReviewErrors(slotError, { changes: componentChanges });
    // The icon is the component icon, as in the change row.
    expect(screen.getByTestId('change-icon')).toHaveAttribute(
      'data-component',
      'true',
    );
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      '/component/promo',
    );
  });

  it('selects the content of a slot of the open component', () => {
    const store = makeStore();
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
                    id: 'section/content',
                    name: 'content',
                    components: [
                      {
                        nodeType: NodeType.Component,
                        uuid: 'heading',
                        type: 'sdc.canvas_test.heading@a',
                        slots: [],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        model: {},
        updatePreview: false,
        noCodeComponent: {
          props: {},
          required: [],
          slots: {
            cards: {
              label: 'Cards',
              componentUuid: 'section',
              slotName: 'content',
            },
          },
        },
      }),
    );
    renderReviewErrors(slotError, {
      store,
      location: '/component/promo',
      path: '/component/:patternId',
      changes: componentChanges,
    });
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      '/component/promo/component/heading',
    );
  });

  // An error about an example value focuses the example value, and other
  // errors about the prop focus its name.
  it.each([
    ['props.count.examples', 'prop-example'],
    ['props.count', 'prop-name'],
  ])(
    'shows the prop of the error at %s and closes the review',
    async (pointer, fieldId) => {
      const store = makeStore();
      store.dispatch(
        setCodeComponentProperty([
          'props',
          deserializeProps({
            title: { title: 'Title', type: 'string', examples: ['Hello'] },
            count: { title: 'Count', type: 'integer' },
          }),
        ]),
      );
      const countId = selectCodeComponentProperty('props')(store.getState())[1]
        .id;
      const onNavigate = vi.fn();
      render(
        <AppWrapper store={store} location="/component/promo" path="*">
          <ReviewErrors
            errorState={{
              errors: [
                {
                  code: 0,
                  detail: '"Count" is required, so it needs an example value.',
                  source: { pointer },
                  meta: {
                    entity_type: 'pattern',
                    entity_id: 'promo',
                    label: 'Promo',
                  },
                },
              ],
            }}
            changes={componentChanges}
            onNavigate={onNavigate}
          />
          <NoCodeComponentPanel />
        </AppWrapper>,
      );

      fireEvent.click(screen.getByRole('link', { name: 'Go to the problem' }));
      expect(onNavigate).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(document.getElementById(`${fieldId}-${countId}`)).toHaveFocus(),
      );
    },
  );

  it('clears the selection when the link names no component', () => {
    const store = makeStore();
    store.dispatch(setSelection({ items: ['heading'] }));
    renderReviewErrors(slotError, {
      store,
      location: '/component/promo/component/heading',
      path: '*',
      changes: componentChanges,
    });
    // The component editor's own path is not a component in the route.
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      '/component/promo',
    );
    fireEvent.click(screen.getByTestId('publish-error-link'));
    expect(selectSelectedComponentUuid(store.getState())).toBeUndefined();
  });
});
