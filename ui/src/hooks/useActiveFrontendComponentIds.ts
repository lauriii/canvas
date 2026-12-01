import { useMemo } from 'react';
import { skipToken } from '@reduxjs/toolkit/query';

import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { useGetFrontendsQuery } from '@/services/headlessFrontends';

const normalizeFrontendUrl = (frontendUrl: string) => {
  const frontend = new URL(frontendUrl);
  return `${frontend.origin}${frontend.pathname === '/' ? '' : frontend.pathname}`;
};

/**
 * Returns the IDs of the components the active headless frontend synced.
 *
 * The set is null when no headless frontend is active, meaning no frontend
 * restricts the Library.
 */
export function useActiveFrontendComponentIds() {
  const headlessSettings = useCanvasHeadlessSettings();
  const {
    data: configuredFrontends,
    error,
    isLoading,
  } = useGetFrontendsQuery(headlessSettings ? undefined : skipToken);
  const componentIds = useMemo(() => {
    if (!headlessSettings) {
      return null;
    }
    const activeFrontend = configuredFrontends?.frontends.find(
      (frontend) =>
        normalizeFrontendUrl(frontend.url) === headlessSettings.frontendUrl,
    );
    return new Set(activeFrontend?.components ?? []);
  }, [configuredFrontends, headlessSettings]);
  return { componentIds, error, isLoading };
}
