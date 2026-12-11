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

  it('does not render an editor link for Global CSS publish errors', () => {
    renderReviewErrors({
      errors: [
        {
          code: 3,
          detail:
            'When publishing components you must also publish the Global CSS and any pending Brand kit changes. Please select them and retry.',
          source: {
            pointer: 'asset_library:global',
          },
          meta: {
            entity_type: 'asset_library',
            entity_id: 'global',
            label: 'Global CSS',
          },
        },
      ],
    });

    expect(screen.getByText('Global CSS')).toBeInTheDocument();
    expect(screen.getByTestId('publish-error-detail')).toHaveTextContent(
      'you must also publish the Global CSS',
    );
    expect(screen.queryByTestId('publish-error-link')).not.toBeInTheDocument();
  });

  it('does not render an editor link for staged config update publish errors', () => {
    renderReviewErrors({
      errors: [
        {
          code: 0,
          detail: 'The homepage could not be updated.',
          source: { pointer: 'staged_config_update:canvas_change_homepage' },
          meta: {
            entity_type: 'staged_config_update',
            entity_id: 'canvas_change_homepage',
            label: 'Update homepage',
          },
        },
      ],
    });

    expect(screen.getByText('Update homepage')).toBeInTheDocument();
    expect(screen.getByTestId('publish-error-detail')).toHaveTextContent(
      'The homepage could not be updated.',
    );
    expect(screen.queryByTestId('publish-error-link')).not.toBeInTheDocument();
  });

  it('links code component publish errors to the code editor', () => {
    renderReviewErrors({
      errors: [
        {
          code: 2,
          detail: 'Component publish failed.',
          source: {
            pointer: 'js_component:hero_banner',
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
      '/code-editor/component/hero_banner',
    );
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
            entity_type: 'canvas_page',
            entity_id: 1,
            label: 'Home',
          },
        },
      ],
    });

    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByTestId('publish-error-link')).toHaveAttribute(
      'href',
      `/editor/canvas_page/1/component/${componentUuid}`,
    );
  });
});
