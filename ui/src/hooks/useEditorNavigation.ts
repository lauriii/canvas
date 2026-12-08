import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { getCanvasSettings } from '@/utils/drupal-globals';
import { setPreviewEntityIdInPathname } from '@/utils/route-utils';

import type { NavigateOptions } from 'react-router';
import type { TemplateViewMode } from '@/services/componentAndLayout';

const canvasSettings = getCanvasSettings();

/**
 * Minimal template view mode properties needed for navigation.
 * Extracts only the essential fields from TemplateViewMode required to construct a route.
 */
export type TemplateViewModeNavigation = Pick<
  TemplateViewMode,
  'entityType' | 'bundle' | 'viewMode'
> & {
  suggestedPreviewEntityId?: number | string | null;
};

/**
 * Hook for editor navigation functions.
 *
 * Provides a unified API for navigating between different editor views:
 * - Entity editor (e.g., nodes, blocks)
 * - Template editor (for view modes)
 * - Pattern editor (for patterns)
 * - No-code component editor (for patterns converted to components)
 * - Code editor (for custom components)
 *
 * Exposes navigation utilities globally via `canvasSettings.navUtils`.
 */
export function useEditorNavigation() {
  const navigate = useNavigate();
  const location = useLocation();

  /**
   * Updates the preview entity ID in the current template editor route.
   * Preserves any existing component selection in the path.
   * Only works for template editor routes (/template/:entityType/:bundle/:viewMode).
   *
   * @param entityId - The entity ID to set as the preview entity (optional)
   * @throws {Error} If the current route is not a template editor route
   */
  const setTemplatePreviewEntityId = useCallback(
    (entityId?: string | number) => {
      const newPath = setPreviewEntityIdInPathname(location.pathname, entityId);
      navigate(newPath);
    },
    [navigate, location.pathname],
  );

  /**
   * Constructs a URL path for the entity editor.
   * @param entityType - The type of entity (e.g., 'node', 'block').
   * @param entityId - The ID of the entity to edit.
   * @returns The URL path string, or empty string if parameters are missing.
   */
  const urlForEditor = useCallback(
    (entityType?: string, entityId?: string | number) => {
      if (!entityType || !entityId) {
        console.warn(
          '[useEditorNavigation] urlForEditor called with undefined parameters:',
          { entityType, entityId },
        );
        return '';
      }
      return `/editor/${entityType}/${entityId}`;
    },
    [],
  );

  /**
   * Constructs a URL path for the template editor.
   * @param viewMode - The template view mode containing entityType, bundle, viewMode,
   *                   and optionally a suggested preview entity ID.
   * @returns The URL path string, or empty string if viewMode is incomplete.
   */
  const urlForTemplateEditor = useCallback(
    (viewMode?: TemplateViewModeNavigation) => {
      if (!viewMode?.entityType || !viewMode?.bundle || !viewMode?.viewMode) {
        console.warn(
          '[useEditorNavigation] urlForTemplateEditor called with undefined or incomplete viewMode:',
          viewMode,
        );
        return '';
      }
      return `/template/${viewMode.entityType}/${viewMode.bundle}/${viewMode.viewMode}/${viewMode.suggestedPreviewEntityId || ''}`;
    },
    [],
  );

  /**
   * Constructs a URL path for the pattern editor.
   * @param patternId - The ID of the pattern to edit.
   * @returns The URL path string, or empty string if patternId is missing.
   */
  const urlForPatternEditor = useCallback((patternId?: string) => {
    if (!patternId) {
      console.warn(
        '[useEditorNavigation] urlForPatternEditor called with undefined patternId',
      );
      return '';
    }
    return `/pattern/${patternId}`;
  }, []);

  /**
   * Constructs a URL path for the no-code component editor.
   * @param patternId - The ID of the synced pattern that is the component.
   * @returns The URL path string, or empty string if patternId is missing.
   */
  const urlForNoCodeComponentEditor = useCallback((patternId?: string) => {
    if (!patternId) {
      console.warn(
        '[useEditorNavigation] urlForNoCodeComponentEditor called with undefined patternId',
      );
      return '';
    }
    return `/component/${patternId}`;
  }, []);

  /**
   * Constructs a URL path for the code editor.
   * @param machineName - The machine name of the component to edit.
   * @returns The URL path string, or empty string if machineName is missing.
   */
  const urlForCodeEditor = useCallback((machineName?: string) => {
    if (!machineName) {
      console.warn(
        '[useEditorNavigation] urlForCodeEditor called with undefined machineName',
      );
      return '';
    }
    return `/code-editor/component/${machineName}`;
  }, []);

  /**
   * Navigates to the entity editor for a given entity.
   * @param entityType - The type of entity (e.g., 'node', 'canvas_page').
   * @param entityId - The ID of the entity to edit.
   * @param options - Optional React Router navigation options.
   */
  const navigateToEditor = useCallback(
    (
      entityType?: string,
      entityId?: string | number,
      options?: NavigateOptions,
    ) => {
      if (!entityType || !entityId) {
        console.warn(
          '[useEditorNavigation] navigateToEditor called with undefined parameters:',
          { entityType, entityId },
        );
        return;
      }
      navigate(urlForEditor(entityType, entityId), options);
    },
    [navigate, urlForEditor],
  );

  /**
   * Navigates to the template editor for a given view mode.
   * @param viewMode - The template view mode containing entityType, bundle, viewMode.
   * @param options - Optional React Router navigation options.
   */
  const navigateToTemplateEditor = useCallback(
    (viewMode?: TemplateViewModeNavigation, options?: NavigateOptions) => {
      if (!viewMode?.entityType || !viewMode?.bundle || !viewMode?.viewMode) {
        console.warn(
          '[useEditorNavigation] navigateToTemplateEditor called with undefined or incomplete viewMode:',
          viewMode,
        );
        return;
      }
      navigate(urlForTemplateEditor(viewMode), options);
    },
    [navigate, urlForTemplateEditor],
  );

  /**
   * Navigates to the pattern editor for a given pattern.
   * @param patternId - The ID of the pattern to edit.
   * @param options - Optional React Router navigation options.
   */
  const navigateToPatternEditor = useCallback(
    (patternId?: string, options?: NavigateOptions) => {
      if (!patternId) {
        console.warn(
          '[useEditorNavigation] navigateToPatternEditor called with undefined patternId',
        );
        return;
      }
      navigate(urlForPatternEditor(patternId), options);
    },
    [navigate, urlForPatternEditor],
  );

  /**
   * Navigates to the no-code component editor for a given component.
   * @param patternId - The ID of the synced pattern that is the component.
   * @param options - Optional React Router navigation options.
   */
  const navigateToNoCodeComponentEditor = useCallback(
    (patternId?: string, options?: NavigateOptions) => {
      if (!patternId) {
        console.warn(
          '[useEditorNavigation] navigateToNoCodeComponentEditor called with undefined patternId',
        );
        return;
      }
      navigate(urlForNoCodeComponentEditor(patternId), options);
    },
    [navigate, urlForNoCodeComponentEditor],
  );

  /**
   * Navigates to the code editor for a given component.
   * @param machineName - The machine name of the component to edit.
   * @param options - Optional React Router navigation options.
   */
  const navigateToCodeEditor = useCallback(
    (machineName?: string, options?: NavigateOptions) => {
      if (!machineName) {
        console.warn(
          '[useEditorNavigation] navigateToCodeEditor called with undefined machineName',
        );
        return;
      }
      navigate(urlForCodeEditor(machineName), options);
    },
    [navigate, urlForCodeEditor],
  );

  /**
   * Collection of all navigation utilities provided by this hook.
   * Also exposed globally via canvasSettings.navUtils for external access.
   */
  const editorNavUtils = {
    setTemplatePreviewEntityId,
    urlForEditor,
    urlForTemplateEditor,
    urlForPatternEditor,
    urlForNoCodeComponentEditor,
    urlForCodeEditor,
    navigateToEditor,
    navigateToTemplateEditor,
    navigateToPatternEditor,
    navigateToNoCodeComponentEditor,
    navigateToCodeEditor,
  };

  // Expose navigation utilities globally so external code can access them
  canvasSettings.navUtils = editorNavUtils;

  return editorNavUtils;
}

export default useEditorNavigation;
