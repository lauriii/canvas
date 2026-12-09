import { useCallback, useSyncExternalStore } from 'react';

/**
 * Returns whether a CSS media query matches, and updates when it changes.
 *
 * Without matchMedia, e.g. in tests, it never matches.
 *
 * @param query
 *   A media query, e.g. "(max-width: 1099px)".
 */
const useMediaQuery = (query: string): boolean => {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    () => false,
  );
};

export default useMediaQuery;
