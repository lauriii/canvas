import { useMatches } from 'react-router';

import type { ComponentType } from 'react';
import type { Params } from 'react-router';
import type { BuildSectionId } from '@/features/build/shell/buildSections';

/**
 * What a route tells the Build shell about itself, in its route `handle`.
 *
 * The breadcrumb, the navigation and "Done" are built from this metadata, not
 * from parsing the path.
 *
 * @see useBuildRoute()
 */
export interface BuildRouteInfo {
  // The Build section the route belongs to.
  section?: BuildSectionId;
  // Whether the route edits an item: the navigation narrows to a rail, and
  // the top bar adds undo/redo and "Done".
  editor?: boolean;
  // Renders the item's name in the breadcrumb, e.g. "Paragraph ▾".
  Item?: ComponentType;
  // Renders an editor's "⋯" menu of the item's actions, after the
  // breadcrumb. It never shortens: the breadcrumb does.
  ItemActions?: ComponentType;
  // An editor's item page, where "Done" goes without a page to return to.
  // Sections without item pages leave it out: "Done" goes to the section.
  overview?: (params: Params) => string | null;
}

export interface BuildRouteHandle {
  build: BuildRouteInfo;
}

/**
 * Returns the Build metadata of the current route.
 *
 * Nested routes add to, and override, their parents' metadata, so a selected
 * component (/pattern/:id/component/:componentId) keeps the pattern's.
 */
export const useBuildRoute = (): BuildRouteInfo =>
  useMatches().reduce<BuildRouteInfo>((info, match) => {
    const handle = match.handle as Partial<BuildRouteHandle> | undefined;
    return handle?.build ? { ...info, ...handle.build } : info;
  }, {});
