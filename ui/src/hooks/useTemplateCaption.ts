import { useParams } from 'react-router';

import { useTemplateRef } from '@/hooks/useTemplateRef';
import { useGetContentTemplatesQuery } from '@/services/componentAndLayout';

/**
 * Returns the label of a bundle, from the content templates list.
 */
export function getBundleName(
  templatesData: any,
  entityType: string,
  bundle: string,
): string {
  if (!templatesData || !entityType || !bundle) {
    return bundle?.charAt(0).toUpperCase() + bundle?.slice(1) || '';
  }
  const entityTemplates = templatesData[entityType];
  const bundleData = entityTemplates?.bundles?.[bundle];
  return bundleData?.label || bundle.charAt(0).toUpperCase() + bundle.slice(1);
}

/**
 * Returns the label of a view mode, from the content templates list.
 */
export function getViewModeLabel(
  templatesData: any,
  entityType: string,
  bundle: string,
  viewMode: string,
): string {
  const entityTemplates = templatesData?.[entityType];
  const bundleData = entityTemplates?.bundles?.[bundle];
  return bundleData?.viewModes?.[viewMode]?.viewModeLabel || viewMode;
}

function getViewModeName(
  templatesData: any,
  entityType: string,
  bundle: string,
  viewMode: string,
): string {
  return `${getViewModeLabel(templatesData, entityType, bundle, viewMode)} template`;
}

export function useTemplateCaption(): string | undefined {
  const { isTemplateContext, isTemplatePreviewRoute } = useTemplateRef();
  const isTemplateRoute = isTemplateContext || isTemplatePreviewRoute;
  const { entityType, bundle, viewMode } = useParams();
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !isTemplateRoute,
  });
  if (isTemplateRoute && entityType && bundle && viewMode) {
    return `${getBundleName(templatesData, entityType, bundle)} - ${getViewModeName(templatesData, entityType, bundle, viewMode)}`;
  }
  return undefined;
}
