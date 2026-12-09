import { describe, expect, it } from 'vitest';

import {
  describeComponentUsage,
  describeTemplateUsage,
  groupComponentUsage,
  isUsedOnEntity,
  summarizeComponentUsage,
  summarizeTemplateUsage,
} from '@/features/build/usage';

describe('describeTemplateUsage', () => {
  it('counts entities, in the singular for one, and says when there are none', () => {
    expect(describeTemplateUsage('Article', 'Full content', null)).toBe(
      'Applies to every Article shown as Full content',
    );
    expect(
      describeTemplateUsage('Article', 'Full content', {
        count: 1,
        label: 'Article content item',
      }),
    ).toBe('Applies to 1 Article content item shown as Full content');
    expect(
      describeTemplateUsage('Event', 'Teaser', {
        count: 0,
        label: 'Event content items',
      }),
    ).toBe(
      'No Event content items yet. Applies to each new one shown as Teaser',
    );
  });
});

describe('describeComponentUsage', () => {
  it('counts pages, not revisions', () => {
    expect(
      describeComponentUsage({
        content: [
          { id: '1', type: 'canvas_page', title: 'A', revision_id: '1' },
          { id: '1', type: 'canvas_page', title: 'A', revision_id: '2' },
        ],
      }),
    ).toBe('Used on 1 saved page');
  });

  it('counts templates and patterns too', () => {
    expect(
      describeComponentUsage({
        content: [
          { id: '1', type: 'canvas_page', title: 'A' },
          { id: '2', type: 'node', title: 'B' },
        ],
        page_variant: [{ id: 'default', title: 'Default' }],
        content_template: [{ id: 'node.article.full', title: 'Article' }],
        pattern: [{ id: 'hero', title: 'Hero' }],
      }),
    ).toBe('Used on 2 saved pages, in 2 templates and in 1 pattern');
    expect(
      describeComponentUsage({
        content: [{ id: '1', type: 'canvas_page', title: 'A' }],
        page_region: [{ id: 'stark.header', title: 'Header' }],
      }),
    ).toBe('Used on 1 saved page and in 1 template');
    // Only in a template: not "Not used".
    expect(
      describeComponentUsage({
        content_template: [{ id: 'node.article.full', title: 'Article' }],
      }),
    ).toBe('Used in 1 template');
    expect(
      describeComponentUsage({ pattern: [{ id: 'hero', title: 'Hero' }] }),
    ).toBe('Used in 1 pattern');
  });

  it('says when nothing uses it', () => {
    // The server answers null when nothing uses the component.
    expect(describeComponentUsage(null)).toBe(
      'Not used on any saved page, template or pattern yet',
    );
  });
});

describe('summarizeComponentUsage', () => {
  it('counts each kind of user in the order the response lists them', () => {
    expect(
      summarizeComponentUsage({
        pattern: [{ id: 'hero', title: 'Hero' }],
        content: [
          { id: '1', type: 'node', title: 'A', revision_id: '1' },
          { id: '1', type: 'node', title: 'A', revision_id: '2' },
          { id: '2', type: 'canvas_page', title: 'B' },
        ],
        page_variant: [{ id: 'default', title: 'Default' }],
      }),
    ).toBe('2 pages · 1 page template · 1 pattern');
  });

  it('says when nothing uses it', () => {
    expect(summarizeComponentUsage(null)).toBe('Not used yet');
    expect(summarizeComponentUsage({ content: [] })).toBe('Not used yet');
  });
});

describe('groupComponentUsage', () => {
  it('labels each group and lists each entity once', () => {
    const groups = groupComponentUsage({
      content: [
        { id: '3', type: 'node', title: 'Services' },
        { id: '3', type: 'node', title: 'Services' },
        { id: '3', type: 'canvas_page', title: 'Home' },
      ],
      content_template: [{ id: 'node.article.full', title: 'Article' }],
    });
    expect(groups.map((group) => group.label)).toEqual([
      'Pages',
      'Content templates',
    ]);
    expect(groups[0].items.map((item) => item.title)).toEqual([
      'Services',
      'Home',
    ]);
  });
});

describe('summarizeTemplateUsage', () => {
  it('counts what the template applies to', () => {
    expect(
      summarizeTemplateUsage({ count: 12, label: 'Article content items' }),
    ).toBe('12 Article content items');
    expect(
      summarizeTemplateUsage({ count: 0, label: 'Article content items' }),
    ).toBe('No Article content items yet');
  });
});

describe('isUsedOnEntity', () => {
  it('matches saved content by entity type and id', () => {
    const usage = { content: [{ id: '3', type: 'node', title: 'Services' }] };
    expect(isUsedOnEntity(usage, 'node', '3')).toBe(true);
    expect(isUsedOnEntity(usage, 'canvas_page', '3')).toBe(false);
    expect(isUsedOnEntity(null, 'node', '3')).toBe(false);
  });
});
