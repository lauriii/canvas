import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { isMarkerComponentType } from '@/services/pageVariants';
import { getCanvasSettings } from '@/utils/drupal-globals';

import type { ComponentsList } from '@/types/Component';

/**
 * Which components the Library lists, given the headless frontends.
 */
export type ComponentVisibility =
  | 'all'
  | 'external-only'
  | 'non-external-only'
  | 'non-external-and-fallback-external';

/**
 * Returns which components the Library lists.
 *
 * With an active headless frontend, only its external components are listed.
 * Without access to the headless preview, external components are left out.
 *
 * @returns
 *   - `visibility`: which components to list.
 *   - `externalComponentsOnly`: whether only the active headless frontend's
 *     components are listed, which also limits the patterns.
 */
export const useLibraryComponentVisibility = (): {
  visibility: ComponentVisibility;
  externalComponentsOnly: boolean;
} => {
  const headlessSettings = useCanvasHeadlessSettings();
  const canAccessHeadlessPreview =
    getCanvasSettings().canAccessHeadlessPreview === true;
  const externalComponentsOnly =
    canAccessHeadlessPreview && (headlessSettings?.frontends.length ?? 0) > 0;
  const visibility: ComponentVisibility = !canAccessHeadlessPreview
    ? 'non-external-only'
    : externalComponentsOnly
      ? 'external-only'
      : 'non-external-and-fallback-external';
  return { visibility, externalComponentsOnly };
};

/**
 * Leaves out the components the Library does not list.
 *
 * Markers (e.g. the page variant "Page content" marker) are intrinsic
 * placeholders managed by Canvas: they are never listed. The others are
 * listed according to the visibility.
 *
 * @param components
 *   The components.
 * @param visibility
 *   Which components to list.
 * @param activeFrontendComponentIds
 *   The components the active headless frontend synced, or null when no
 *   headless frontend restricts the Library.
 */
export const filterLibraryComponents = (
  components: ComponentsList,
  visibility: ComponentVisibility,
  activeFrontendComponentIds: Set<string> | null,
): ComponentsList =>
  Object.fromEntries(
    Object.entries(components).filter(([id, component]) => {
      if (isMarkerComponentType(id)) {
        return false;
      }
      if (visibility === 'all') {
        return true;
      }
      if (visibility === 'external-only') {
        return (
          component.library === 'primary_components' &&
          component.type === 'external' &&
          (activeFrontendComponentIds === null ||
            activeFrontendComponentIds.has(component.id))
        );
      }
      if (visibility === 'non-external-only') {
        return (
          component.library !== 'primary_components' ||
          component.type !== 'external'
        );
      }
      return (
        component.library !== 'primary_components' ||
        component.type !== 'external' ||
        component.hasFallbackImplementation === true
      );
    }),
  );
