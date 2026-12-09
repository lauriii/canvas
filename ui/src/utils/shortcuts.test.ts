import { afterEach, describe, expect, it, vi } from 'vitest';

import { getShortcutLabel, isMacPlatform } from '@/utils/shortcuts';

describe('getShortcutLabel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads ⌘K on a Mac', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    expect(isMacPlatform()).toBe(true);
    expect(getShortcutLabel('K')).toBe('⌘K');
  });

  it('reads Ctrl K elsewhere', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    expect(isMacPlatform()).toBe(false);
    expect(getShortcutLabel('K')).toBe('Ctrl K');
  });
});
