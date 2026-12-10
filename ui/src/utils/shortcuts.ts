/**
 * Whether the user is on a Mac, where shortcuts use ⌘ rather than Ctrl.
 */
export const isMacPlatform = (): boolean => {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ?? navigator.platform;
  return /mac|iphone|ipad/i.test(platform ?? '');
};

/**
 * Returns how a shortcut with the platform's command key reads, e.g. "⌘K"
 * on a Mac and "Ctrl K" elsewhere.
 *
 * It matches react-hotkeys-hook's "mod" modifier.
 *
 * @param key
 *   The key pressed with the command key, e.g. "K".
 */
export const getShortcutLabel = (key: string): string =>
  isMacPlatform() ? `⌘${key}` : `Ctrl ${key}`;

/**
 * Returns how a key pressed with Option (Alt) reads, e.g. "⌥↵" on a Mac and
 * "Alt ↵" elsewhere.
 *
 * @param key
 *   The key pressed with Option, e.g. "↵".
 */
export const getAltLabel = (key: string): string =>
  isMacPlatform() ? `⌥${key}` : `Alt ${key}`;
