import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import {
  selectEditedLocations,
  setEditedLocations,
} from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { useGetPatternsQuery } from '@/services/patterns';
import { removeComponentFromPathname } from '@/utils/route-utils';

import type { PreviouslyEdited } from '@/features/ui/uiSlice';

// Session storage keeps the Back link through a reload of the editor.
const STORAGE_KEY = 'CanvasEditedLocations';
const MAX_LOCATIONS = 10;

// A pattern and the component it is converted to are one location.
const getLocationKey = (path: string) =>
  removeComponentFromPathname(path).replace(/^\/component\//, '/pattern/');

function readStoredLocations(): PreviouslyEdited[] {
  try {
    const stored = JSON.parse(
      window.sessionStorage.getItem(STORAGE_KEY) ?? '[]',
    );
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function storeLocations(locations: PreviouslyEdited[]) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(locations));
  } catch {
    // The Back link then lasts until a reload.
  }
}

/**
 * Adds an editor location to the locations a Back link can return to.
 *
 * A page or template editor starts the list over. A pattern or component
 * editor is added after the editor it was opened from. Returning to a location
 * already in the list drops the locations after it, so Back keeps going back.
 */
export function addEditedLocation(
  locations: PreviouslyEdited[],
  location: PreviouslyEdited,
  startsOver: boolean,
): PreviouslyEdited[] {
  if (startsOver) {
    return [location];
  }
  const key = getLocationKey(location.path);
  const index = locations.findIndex(
    (item) => getLocationKey(item.path) === key,
  );
  return [
    ...(index === -1 ? locations : locations.slice(0, index)),
    location,
  ].slice(-MAX_LOCATIONS);
}

/**
 * Gets the location a Back link on the given path returns to.
 *
 * That is the location before the path's own, or the most recent one when the
 * path is not an editor location, as in the code editor.
 */
export function getReturnLocation(
  locations: PreviouslyEdited[],
  pathname: string,
): PreviouslyEdited | undefined {
  const key = getLocationKey(pathname);
  const index = locations.findIndex(
    (item) => getLocationKey(item.path) === key,
  );
  return index === -1 ? locations.at(-1) : locations[index - 1];
}

/**
 * Gets the editor location of a path, and whether it starts the list over.
 *
 * The first path segment names the editor. An entity or pattern id later in
 * the path can be "editor" or "template" too.
 */
export function getEditedLocation(
  pathname: string,
  patternId?: string,
  entityTitle?: string,
  patternName?: string,
): { location: PreviouslyEdited; startsOver: boolean } | undefined {
  const [editor] = pathname.split('/').filter(Boolean);
  if (editor === 'editor') {
    return entityTitle
      ? { location: { path: pathname, name: entityTitle }, startsOver: true }
      : undefined;
  }
  if (editor === 'template') {
    return {
      location: { path: pathname, name: 'Template Editor' },
      startsOver: true,
    };
  }
  if (patternId && patternName) {
    return {
      location: { path: pathname, name: patternName },
      startsOver: false,
    };
  }
  return undefined;
}

export const useReturnLocation = () => {
  const { pathname } = useLocation();
  const locations = useAppSelector(selectEditedLocations);
  return getReturnLocation(locations, pathname);
};

const useReturnableLocation = () => {
  const { pathname } = useLocation();
  const { patternId } = useParams();
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const entityTitle = useEntityTitle();
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !patternId,
  });
  const patternName = patternId ? patterns?.[patternId]?.name : undefined;

  useEffect(() => {
    const current = selectEditedLocations(store.getState());
    const locations = current.length ? current : readStoredLocations();
    const edited = getEditedLocation(
      pathname,
      patternId,
      entityTitle,
      patternName,
    );
    const next = edited
      ? addEditedLocation(locations, edited.location, edited.startsOver)
      : locations;
    if (next !== current && (next.length || current.length)) {
      storeLocations(next);
      dispatch(setEditedLocations(next));
    }
  }, [dispatch, store, pathname, entityTitle, patternId, patternName]);
};

export default useReturnableLocation;
