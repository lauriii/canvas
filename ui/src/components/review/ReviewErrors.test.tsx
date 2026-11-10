import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import ReviewErrors from '@/components/review/ReviewErrors';

import type { ErrorResponse } from '@/services/pendingChangesApi';

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: (props: Record<string, unknown>) => (
    <svg data-testid="brand-kit-icon" {...props} />
  ),
}));

const renderReviewErrors = (errorState: ErrorResponse) => {
  const store = makeStore();

  render(
    <AppWrapper store={store} location="/" path="*">
      <ReviewErrors errorState={errorState} />
    </AppWrapper>,
  );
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

  it('lists a workspace-level error that names no entity', () => {
    renderReviewErrors({
      errors: [
        {
          detail:
            'The Main Canvas workspace workspace can not be published because it contains 1 item in an unpublished moderation state.',
          source: {
            pointer: 'workspace',
          },
        },
      ],
    });

    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.getByTestId('publish-error-detail')).toHaveTextContent(
      'unpublished moderation state',
    );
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
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      `/editor/js_component/hero_banner/component/${componentUuid}`,
    );
  });

  // Asserts that errors not tied to a specific entity (such as discarded keys,
  // validation errors, or server errors) increment the error count in the header
  // without rendering a specific row detail in the error list.
  it.each([
    [
      'a code 11 error for a key discarded since the review',
      {
        code: 11,
        detail: 'This change was discarded or published after the review.',
        source: { pointer: 'canvas_page:2:en' },
      },
    ],
    [
      'a violation that names no entity',
      {
        detail: 'This value is not valid.',
        source: { pointer: 'title.0.value' },
      },
    ],
    [
      'a server error',
      {
        detail: 'Something went wrong.',
        source: { pointer: 'error' },
      },
    ],
  ])('counts but does not list %s', (_name, error) => {
    renderReviewErrors({ errors: [error] });

    expect(screen.getByText(/1 Error/)).toBeInTheDocument();
    expect(screen.queryByText(error.detail)).not.toBeInTheDocument();
  });

  // Asserts that server responses containing plain error strings (such as a 403
  // response formatted as `{"errors": ["<message>"]}`) are counted toward the total
  // without rendering individual rows in the error list.
  it('counts but does not list string errors from a 403', () => {
    renderReviewErrors({
      errors: ['You do not have permission to publish.'] as any,
    });

    expect(screen.getByText(/1 Error/)).toBeInTheDocument();
    expect(
      screen.queryByText('You do not have permission to publish.'),
    ).not.toBeInTheDocument();
  });

  // Asserts that boundary refusal codes (code 9 and 10) pointing specifically to
  // the 'workspace' resource are explicitly rendered in the error list.
  it.each([
    [9, 'The workspace no longer exists.'],
    [10, 'The active workspace is not the one the request names.'],
  ])('lists the workspace error with code %i', (code, detail) => {
    renderReviewErrors({
      errors: [{ code, detail, source: { pointer: 'workspace' } }],
    });

    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.getByText(detail)).toBeInTheDocument();
  });
});
