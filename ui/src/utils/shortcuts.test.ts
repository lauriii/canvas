import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getAltLabel,
  getShortcutLabel,
  isMacPlatform,
} from '@/utils/shortcuts';

describe('getShortcutLabel and getAltLabel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads ⌘K and ⌥↵ on a Mac', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    expect(isMacPlatform()).toBe(true);
    expect(getShortcutLabel('K')).toBe('⌘K');
    expect(getAltLabel('↵')).toBe('⌥↵');
  });

  it('reads Ctrl K and Alt ↵ elsewhere', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    expect(isMacPlatform()).toBe(false);
    expect(getShortcutLabel('K')).toBe('Ctrl K');
    expect(getAltLabel('↵')).toBe('Alt ↵');
  });
});
