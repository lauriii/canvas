import { resolvedComponentTreeToAuthoredElementMap } from './authored-elements';
import { sourceTypePrefix } from './content-templates';
import { collapseColorPropsInElements } from './prop-transforms';
import { isRecord } from './utils';

import type { ComponentMetadata } from '@drupal-canvas/discovery';
import type { AuthoredSpecElementMap } from 'drupal-canvas/json-render-utils';
import type { PageVariant } from '../types/PageVariant';

/**
 * On-disk shape of a page template JSON file.
 *
 * The page variant's machine name comes from the filename (`<id>.json`).
 * `default: true` marks the variant as the site default; at most one file may
 * set it.
 */
export interface AuthoredPageTemplateSpec {
  label: string;
  description?: string;
  status?: boolean;
  default?: boolean;
  elements: AuthoredSpecElementMap;
}

/**
 * Convert a wire-format PageVariant (from the Drupal API) to its authored
 * spec form for writing to disk.
 */
export function pageVariantToAuthoredSpec(
  variant: PageVariant,
  isDefault: boolean,
  componentMetadata: ComponentMetadata[] = [],
): AuthoredPageTemplateSpec {
  const meta: Omit<AuthoredPageTemplateSpec, 'elements'> = {
    label: variant.label,
    ...(variant.description ? { description: variant.description } : {}),
    status: variant.status,
    ...(isDefault ? { default: true } : {}),
  };

  if (variant.component_tree.length === 0) {
    return { ...meta, elements: {} };
  }

  const baseElements = resolvedComponentTreeToAuthoredElementMap(
    variant.component_tree,
    { fallbackToRawInputs: true },
  );
  restoreNonStaticPropSources(variant, baseElements);
  const elements =
    componentMetadata.length > 0
      ? collapseColorPropsInElements(baseElements, componentMetadata)
      : baseElements;

  return { ...meta, elements };
}

/**
 * Restores the stored non-static prop sources of a page variant's components.
 *
 * A page variant may link a URL prop to the URL of the page being viewed
 * (`{"sourceType": "host-entity-url", ...}`). Its resolved value depends on
 * the route, so the server resolves it to nothing when the variant is pulled.
 * Keep the stored prop source instead, as content templates do, so that a pull
 * followed by a push keeps the link.
 *
 * @see \Drupal\canvas\Entity\PageVariant
 */
function restoreNonStaticPropSources(
  variant: PageVariant,
  elements: AuthoredSpecElementMap,
): void {
  for (const node of variant.component_tree) {
    const element = elements[node.uuid];
    if (!element || !isRecord(node.inputs) || !isRecord(element.props)) {
      continue;
    }
    for (const [key, value] of Object.entries(node.inputs)) {
      const prefix = sourceTypePrefix(value);
      if (prefix === null || prefix === 'static') {
        continue;
      }
      element.props[key] = value;
    }
  }
}
