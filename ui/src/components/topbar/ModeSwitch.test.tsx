import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import ModeSwitch from '@/components/topbar/ModeSwitch';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

const Location = () => (
  <div data-testid="location">{useLocation().pathname}</div>
);

const renderSwitch = (location = '/') => {
  const store = makeStore();
  render(
    <AppWrapper store={store} location={location} path="*">
      <ModeSwitch />
      <Location />
    </AppWrapper>,
  );
  return store;
};

describe('ModeSwitch', () => {
  beforeEach(() => {
    mocks.permissions = [];
    mocks.settings = {
      contentEntityCreateOperations: { canvas_page: { canvas_page: 'Page' } },
    };
  });

  it('is absent for users without build permissions', () => {
    renderSwitch();
    expect(screen.queryByRole('radio', { name: 'Edit' })).toBeNull();
  });

  it('defaults to edit mode for users who can create content', () => {
    mocks.permissions = ['brandKit'];
    renderSwitch();
    expect(screen.getByRole('radio', { name: 'Edit' })).toBeChecked();
  });

  it('defaults to build mode for users who cannot create content', () => {
    mocks.permissions = ['codeComponents'];
    mocks.settings = {};
    renderSwitch();
    expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();
  });

  it('leaves a build route when switching to edit mode', () => {
    mocks.permissions = ['contentTemplates'];
    const store = renderSwitch('/template/node/article/full');
    expect(screen.getByRole('radio', { name: 'Build' })).toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: 'Edit' }));

    expect(store.getState().primaryPanel.mode).toBe('edit');
    expect(screen.getByTestId('location')).toHaveTextContent('/editor');
    expect(screen.getByRole('radio', { name: 'Edit' })).toBeChecked();
  });
});
