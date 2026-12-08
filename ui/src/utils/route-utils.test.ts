import { describe, expect, it } from 'vitest';

import {
  removeComponentFromPathname,
  setComponentInPathname,
} from '@/utils/route-utils';

describe('removeComponentFromPathname', () => {
  it.each([
    ['/editor/canvas_page/1/component/abc', '/editor/canvas_page/1'],
    ['/pattern/card/component/abc', '/pattern/card'],
    ['/component/card/component/abc', '/component/card'],
    ['/component/card', '/component/card'],
    ['/pattern/component/component/abc', '/pattern/component'],
    ['/component/component/component/abc', '/component/component'],
    ['/component/component', '/component/component'],
  ])('turns %s into %s', (pathname, expected) => {
    expect(removeComponentFromPathname(pathname)).toBe(expected);
  });
});

describe('setComponentInPathname', () => {
  it.each([
    ['/component/card', 'abc', '/component/card/component/abc'],
    ['/component/card/component/abc', 'def', '/component/card/component/def'],
    ['/component/card/component/abc', undefined, '/component/card'],
    ['/component/card', undefined, '/component/card'],
    ['/component/component', 'abc', '/component/component/component/abc'],
    ['/component/component/component/abc', undefined, '/component/component'],
  ])('turns %s and %s into %s', (pathname, componentId, expected) => {
    expect(setComponentInPathname(pathname, componentId)).toBe(expected);
  });
});
