import { createContext, useCallback, useContext } from 'react';
import { useLocation } from 'react-router';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectPreviewAsEditor,
  setPreviewAsEditor,
} from '@/features/ui/uiSlice';
import { canBuild, getRouteMode } from '@/hooks/useWorkspaceMode';
import { hasPermission as userHasPermission } from '@/utils/permissions';

/**
 * The permissions to change the parts that pages share.
 *
 * "Preview as editor" sets them aside in Edit, so builders see Edit as a user
 * without them does: no "Change for all pages" or "Change for new uses" links,
 * no Edit/Build switch, and locked template rows that say to ask a site
 * builder.
 */
export const SHARED_PART_PERMISSIONS = [
  'codeComponents',
  'contentTemplates',
  'pageVariants',
  'brandKit',
  'components',
  'patterns',
];

/**
 * Previews what it wraps as an editor, wherever it is rendered.
 *
 * Build's Editors' library shows Edit's Add panel in a sheet with it, so the
 * panel leaves out what editors don't get, though the route is Build's. It
 * only shows: Library rows in it can't be inserted or dragged, and have no
 * menu.
 *
 * @see SeeAsEditorsSheet
 */
export const PreviewAsEditorScope = createContext(false);

/**
 * Returns whether builders preview Edit as an editor, and how to change it.
 *
 * Builders turn it on from the mode switch area, and it lasts for the browser
 * tab's session until they turn it off. It only applies to Edit routes: Build
 * stays as it is. It changes what the UI shows, not what the server allows.
 *
 * Edit's links to shared parts use hasPermission() from this hook instead of
 * the one in utils/permissions, so they hide while previewing. Inside a
 * PreviewAsEditorScope, it always previews.
 *
 * @see SHARED_PART_PERMISSIONS
 */
const usePreviewAsEditor = () => {
  const dispatch = useAppDispatch();
  const { pathname, search } = useLocation();
  const isOn = useAppSelector(selectPreviewAsEditor);
  const isScoped = useContext(PreviewAsEditorScope);
  // The brand kit opened over a page keeps the page's tools, so the preview
  // follows the route, not a task opened over it.
  const isEditRoute = getRouteMode(pathname, search) === 'edit';
  const canPreviewAsEditor =
    isEditRoute && canBuild() && !pathname.startsWith('/segments');
  const isPreviewingAsEditor = (isOn && canPreviewAsEditor) || isScoped;

  const hasPermission = useCallback(
    (permission: string): boolean =>
      !(isPreviewingAsEditor && SHARED_PART_PERMISSIONS.includes(permission)) &&
      userHasPermission(permission),
    [isPreviewingAsEditor],
  );

  const setPreview = useCallback(
    (on: boolean) => dispatch(setPreviewAsEditor(on)),
    [dispatch],
  );

  return {
    canPreviewAsEditor,
    isPreviewingAsEditor,
    setPreviewAsEditor: setPreview,
    hasPermission,
  };
};

export default usePreviewAsEditor;
