import { describe, expect, it } from 'vitest';

import {
  countUniqueComponentUsages,
  countUniqueCurrentAndConfigUsages,
  deduplicateUsagesByComponentUuid,
  groupColorUsageByComponent,
} from '@/features/brandKit/colorUsage';

import type { ColorComponentUsage } from '@/services/brandKit';

describe('colorUsage', () => {
  it('deduplicates usages by component UUID', () => {
    const usages: ColorComponentUsage[] = [
      {
        component_uuid: 'cmp-1',
        component_id: 'hero',
        label: 'Hero',
        prop_name: 'textColor',
        ancestor_labels: [],
      },
      {
        component_uuid: 'cmp-1',
        component_id: 'hero',
        label: 'Hero',
        prop_name: 'backgroundColor',
        ancestor_labels: [],
      },
      {
        component_uuid: 'cmp-2',
        component_id: 'cta',
        label: 'CTA',
        prop_name: 'textColor',
        ancestor_labels: [],
      },
    ];

    expect(deduplicateUsagesByComponentUuid(usages)).toHaveLength(2);
  });

  it('counts unique component usages per entity', () => {
    const entities = [
      {
        usages: [
          {
            component_uuid: 'cmp-1',
            component_id: 'hero',
            label: 'Hero',
            prop_name: 'textColor',
            ancestor_labels: [],
          },
          {
            component_uuid: 'cmp-1',
            component_id: 'hero',
            label: 'Hero',
            prop_name: 'backgroundColor',
            ancestor_labels: [],
          },
        ],
      },
      {
        usages: [
          {
            component_uuid: 'cmp-2',
            component_id: 'cta',
            label: 'CTA',
            prop_name: 'textColor',
            ancestor_labels: [],
          },
        ],
      },
    ];

    expect(countUniqueComponentUsages(entities)).toBe(2);
  });

  it('counts unique usages across current and config buckets', () => {
    const details = {
      current: [
        {
          title: 'Page',
          type: 'node',
          bundle: 'page',
          id: '1',
          revision_id: '10',
          usages: [
            {
              component_uuid: 'cmp-1',
              component_id: 'hero',
              label: 'Hero',
              prop_name: 'textColor',
              ancestor_labels: [],
            },
            {
              component_uuid: 'cmp-1',
              component_id: 'hero',
              label: 'Hero',
              prop_name: 'backgroundColor',
              ancestor_labels: [],
            },
          ],
        },
      ],
      config: [
        {
          title: 'Template',
          type: 'layout',
          id: 'tpl-1',
          usages: [
            {
              component_uuid: 'cmp-2',
              component_id: 'cta',
              label: 'CTA',
              prop_name: 'textColor',
              ancestor_labels: [],
            },
          ],
        },
      ],
    };

    expect(countUniqueCurrentAndConfigUsages(details)).toBe(2);
    expect(countUniqueCurrentAndConfigUsages()).toBe(0);
  });

  it('groups a color usage by component, once per entity, leaving out prior revisions', () => {
    const use = (component_uuid: string, component_id: string) => ({
      component_uuid,
      component_id,
      label: null,
      prop_name: 'color',
      ancestor_labels: [],
    });
    expect(
      groupColorUsageByComponent({
        current: [
          {
            title: 'Home',
            type: 'canvas_page',
            bundle: 'canvas_page',
            id: '1',
            revision_id: '4',
            usages: [use('a', 'js.card'), use('b', 'js.card')],
          },
          {
            title: 'Services',
            type: 'canvas_page',
            bundle: 'canvas_page',
            id: '6',
            revision_id: '9',
            usages: [use('c', 'js.hero')],
          },
        ],
        config: [
          {
            title: 'Default',
            type: 'page_variant',
            id: 'default',
            usages: [use('d', 'js.card')],
          },
        ],
      }),
    ).toEqual([
      {
        componentId: 'js.card',
        usage: {
          content: [{ id: '1', title: 'Home', type: 'canvas_page' }],
          page_variant: [{ id: 'default', title: 'Default' }],
        },
      },
      {
        componentId: 'js.hero',
        usage: {
          content: [{ id: '6', title: 'Services', type: 'canvas_page' }],
        },
      },
    ]);
    expect(groupColorUsageByComponent(undefined)).toEqual([]);
  });
});
