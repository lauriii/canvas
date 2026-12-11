import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import { setHtml, setSnapshotHTML } from '@/features/pagePreview/previewSlice';
import { clearSelection, setSelection } from '@/features/ui/uiSlice';
import { useUndoRedo } from '@/hooks/useUndoRedo';
import { removeComponentFromPathname } from '@/utils/route-utils';

import {
  initialState,
  selectIsInitialized,
  selectLayout,
  setInitialLayoutModel,
} from './layoutModelSlice';
import { findComponentByUuid } from './layoutUtils';

// The preview swaps in a loaded document only if it has content, so an empty
// string would keep the previous entity's preview on screen.
const BLANK_PREVIEW_HTML =
  '<!DOCTYPE html><html><head></head><body></body></html>';

/**
 * Starts the editor over each time the route switches to another entity.
 *
 * @param entityKey
 *   Identifies the edited entity, or is undefined while the route names none.
 * @param refetch
 *   Fetches the entity's layout again.
 */
export function useEditorLayoutLoader(
  entityKey: string | undefined,
  refetch: () => unknown,
) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const navigate = useNavigate();
  const location = useLocation();
  const locationRef = useRef(location);
  locationRef.current = location;
  const isInitialized = useAppSelector(selectIsInitialized);
  const { componentId } = useParams();
  const { dispatchClearUndoRedoHistory } = useUndoRedo();
  const requestedAt = useRef(0);
  // Read when the entity changes, so that selecting a component, which
  // changes the route, does not start the editor over.
  const componentIdRef = useRef(componentId);
  componentIdRef.current = componentId;

  useEffect(() => {
    // On mount, the query first returns the response cached by an earlier
    // visit, before the refetch starts. That response predates any autosave
    // made since, so it must not initialize the editor.
    requestedAt.current = Date.now();
    // Until the entity's layout loads, the editor shows nothing of the previous
    // entity. Its tree and preview would otherwise stay editable, and edits
    // made to them are never saved.
    dispatch(setInitialLayoutModel({ ...initialState, isInitialized: false }));
    dispatch(setSnapshotHTML(''));
    dispatch(setHtml(BLANK_PREVIEW_HTML));
    // The selection of the previous entity names nodes this one may also
    // contain, as when a component is created from one of them. Only a
    // component named in the route stays selected.
    dispatch(
      componentIdRef.current
        ? setSelection({ items: [componentIdRef.current] })
        : clearSelection(),
    );
    if (entityKey) {
      refetch();
    }
  }, [entityKey, refetch, dispatch]);

  // A component named in the route may be missing from the loaded layout, as
  // when its draft was discarded. The route then drops it, so that the URL
  // and the Back path do not point at nothing.
  useEffect(() => {
    const id = componentIdRef.current;
    // On mount, `isInitialized` can still describe the previous entity,
    // because the reset above runs in the same commit. The store does not.
    const state = store.getState();
    if (
      !isInitialized ||
      !id ||
      !selectIsInitialized(state) ||
      findComponentByUuid(selectLayout(state), id)
    ) {
      return;
    }
    dispatch(clearSelection());
    const { pathname, search, hash } = locationRef.current;
    navigate(
      { pathname: removeComponentFromPathname(pathname), search, hash },
      { replace: true },
    );
  }, [isInitialized, store, dispatch, navigate]);

  const isRequested = useCallback(
    (fulfilledTimeStamp: number | undefined) =>
      fulfilledTimeStamp !== undefined &&
      fulfilledTimeStamp >= requestedAt.current,
    [],
  );

  // The undo history holds the previous entity's states. Undoing into one of
  // them would autosave it to the entity now being edited.
  const initializeLayoutModel = useCallback(
    (payload: Parameters<typeof setInitialLayoutModel>[0]) => {
      dispatchClearUndoRedoHistory();
      dispatch(setInitialLayoutModel(payload));
    },
    [dispatch, dispatchClearUndoRedoHistory],
  );

  return { isRequested, initializeLayoutModel };
}
