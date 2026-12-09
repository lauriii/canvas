import { useEffect, useRef } from 'react';

import useComponentSelection from '@/hooks/useComponentSelection';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { getCanvasSettings } from '@/utils/drupal-globals';

/**
 * Builds an object whose members always read the latest hook result.
 *
 * A function member is a stable wrapper that calls the latest function, so a
 * caller may keep it. Any other member is a getter for the latest value.
 */
function latestOf(ref: { current: Record<string, unknown> }) {
  const facade: Record<string, unknown> = {};
  Object.keys(ref.current).forEach((key) => {
    if (typeof ref.current[key] === 'function') {
      facade[key] = (...args: unknown[]) =>
        (ref.current[key] as (...args: unknown[]) => unknown)(...args);
    } else {
      Object.defineProperty(facade, key, {
        enumerable: true,
        get: () => ref.current[key],
      });
    }
  });
  return facade;
}

/**
 * Exposes the selection and navigation hooks to code outside the React tree.
 *
 * Sets `drupalSettings.canvas.componentSelectionUtils` and
 * `drupalSettings.canvas.navUtils` once, for extensions that predate the
 * extensions API. Their members act on the current route and layout. Rendered
 * once, under the router; Canvas' own code calls the hooks instead.
 */
const ExtensionUtilsFacade = () => {
  const componentSelection = useRef<Record<string, unknown>>({});
  componentSelection.current = useComponentSelection();
  const editorNavigation = useRef<Record<string, unknown>>({});
  editorNavigation.current = useEditorNavigation();

  useEffect(() => {
    const canvasSettings = getCanvasSettings();
    canvasSettings.componentSelectionUtils = latestOf(componentSelection);
    canvasSettings.navUtils = latestOf(editorNavigation);
  }, []);

  return null;
};

export default ExtensionUtilsFacade;
