import { PAGE_VARIANT_ENTITY_TYPE } from '@/services/pageVariants';

import type {
  ComponentUsageDetailsResponse,
  ContentTemplateUsageResponse,
} from '@/services/componentAndLayout';

/**
 * How Build words where its items are used.
 *
 * The usage response lists what uses a component by entity type: saved
 * content under "content", and the config entities whose component tree holds
 * it under their entity type ID.
 *
 * @see \Drupal\canvas\Controller\ApiUsageControllers::componentDetails()
 */

// The config entities whose component tree lays out pages or content items:
// page templates, the theme regions they replaced, and content templates.
const TEMPLATE_ENTITY_TYPES = [
  PAGE_VARIANT_ENTITY_TYPE,
  'page_region',
  'content_template',
];

/**
 * Returns a count with its noun, e.g. "1 template" or "2 templates".
 */
export const count = (n: number, singular: string, plural: string): string =>
  `${n} ${n === 1 ? singular : plural}`;

/**
 * One kind of user in a usage response, e.g. the pages.
 */
export interface UsageGroup {
  // The usage response's key, e.g. "content" or "pattern".
  key: string;
  // The heading of the group, e.g. "Pages".
  label: string;
  singular: string;
  plural: string;
  items: Array<{
    id: string;
    title: string;
    // Content only: the entity type, e.g. "node".
    type?: string;
  }>;
}

// The groups of a usage response, in the order the response lists them.
const USAGE_GROUPS: Array<Omit<UsageGroup, 'items'>> = [
  { key: 'content', label: 'Pages', singular: 'page', plural: 'pages' },
  {
    key: PAGE_VARIANT_ENTITY_TYPE,
    label: 'Page templates',
    singular: 'page template',
    plural: 'page templates',
  },
  {
    key: 'page_region',
    label: 'Page regions',
    singular: 'page region',
    plural: 'page regions',
  },
  {
    key: 'content_template',
    label: 'Content templates',
    singular: 'content template',
    plural: 'content templates',
  },
  {
    key: 'pattern',
    label: 'Patterns',
    singular: 'pattern',
    plural: 'patterns',
  },
];

/**
 * Groups a component's usage as the usage response lists it.
 *
 * Saved content is listed once per entity, whatever its number of revisions.
 * Groups with nothing in them are left out.
 */
export const groupComponentUsage = (
  usage: ComponentUsageDetailsResponse | null | undefined,
): UsageGroup[] =>
  USAGE_GROUPS.map((group) => {
    const seen = new Set<string>();
    const items = (usage?.[group.key] ?? []).filter((item) => {
      const key = `${item.type ?? ''}:${item.id}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return { ...group, items };
  }).filter((group) => group.items.length > 0);

/**
 * Sums up a component's usage, e.g. "12 pages · 1 page template".
 *
 * @param usage
 *   The usage response. The server answers null when nothing uses the
 *   component.
 * @param separator
 *   (optional) What goes between the counts.
 */
export const summarizeComponentUsage = (
  usage: ComponentUsageDetailsResponse | null | undefined,
  separator = ' · ',
): string => {
  const groups = groupComponentUsage(usage);
  if (groups.length === 0) {
    return 'Not used yet';
  }
  return groups
    .map((group) => count(group.items.length, group.singular, group.plural))
    .join(separator);
};

/**
 * Whether a component's usage includes a content entity.
 *
 * Saved content only: a component added to the page since it was last saved
 * is not included.
 */
export const isUsedOnEntity = (
  usage: ComponentUsageDetailsResponse | null | undefined,
  entityType: string,
  entityId: string,
): boolean =>
  (usage?.content ?? []).some(
    (item) => item.type === entityType && String(item.id) === entityId,
  );

/**
 * Returns the scope sentence for a code component's usage.
 *
 * It counts the saved pages, the templates and the patterns that use the
 * component, e.g. "Used on 3 saved pages and in 1 template". A template shows
 * it on every page or item it lays out, and a pattern adds it wherever the
 * pattern is added next.
 *
 * Pages are counted from saved content (published or latest revisions), each
 * once whatever its number of revisions. Auto-saved changes are not included.
 */
export const describeComponentUsage = (
  usage: ComponentUsageDetailsResponse | null | undefined,
): string => {
  const pages = new Set(
    (usage?.content ?? []).map((item) => `${item.type}:${item.id}`),
  ).size;
  const templates = TEMPLATE_ENTITY_TYPES.reduce(
    (sum, entityType) => sum + (usage?.[entityType]?.length ?? 0),
    0,
  );
  const patterns = usage?.pattern?.length ?? 0;
  const uses = [
    pages ? `on ${count(pages, 'saved page', 'saved pages')}` : '',
    templates ? `in ${count(templates, 'template', 'templates')}` : '',
    patterns ? `in ${count(patterns, 'pattern', 'patterns')}` : '',
  ].filter(Boolean);
  if (uses.length === 0) {
    return 'Not used on any saved page, template or pattern yet';
  }
  const last = uses.pop();
  return `Used ${uses.length ? `${uses.join(', ')} and ${last}` : last}`;
};

/**
 * Returns the scope sentence for a content template.
 *
 * With the usage, it says how many entities the template applies to, e.g.
 * "Applies to 34 Article content items shown as Full content". Until the
 * usage loads, or when it can't, it says the template applies to every
 * entity of the bundle, which is always true.
 */
export const describeTemplateUsage = (
  bundleLabel: string,
  viewModeLabel: string,
  usage: ContentTemplateUsageResponse | null | undefined,
): string => {
  if (!usage) {
    return `Applies to every ${bundleLabel} shown as ${viewModeLabel}`;
  }
  if (usage.count === 0) {
    return `No ${usage.label} yet. Applies to each new one shown as ${viewModeLabel}`;
  }
  return `Applies to ${usage.count} ${usage.label} shown as ${viewModeLabel}`;
};

/**
 * Sums up what a content template applies to, e.g. "12 Article content
 * items", or "No Article content items yet".
 */
export const summarizeTemplateUsage = (
  usage: ContentTemplateUsageResponse,
): string =>
  usage.count === 0 ? `No ${usage.label} yet` : `${usage.count} ${usage.label}`;

/**
 * Returns a page template's name, e.g. "Default page template".
 */
export const pageTemplateName = (label: string): string =>
  /template$/i.test(label) ? label : `${label} page template`;

/**
 * Returns where an entry of a usage group leads, or null.
 *
 * Pages open in Edit. Page templates open in their editors, content
 * templates and patterns on their item pages in Build. Page regions, which
 * page templates replaced, lead nowhere.
 *
 * @param groupKey
 *   The usage response's key, e.g. "content".
 * @param item
 *   The entry.
 */
export const getUsageItemPath = (
  groupKey: string,
  item: UsageGroup['items'][number],
): string | null => {
  switch (groupKey) {
    case 'content':
      return item.type ? `/editor/${item.type}/${item.id}` : null;
    case PAGE_VARIANT_ENTITY_TYPE:
      return `/editor/${PAGE_VARIANT_ENTITY_TYPE}/${item.id}`;
    case 'content_template':
      // E.g. "node.article.full".
      return item.id.split('.').length === 3
        ? `/build/content-templates/${item.id}`
        : null;
    case 'pattern':
      return `/build/patterns/${item.id}`;
  }
  return null;
};
