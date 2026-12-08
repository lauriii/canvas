import { readFileSync } from 'node:fs';
import { getRootDir } from '@drupal-canvas/test-utils';

/**
 * Returns the major and minor version of the Drupal core the tests run on.
 *
 * Reads the version from `core/lib/Drupal.php` in the Drupal root.
 */
export function drupalCoreVersion(): [number, number] {
  const drupalPhp = readFileSync(`${getRootDir()}/core/lib/Drupal.php`, 'utf8');
  const match = drupalPhp.match(/const VERSION = '(\d+)\.(\d+)/);
  if (!match) {
    throw new Error('Unable to find the Drupal core version.');
  }
  return [Number(match[1]), Number(match[2])];
}

/**
 * Checks whether the tests run on the given Drupal core version or later.
 */
export function isDrupalCoreAtLeast(major: number, minor = 0): boolean {
  const [coreMajor, coreMinor] = drupalCoreVersion();
  return coreMajor > major || (coreMajor === major && coreMinor >= minor);
}
