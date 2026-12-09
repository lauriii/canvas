import { beforeEach, describe, expect, it, vi } from 'vitest';

import { brandKitTaskLocation } from '@/features/brandKit/useBrandKitTask';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fnode

const mocks = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => ({}),
}));

describe('brandKitTaskLocation', () => {
  beforeEach(() => {
    mocks.permissions = ['brandKit'];
  });

  it('opens the brand kit section, with the page as ?from=', () => {
    expect(brandKitTaskLocation('/editor/node/3', '?task=brand-kit')).toBe(
      '/build/brand-kit?from=%2Feditor%2Fnode%2F3',
    );
  });

  it('keeps users who may not use the brand kit on the page', () => {
    mocks.permissions = [];
    expect(
      brandKitTaskLocation('/editor/node/3', '?task=brand-kit&preview=1'),
    ).toBe('/editor/node/3?preview=1');
  });
});
