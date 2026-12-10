import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import {
  countInEditMode,
  describeFolderInEditMode,
  describeItemInEditMode,
  offeredInEditMode,
  resolveEditModeVisibility,
  summarizeEditorsLibrary,
  withoutNeverInEditMode,
} from '@/features/build/editModeKit';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { patternApi } from '@/services/patterns';

import type { FolderData } from '@/components/list/FolderList';
import type { EditModeKitItem } from '@/features/build/editModeKit';
import type { EditModeVisibility } from '@/types/Component';

const item = (
  id: string,
  hiddenInEditMode: boolean | null = null,
  sourceDefault: EditModeVisibility['default'] = 'shown',
): EditModeKitItem => ({
  id,
  hiddenInEditMode,
  // The server's resolution: the UI only reads the default from it.
  editModeVisibility: {
    hidden: false,
    from: 'default',
    default: sourceDefault,
  },
});

const folders = (
  hiddenInEditMode: boolean | null,
  items: string[],
  type = 'component',
): FolderData => ({
  folders: { blocks: { name: 'Blocks', type, items, hiddenInEditMode } },
  componentIndexedFolders: Object.fromEntries(
    items.map((id) => [id, 'blocks']),
  ),
});

// Visibility resolves from the item, then its folder, then its source.
// @see \Drupal\canvas\Entity\EditModeVisibility::resolve()
describe('Edit-mode kit resolution', () => {
  it.each([
    // item, folder, default → hidden, from
    [null, null, 'shown', false, 'default'],
    [null, null, 'hidden', true, 'default'],
    [null, true, 'shown', true, 'folder'],
    [null, false, 'hidden', false, 'folder'],
    [false, true, 'shown', false, 'item'],
    [true, false, 'shown', true, 'item'],
    [false, null, 'hidden', false, 'item'],
    // Never offered, whatever the item or its folder says.
    [false, false, 'never', true, 'default'],
  ] as const)(
    'item %s, folder %s, default %s: hidden %s, from %s',
    (own, folder, sourceDefault, hidden, from) => {
      expect(
        resolveEditModeVisibility(item('a', own, sourceDefault), folder),
      ).toEqual({ hidden, from, default: sourceDefault });
    },
  );

  it('treats items the server did not resolve as shown by default', () => {
    expect(resolveEditModeVisibility({ id: 'a' }, null).hidden).toBe(false);
  });

  it('leaves out hidden items, with their folder', () => {
    const items = {
      a: item('a'),
      b: item('b'),
      c: item('c', false),
      d: item('d', null, 'hidden'),
    };
    expect(
      Object.keys(
        offeredInEditMode('component', items, folders(true, ['b', 'c'])),
      ),
    ).toEqual(['a', 'c']);
  });

  it('ignores a folder of another kind that lists the same id', () => {
    expect(
      Object.keys(
        offeredInEditMode(
          'component',
          { a: item('a') },
          folders(true, ['a'], 'pattern'),
        ),
      ),
    ).toEqual(['a']);
  });

  it('finds the folder of the item kind when ids collide across kinds', () => {
    // The listing's componentIndexedFolders keeps the last folder for an id.
    const shared: FolderData = {
      folders: {
        patterns: {
          name: 'Patterns',
          type: 'pattern',
          items: ['card'],
          hiddenInEditMode: true,
        },
        code: { name: 'Code', type: 'js_component', items: ['card'] },
      },
      componentIndexedFolders: { card: 'code' },
    };
    expect(
      offeredInEditMode('pattern', { card: item('card') }, shared),
    ).toEqual({});
  });

  it('leaves out only items that are never offered', () => {
    expect(
      Object.keys(
        withoutNeverInEditMode({
          a: item('a', true),
          b: item('b', null, 'never'),
        }),
      ),
    ).toEqual(['a']);
  });

  describe('item rows', () => {
    it('hides a shown item with its own setting', () => {
      expect(describeItemInEditMode('component', item('a'), undefined)).toEqual(
        { hidden: false, never: false, overrides: null, next: true },
      );
    });

    it('follows its folder again rather than storing what it gives', () => {
      // Shown against its folder: flipping it matches the folder.
      expect(
        describeItemInEditMode(
          'component',
          item('a', false),
          folders(true, ['a']),
        ),
      ).toEqual({
        hidden: false,
        never: false,
        overrides: 'folder',
        next: null,
      });
    });

    it('shows an item hidden by its folder with its own setting', () => {
      expect(
        describeItemInEditMode('component', item('a'), folders(true, ['a'])),
      ).toEqual({ hidden: true, never: false, overrides: null, next: false });
    });

    it('says an item outside folders overrides its default', () => {
      expect(
        describeItemInEditMode('component', item('a', false, 'hidden'), {
          folders: {},
          componentIndexedFolders: {},
        }),
      ).toEqual({
        hidden: false,
        never: false,
        overrides: 'default',
        next: null,
      });
    });

    it('does not say an item overrides a folder it agrees with', () => {
      expect(
        describeItemInEditMode(
          'component',
          item('a', true),
          folders(true, ['a']),
        ).overrides,
      ).toBeNull();
    });

    it('marks items that are never offered', () => {
      expect(
        describeItemInEditMode(
          'component',
          item('a', false, 'never'),
          undefined,
        ),
      ).toMatchObject({ hidden: true, never: true, overrides: null });
    });
  });

  describe('folder rows', () => {
    it('counts the items Edit offers, and hides a shown folder', () => {
      expect(
        describeFolderInEditMode({ hiddenInEditMode: null }, [
          item('a'),
          item('b', true),
          item('c', null, 'hidden'),
        ]),
      ).toEqual({ shown: 1, total: 3, never: 0, hidden: false, next: true });
    });

    it('shows a folder whose items are all hidden by default', () => {
      // Such as the "System" blocks folder.
      expect(
        describeFolderInEditMode({ hiddenInEditMode: null }, [
          item('a', null, 'hidden'),
          item('b', null, 'hidden'),
        ]),
      ).toEqual({ shown: 0, total: 2, never: 0, hidden: true, next: false });
    });

    it('goes back to the defaults rather than storing them', () => {
      expect(
        describeFolderInEditMode({ hiddenInEditMode: true }, [
          item('a'),
          item('b', false),
        ]),
      ).toEqual({ shown: 1, total: 2, never: 0, hidden: true, next: null });
    });

    it('stores the flip of a folder whose items differ by default', () => {
      const items = [item('a'), item('b', null, 'hidden')];
      // Without a setting, it shows because one of its items is shown.
      expect(
        describeFolderInEditMode({ hiddenInEditMode: null }, items),
      ).toEqual({ shown: 1, total: 2, never: 0, hidden: false, next: true });
      // Showing it again stores that, so it shows its default-hidden items.
      expect(
        describeFolderInEditMode({ hiddenInEditMode: true }, items),
      ).toEqual({ shown: 0, total: 2, never: 0, hidden: true, next: false });
      expect(
        describeFolderInEditMode({ hiddenInEditMode: false }, items),
      ).toEqual({ shown: 2, total: 2, never: 0, hidden: false, next: true });
    });

    it('does not count items that are never offered', () => {
      expect(
        describeFolderInEditMode({ hiddenInEditMode: false }, [
          item('a', null, 'never'),
          item('b'),
        ]),
      ).toEqual({ shown: 1, total: 1, never: 1, hidden: false, next: true });
      expect(
        describeFolderInEditMode({ hiddenInEditMode: null }, [
          item('a', null, 'never'),
        ]),
      ).toEqual({ shown: 0, total: 0, never: 1, hidden: false, next: true });
    });

    it('hides a folder with no items, so that items put in it follow it', () => {
      expect(describeFolderInEditMode({ hiddenInEditMode: null }, [])).toEqual({
        shown: 0,
        total: 0,
        never: 0,
        hidden: false,
        next: true,
      });
      // Showing it again goes back to the defaults.
      expect(describeFolderInEditMode({ hiddenInEditMode: true }, [])).toEqual({
        shown: 0,
        total: 0,
        never: 0,
        hidden: true,
        next: null,
      });
    });
  });
});

describe("Editors' library summary", () => {
  it('counts what Edit offers, leaving out what it never offers', () => {
    expect(
      countInEditMode(
        'component',
        [
          item('a'),
          item('b', true),
          item('c', null, 'hidden'),
          item('d', null, 'never'),
        ],
        folders(false, ['c']),
      ),
    ).toEqual({ shown: 2, total: 3 });
  });

  it('says what editors can add, in one sentence', () => {
    expect(
      summarizeEditorsLibrary([
        { kind: 'component', shown: 14, total: 37 },
        { kind: 'pattern', shown: 1, total: 1 },
      ]),
    ).toBe('Editors can add 14 of 37 components and 1 of 1 pattern.');
    expect(
      summarizeEditorsLibrary([{ kind: 'pattern', shown: 0, total: 0 }]),
    ).toBe('Editors can add no patterns.');
  });
});

// The Edit-mode kit mutations update the cached listings at once, and restore
// them when the server rejects the change.
describe('Edit-mode kit mutations', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Serves `listing` at `listUrl`, and answers PATCH requests with `status`.
  const stubFetch = (
    listUrl: string,
    listing: Record<string, unknown>,
    status: number,
  ) => {
    const patched = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = String(request ? request.url : input);
        const method = request?.method ?? init?.method ?? 'GET';
        if (url.endsWith('session/token')) {
          return new Response('token');
        }
        if (method === 'PATCH') {
          patched(url, await (request ? request.json() : init?.body));
          // The response never arrives before the cache is checked.
          await new Promise((resolve) => setTimeout(resolve, 0));
          return Response.json({}, { status });
        }
        if (url.endsWith(listUrl)) {
          return Response.json(listing);
        }
        return Response.json({});
      }),
    );
    return patched;
  };

  const makeTestStore = () =>
    // Requests need an absolute URL outside a browser.
    makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });

  it.each([
    [200, true],
    [403, false],
  ])(
    'hides a component at once, and on a %i response keeps it hidden: %s',
    async (status, keptHidden) => {
      const patched = stubFetch(
        'canvas/api/v0/config/component',
        { 'sdc.theme.heading': { id: 'sdc.theme.heading', name: 'Heading' } },
        status,
      );
      const store = makeTestStore();
      const subscription = store.dispatch(
        componentAndLayoutApi.endpoints.getComponents.initiate(),
      );
      await subscription;
      const isHidden = () =>
        componentAndLayoutApi.endpoints.getComponents.select()(store.getState())
          .data?.['sdc.theme.heading']?.hiddenInEditMode;

      const mutation = store.dispatch(
        componentAndLayoutApi.endpoints.setComponentHiddenInEditMode.initiate({
          id: 'sdc.theme.heading',
          hidden: true,
        }),
      );
      expect(isHidden()).toBe(true);
      await mutation;
      expect(patched).toHaveBeenCalledWith(
        expect.stringMatching(
          /canvas\/api\/v0\/config\/component\/sdc\.theme\.heading$/,
        ),
        // Not auto-saved: no client instance is added.
        { hiddenInEditMode: true },
      );
      // Let the rollback, if any, apply.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(!!isHidden()).toBe(keptHidden);
      subscription.unsubscribe();
    },
  );

  it.each([
    [200, true],
    [403, null],
  ])(
    'hides a folder at once, sending the whole folder, and on a %i response keeps: %s',
    async (status, kept) => {
      const patched = stubFetch(
        'canvas/api/v0/config/folder',
        {
          blocks: {
            id: 'blocks',
            name: 'Blocks',
            type: 'component',
            weight: 2,
            items: ['block.a', 'block.b'],
            hiddenInEditMode: null,
          },
        },
        status,
      );
      const store = makeTestStore();
      const subscription = store.dispatch(
        componentAndLayoutApi.endpoints.getFolders.initiate(),
      );
      await subscription;
      const folderSetting = () =>
        componentAndLayoutApi.endpoints.getFolders.select()(store.getState())
          .data?.folders.blocks?.hiddenInEditMode;

      const mutation = store.dispatch(
        componentAndLayoutApi.endpoints.setFolderHiddenInEditMode.initiate({
          id: 'blocks',
          name: 'Blocks',
          weight: 2,
          items: ['block.a', 'block.b'],
          hidden: true,
        }),
      );
      expect(folderSetting()).toBe(true);
      await mutation;
      expect(patched).toHaveBeenCalledWith(
        expect.stringMatching(/canvas\/api\/v0\/config\/folder\/blocks$/),
        {
          name: 'Blocks',
          weight: 2,
          items: ['block.a', 'block.b'],
          hiddenInEditMode: true,
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(folderSetting()).toBe(kept);
      subscription.unsubscribe();
    },
  );

  it.each([
    [200, false],
    [403, true],
  ])(
    'shows a pattern at once, and on a %i response keeps it hidden: %s',
    async (status, keptHidden) => {
      const patched = stubFetch(
        'canvas/api/v0/config/pattern',
        { hero: { id: 'hero', name: 'Hero', hiddenInEditMode: true } },
        status,
      );
      const store = makeTestStore();
      const subscription = store.dispatch(
        patternApi.endpoints.getPatterns.initiate(),
      );
      await subscription;
      const isHidden = () =>
        patternApi.endpoints.getPatterns.select()(store.getState()).data?.hero
          ?.hiddenInEditMode;

      const mutation = store.dispatch(
        patternApi.endpoints.setPatternHiddenInEditMode.initiate({
          id: 'hero',
          hidden: false,
        }),
      );
      expect(isHidden()).toBe(false);
      await mutation;
      expect(patched).toHaveBeenCalledWith(
        expect.stringMatching(/canvas\/api\/v0\/config\/pattern\/hero$/),
        { hiddenInEditMode: false },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(isHidden()).toBe(keptHidden);
      subscription.unsubscribe();
    },
  );
});
