import { componentTreeToAuthoredElementMap } from './authored-elements';
import { collapseColorPropsInElements } from './prop-transforms';
import { isRecord } from './utils';

import type { ComponentMetadata } from '@drupal-canvas/discovery';
import type { AuthoredSpecElementMap } from 'drupal-canvas/json-render-utils';
import type { ContentTemplate, ExposedSlots } from '../types/ContentTemplate';

/**
 * Returns the prefix (e.g. "static", "entity-field", "adapter") of a server
 * prop-source `sourceType`. The wire format uses either a bare prefix
 * ("entity-field") or a colon-separated form ("static:field_item:string",
 * "adapter:image_apply_style").
 *
 * @see \Drupal\canvas\PropSource\PropSource::parse()
 */
export function sourceTypePrefix(value: unknown): string | null {
  if (!isRecord(value) || typeof value.sourceType !== 'string') {
    return null;
  }
  const colon = value.sourceType.indexOf(':');
  return colon === -1 ? value.sourceType : value.sourceType.slice(0, colon);
}

/**
 * Convert a single server prop value into the authored format. Content
 * templates are the authored shape that carries prop expressions — pages
 * don't support `sourceType`, and page templates only allow `host-entity-url`
 * (see `pageVariantToAuthoredSpec()`), so they skip this step.
 *
 * - Static prop sources (`{sourceType: "static:...", value: X}`) unwrap to
 *   their inner literal — in authored files, plain values without a
 *   `sourceType` key are the canonical form for static inputs.
 * - The deprecated `dynamic` alias is normalized to `entity-field` so pulled
 *   files always use the canonical sourceType name.
 * - Every other prop source (entity-field, host-entity-url, adapter,
 *   default-relative-url) passes through verbatim.
 * - Plain literals pass through unchanged.
 */
export function serverPropToAuthored(value: unknown): unknown {
  if (
    sourceTypePrefix(value) === 'static' &&
    isRecord(value) &&
    'value' in value
  ) {
    return value.value;
  }
  if (isRecord(value) && value.sourceType === 'dynamic') {
    return { ...value, sourceType: 'entity-field' };
  }
  return value;
}

function translateInputsFromServer(
  inputs: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(inputs)) {
    result[key] = serverPropToAuthored(value);
  }
  return result;
}

export interface AuthoredContentTemplateFile {
  label: string;
  entityType: string;
  bundle: string;
  viewMode: string;
  /**
   * Machine name of the page variant ("page template" in the UI) rendering
   * content that uses this template. Omitted means the site default.
   */
  pageVariant?: string;
  elements: AuthoredSpecElementMap;
  // The authored file uses camelCase keys; the inner definition shape is kept
  // identical to the server `exposed_slots` payload so it round-trips verbatim.
  exposedSlots?: ExposedSlots;
}

/**
 * Convert a server ContentTemplate to the authored JSON representation.
 */
export function contentTemplateToAuthored(
  template: ContentTemplate,
  componentMetadata: ComponentMetadata[] = [],
): AuthoredContentTemplateFile {
  const baseElements = componentTreeToAuthoredElementMap(
    template.component_tree ?? [],
    translateInputsFromServer,
  );
  const elements =
    componentMetadata.length > 0
      ? collapseColorPropsInElements(baseElements, componentMetadata)
      : baseElements;
  const authored: AuthoredContentTemplateFile = {
    label: template.label,
    entityType: template.entityType,
    bundle: template.bundle,
    viewMode: template.viewMode,
    ...(template.pageVariant ? { pageVariant: template.pageVariant } : {}),
    elements,
  };
  // Only persist exposed slots when the server actually has some, keeping the
  // authored file free of an empty `exposedSlots: {}` key.
  if (
    template.exposed_slots &&
    Object.keys(template.exposed_slots).length > 0
  ) {
    authored.exposedSlots = template.exposed_slots;
  }
  return authored;
}
