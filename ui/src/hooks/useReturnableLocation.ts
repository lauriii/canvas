import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectIsInitialized,
  selectLayout,
  selectPerContentTemplateInfo,
} from '@/features/layout/layoutModelSlice';
import { recurseNodes } from '@/features/layout/layoutUtils';
import { setReturnTo } from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { getTaskOrigin, isEditEntityPath } from '@/hooks/useWorkspaceMode';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';

import type { RegionNode } from '@/features/layout/layoutModelSlice';
import type { PageParts, ReturnTo } from '@/features/ui/uiSlice';

/**
 * Returns the machine names of the code components in a layout.
 */
export const getCodeComponentNames = (layout: RegionNode[]): string[] => {
  const names = new Set<string>();
  layout.forEach((region) =>
    recurseNodes(region, (node) => {
      if ('type' in node && node.type.startsWith('js.')) {
        // Component types are "<component id>@<version>".
        names.add(node.type.slice('js.'.length).split('@')[0]);
      }
    }),
  );
  return [...names].sort();
};

/**
 * Records the open Edit page as the page to return to from Build.
 *
 * Only Edit entity routes are recorded (/editor/:entityType/:entityId), not
 * templates, patterns or page templates. Along with the path and title, it
 * records the shared parts the page uses, for the Build home.
 *
 * A page that only previews a task opened from Build (e.g. the brand kit
 * opened from the Build home, ?task=brand-kit&from=/build) is not recorded:
 * the user did not choose to edit it, so it must not become the way back.
 *
 * @see getTaskOrigin()
 *
 * Call it once, from the editor layout.
 */
const useReturnableLocation = () => {
  const { pathname, search } = useLocation();
  const dispatch = useAppDispatch();
  const entityTitle = useEntityTitle();
  const layout = useAppSelector(selectLayout);
  // Until the page's layout loads, the layout is the previous page's.
  const isInitialized = useAppSelector(selectIsInitialized);
  const contentTemplate = useAppSelector(selectPerContentTemplateInfo);
  const [, , entityType, entityId] = pathname.split('/');
  const isEditPage =
    isEditEntityPath(pathname) && getTaskOrigin(search) === null;
  // The editor already loads this; it is read from the cache.
  const { data: pageLayout } = useGetPageLayoutQuery(
    isEditPage ? { entityType, entityId } : skipToken,
  );
  const resolvedPageVariant = pageLayout?.resolvedPageVariant;
  const lastRecorded = useRef('');

  const returnTo = useMemo((): ReturnTo | null => {
    if (!isEditPage) {
      return null;
    }
    const path = `/editor/${entityType}/${entityId}`;
    const label = entityTitle || 'Untitled page';
    if (!isInitialized) {
      return { path, label };
    }
    const parts: PageParts = {
      codeComponents: getCodeComponentNames(layout),
    };
    if (contentTemplate) {
      parts.contentTemplate = {
        entityType: contentTemplate.entityType,
        bundle: contentTemplate.bundle,
        viewMode: contentTemplate.viewMode,
      };
    }
    if (resolvedPageVariant) {
      parts.pageVariant = resolvedPageVariant;
    }
    return { path, label, parts };
  }, [
    isEditPage,
    isInitialized,
    entityType,
    entityId,
    entityTitle,
    layout,
    contentTemplate,
    resolvedPageVariant,
  ]);

  useEffect(() => {
    if (!returnTo) {
      return;
    }
    // The layout changes with every edit; record only actual changes.
    const serialized = JSON.stringify(returnTo);
    if (serialized !== lastRecorded.current) {
      lastRecorded.current = serialized;
      dispatch(setReturnTo(returnTo));
    }
  }, [dispatch, returnTo]);
};

export default useReturnableLocation;
