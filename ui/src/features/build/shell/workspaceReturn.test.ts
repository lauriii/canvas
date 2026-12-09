import { describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import {
  getEditPagePath,
  getEditReturnFrom,
  getEditReturnLabel,
  isEditReturnPath,
  resolveEditReturnPath,
  selectCachedPageTitle,
  withFrom,
  withoutFrom,
} from '@/features/build/shell/workspaceReturn';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { contentApi } from '@/services/content';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fnode Fcomponent Fexample Fbuild

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => ({}),
}));

const pricing = { path: '/editor/canvas_page/7', label: 'Pricing' };

describe('workspaceReturn', () => {
  it.each([
    ['/editor/node/3', true],
    ['/editor/node/3/component/abc', true],
    ['/editor', false],
    // Page templates are Build.
    ['/editor/page_variant/default', false],
    ['/build/components', false],
    ['//example.com/editor/node/3', false],
  ])('treats %s as an Edit page to return to: %s', (path, expected) => {
    expect(isEditReturnPath(path)).toBe(expected);
  });

  it('reads the page Build was opened from, if it is an Edit page', () => {
    expect(getEditReturnFrom('?from=%2Feditor%2Fnode%2F3')).toBe(
      '/editor/node/3',
    );
    // A Build route, such as an extension's origin, is not a page.
    expect(getEditReturnFrom('?from=%2Fbuild')).toBeNull();
    expect(getEditReturnFrom('?from=%2F%2Fexample.com')).toBeNull();
    expect(getEditReturnFrom('')).toBeNull();
  });

  it('adds and removes ?from=, keeping the rest of the query string', () => {
    expect(withFrom('/build/components?q=card', '/editor/node/3')).toBe(
      '/build/components?q=card&from=%2Feditor%2Fnode%2F3',
    );
    expect(withFrom('/build/components', null)).toBe('/build/components');
    expect(withoutFrom('?q=card&from=%2Feditor%2Fnode%2F3')).toBe('?q=card');
    expect(withoutFrom('?from=%2Feditor%2Fnode%2F3')).toBe('');
  });

  it('prefers ?from= over the stored page to return to', () => {
    expect(resolveEditReturnPath('?from=%2Feditor%2Fnode%2F3', pricing)).toBe(
      '/editor/node/3',
    );
    expect(resolveEditReturnPath('', pricing)).toBe('/editor/canvas_page/7');
    expect(resolveEditReturnPath('', null)).toBeNull();
  });

  it("names the page to return to with the stored page's label", () => {
    expect(getEditPagePath('/editor/canvas_page/7/component/abc')).toBe(
      '/editor/canvas_page/7',
    );
    expect(
      getEditReturnLabel('/editor/canvas_page/7/component/abc', pricing),
    ).toBe('Pricing');
    // Another page has no known label.
    expect(getEditReturnLabel('/editor/node/3', pricing)).toBeNull();
    expect(getEditReturnLabel(null, pricing)).toBeNull();
  });

  it('finds the title of another page in usage and content lists the cache holds', async () => {
    const store = makeStore();
    const title = (path: string) =>
      selectCachedPageTitle(store.getState(), path);
    expect(title('/editor/canvas_page/7')).toBeNull();

    await store.dispatch(
      componentAndLayoutApi.util.upsertQueryData(
        'getComponentUsageDetails',
        'js.card',
        {
          content: [
            { id: '7', type: 'canvas_page', title: 'Prices', revision_id: '2' },
            {
              id: '7',
              type: 'canvas_page',
              title: 'Pricing',
              revision_id: '9',
            },
            { id: '7', type: 'node', title: 'Article', revision_id: '12' },
          ],
        },
      ),
    );
    // The newest revision's title, of the same entity type.
    expect(title('/editor/canvas_page/7/component/abc')).toBe('Pricing');

    await store.dispatch(
      contentApi.util.upsertQueryData(
        'getContentList',
        { entityType: 'node' },
        {
          items: [{ id: 3, title: 'About us' } as never],
          totalCount: 1,
        },
      ),
    );
    expect(title('/editor/node/3')).toBe('About us');
    expect(title('/editor/node/4')).toBeNull();
  });
});
