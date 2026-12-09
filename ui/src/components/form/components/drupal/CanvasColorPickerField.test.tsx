import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import CanvasColorPickerField from '@/components/form/components/drupal/CanvasColorPickerField';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/features/brandKit/hooks/useBrandKitColors', () => ({
  useBrandKitColors: () => ({ colors: [], isLoading: false }),
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetFoldersQuery: () => ({ data: undefined, isLoading: false }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderField = () => {
  render(
    <AppWrapper store={makeStore()} location="/editor/canvas_page/3" path="*">
      <CanvasColorPickerField value="" mode="kit-only" />
      <Location />
    </AppWrapper>,
  );
  fireEvent.click(screen.getByRole('button', { name: /currentColor/ }));
};

describe('CanvasColorPickerField', () => {
  beforeEach(() => {
    mocks.permissions = ['brandKit'];
  });

  it('offers "Edit brand kit" under "Change for all pages"', () => {
    renderField();

    const group = screen.getByRole('group', { name: 'Change for all pages' });
    fireEvent.click(
      within(group).getByRole('button', { name: 'Edit brand kit' }),
    );
    // The brand kit is a Build section, which leads back to the page.
    // @cspell:ignore Feditor Fcanvas
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/build\/brand-kit\?from=%2Feditor%2Fcanvas_page%2F3$/,
    );
  });

  it('offers no link to the brand kit without permission', () => {
    mocks.permissions = [];
    renderField();

    expect(screen.getByText('Brand kit')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Change for all pages' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit brand kit' })).toBeNull();
  });
});
