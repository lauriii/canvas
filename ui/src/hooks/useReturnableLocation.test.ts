import { describe, expect, it } from 'vitest';

import {
  addEditedLocation,
  getEditedLocation,
  getReturnLocation,
} from '@/hooks/useReturnableLocation';

const page = { path: '/editor/canvas_page/1', name: 'Home' };
const card = { path: '/pattern/card', name: 'Card' };
const title = { path: '/pattern/card_title', name: 'Card title' };

describe('addEditedLocation', () => {
  it('starts over on a page or template editor', () => {
    expect(addEditedLocation([page, card], page, true)).toEqual([page]);
  });

  it('adds a pattern editor after the editor it was opened from', () => {
    expect(addEditedLocation([page, card], title, false)).toEqual([
      page,
      card,
      title,
    ]);
  });

  it('replaces a pattern with the component it is converted to', () => {
    const component = { path: '/component/card', name: 'Card' };
    expect(addEditedLocation([page, card], component, false)).toEqual([
      page,
      component,
    ]);
  });

  it('drops the locations after one that is opened again', () => {
    const selected = { ...card, path: `${card.path}/component/abc` };
    expect(addEditedLocation([page, card, title], selected, false)).toEqual([
      page,
      selected,
    ]);
  });
});

describe('getEditedLocation', () => {
  it('starts over on a page or template editor', () => {
    expect(getEditedLocation(page.path, undefined, 'Home')).toEqual({
      location: page,
      startsOver: true,
    });
    expect(getEditedLocation('/template/node/article/full')).toEqual({
      location: {
        path: '/template/node/article/full',
        name: 'Template Editor',
      },
      startsOver: true,
    });
  });

  it.each(['/pattern/template', '/component/template', '/component/editor'])(
    'adds %s after the editor it was opened from',
    (path) => {
      const id = path.split('/')[2];
      expect(getEditedLocation(path, id, undefined, 'Name')).toEqual({
        location: { path, name: 'Name' },
        startsOver: false,
      });
    },
  );

  it('waits for the name of the pattern or page', () => {
    expect(getEditedLocation(page.path)).toBeUndefined();
    expect(getEditedLocation(card.path, 'card')).toBeUndefined();
  });
});

describe('getReturnLocation', () => {
  it('returns the location before the current one', () => {
    expect(getReturnLocation([page, card, title], '/pattern/card_title')).toBe(
      card,
    );
    expect(
      getReturnLocation([page, card, title], '/pattern/card/component/abc'),
    ).toBe(page);
  });

  it('returns the location before a component editor', () => {
    const component = { path: '/component/card', name: 'Card' };
    expect(
      getReturnLocation([page, component], '/component/card/component/abc'),
    ).toBe(page);
  });

  it('returns nothing for the first location', () => {
    expect(getReturnLocation([card], '/pattern/card')).toBeUndefined();
  });

  it('returns the most recent location elsewhere', () => {
    expect(getReturnLocation([page, card], '/code-editor/component/x')).toBe(
      card,
    );
  });
});
