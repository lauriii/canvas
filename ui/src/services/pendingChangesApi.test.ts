import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import { selectErrors } from '@/components/review/PublishReview.slice';
import { getCurrentErrors } from '@/components/review/utils';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import { patternApi } from '@/services/patterns';
import {
  applyConflictStateFromResponse,
  CONFLICT_CODE,
  pendingChangesApi,
} from '@/services/pendingChangesApi';

import type {
  PendingChange,
  PendingChanges,
} from '@/services/pendingChangesApi';
import type { AutoSavesHash } from '@/types/AutoSaves';

const pendingChange: PendingChange = {
  owner: {
    name: 'Editor',
    avatar: null,
    uri: '/user/2',
    id: 2,
  },
  entity_type: 'canvas_page',
  entity_id: '2',
  data_hash: 'hash-2',
  langcode: 'en',
  label: 'Page 2',
  updated: 1_777_000_000,
};

describe('applyConflictStateFromResponse', () => {
  it('returns pending changes from the normal flat 200 response shape', () => {
    expect(
      applyConflictStateFromResponse({
        'canvas_page:2:en': pendingChange,
      }),
    ).toEqual({
      'canvas_page:2:en': {
        ...pendingChange,
        hasConflict: false,
        conflict_id: undefined,
      },
    });
  });

  it('marks code 4 errors as resolvable conflicts and preserves conflict_id', () => {
    expect(
      applyConflictStateFromResponse({
        data: {
          'canvas_page:2:en': pendingChange,
        },
        errors: [
          {
            code: CONFLICT_CODE.DETECTED,
            detail: 'Conflict detected.',
            source: {
              pointer: 'canvas_page:2:en',
            },
            meta: {
              conflict_id: '17',
            },
          },
        ],
      }),
    ).toEqual({
      'canvas_page:2:en': {
        ...pendingChange,
        hasConflict: true,
        conflict_id: '17',
      },
    });
  });

  it('matches conflicts by api_auto_save_key when provided', () => {
    expect(
      applyConflictStateFromResponse({
        data: {
          'canvas_page:2:en': pendingChange,
        },
        errors: [
          {
            code: CONFLICT_CODE.DETECTED,
            detail: 'Conflict detected.',
            source: {
              pointer: '/data/attributes/foo',
            },
            meta: {
              api_auto_save_key: 'canvas_page:2:en',
              conflict_id: '18',
            },
          },
        ],
      })['canvas_page:2:en'],
    ).toMatchObject({
      hasConflict: true,
      conflict_id: '18',
    });
  });

  it('ignores non-resolvable conflict codes', () => {
    expect(
      applyConflictStateFromResponse({
        data: {
          'canvas_page:2:en': pendingChange,
        },
        errors: [
          {
            code: CONFLICT_CODE.UNEXPECTED,
            detail: 'Unexpected item.',
            source: {
              pointer: 'canvas_page:2:en',
            },
          },
        ],
      })['canvas_page:2:en'],
    ).toMatchObject({
      hasConflict: false,
      conflict_id: undefined,
    });
  });
});

describe('publishAllPendingChanges', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Counts content template listing requests while publishing `published`.
  const countTemplateListFetchesAfterPublishing = async (
    published: PendingChange,
  ) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('session/token')) {
        return new Response('token');
      }
      return new Response('{}', {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const countTemplateListFetches = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input instanceof Request ? input.url : input).endsWith(
          'canvas/api/v0/config/content_template',
        ),
      ).length;

    // Requests need an absolute URL outside a browser.
    const store = makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });
    const subscription = store.dispatch(
      componentAndLayoutApi.endpoints.getContentTemplates.initiate(),
    );
    await subscription;
    const before = countTemplateListFetches();
    expect(before).toBe(1);
    await store.dispatch(
      pendingChangesApi.endpoints.publishAllPendingChanges.initiate({
        key: published,
      }),
    );
    // Let a refetch triggered by tag invalidation start.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const after = countTemplateListFetches();
    subscription.unsubscribe();
    return after - before;
  };

  it('fetches the content template listing again after publishing a template', async () => {
    // The Content panel lists entities of templates that expose slots. It
    // reads the listing, which changes when a template is published.
    expect(
      await countTemplateListFetchesAfterPublishing({
        ...pendingChange,
        entity_type: 'content_template',
        entity_id: 'node.article.full',
      }),
    ).toBe(1);
  });

  it('keeps the content template listing when publishing other entities', async () => {
    expect(await countTemplateListFetchesAfterPublishing(pendingChange)).toBe(
      0,
    );
  });

  // Publishes `published` while a pattern listing is subscribed. The listing
  // first returns version A, then version B, of the same pattern.
  const publishWithPatternListing = async (
    published: PendingChange,
    publishStatus = 200,
  ) => {
    let patternVersion = 'A';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('session/token')) {
        return new Response('token');
      }
      if (url.endsWith('canvas/api/v0/config/pattern')) {
        const body = {
          cards: { id: 'cards', name: `Cards ${patternVersion}` },
        };
        return Response.json(body);
      }
      if (url.endsWith('canvas/api/v0/auto-saves/publish')) {
        // The server publishes the pattern: later listings return B.
        if (publishStatus === 200) {
          patternVersion = 'B';
        }
        return Response.json({}, { status: publishStatus });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);
    const countPatternListFetches = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input instanceof Request ? input.url : input).endsWith(
          'canvas/api/v0/config/pattern',
        ),
      ).length;
    const store = makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });
    const subscription = store.dispatch(
      patternApi.endpoints.getPatterns.initiate(),
    );
    await subscription;
    expect(countPatternListFetches()).toBe(1);
    await store.dispatch(
      pendingChangesApi.endpoints.publishAllPendingChanges.initiate({
        key: published,
      }),
    );
    // Let a refetch triggered by tag invalidation complete.
    await vi.waitFor(() =>
      expect(
        patternApi.endpoints.getPatterns.select()(store.getState()).status,
      ).not.toBe('pending'),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const result = {
      listingFetches: countPatternListFetches() - 1,
      name: patternApi.endpoints.getPatterns.select()(store.getState()).data
        ?.cards?.name,
    };
    subscription.unsubscribe();
    return result;
  };

  const publishedPattern: PendingChange = {
    ...pendingChange,
    entity_type: 'pattern',
    entity_id: 'cards',
    label: 'Cards',
  };

  it('fetches the pattern listing again after publishing a pattern', async () => {
    // Inserting a pattern copies it from the listing, so the listing must
    // hold the published version, not the one before publishing.
    expect(await publishWithPatternListing(publishedPattern)).toEqual({
      listingFetches: 1,
      name: 'Cards B',
    });
  });

  it('keeps the pattern listing when publishing other entities', async () => {
    expect(await publishWithPatternListing(pendingChange)).toEqual({
      listingFetches: 0,
      name: 'Cards A',
    });
  });

  it('keeps the pattern listing when publishing a pattern fails', async () => {
    expect(await publishWithPatternListing(publishedPattern, 500)).toEqual({
      listingFetches: 0,
      name: 'Cards A',
    });
  });
});

describe('getCurrentErrors', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hides publish errors once their entity is changed again', async () => {
    const autoSaveKey = 'canvas_page:2';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('session/token')) {
          return new Response('token');
        }
        return new Response(
          JSON.stringify({
            errors: [
              {
                detail: 'The title is required.',
                source: { pointer: 'title' },
                meta: { api_auto_save_key: autoSaveKey, label: 'Page 2' },
              },
              {
                detail: 'Something else failed.',
                source: { pointer: '' },
              },
            ],
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );
    const store = makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });
    await store.dispatch(
      pendingChangesApi.endpoints.publishAllPendingChanges.initiate({
        [autoSaveKey]: pendingChange,
      }),
    );
    const errors = selectErrors(store.getState());

    // Unchanged since publishing: all errors stay.
    expect(
      getCurrentErrors(errors, { [autoSaveKey]: pendingChange })?.errors,
    ).toHaveLength(2);
    // Changed again: only the errors about other changes stay.
    expect(
      getCurrentErrors(errors, {
        [autoSaveKey]: { ...pendingChange, data_hash: 'hash-3' },
      })?.errors.map((error) => error.detail),
    ).toEqual(['Something else failed.']);
  });
});

describe('getPageLayout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Loads the pending changes, then the layout of page 2, and counts the
  // requests for the pending changes.
  const countPendingChangesFetches = async (
    pendingChanges: PendingChanges,
    autoSaves: AutoSavesHash,
    { loadPendingChanges = true } = {},
  ) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = url.includes('auto-saves/pending')
        ? pendingChanges
        : {
            layout: [],
            model: {},
            entity_form_fields: {},
            html: '',
            isNew: false,
            isPublished: true,
            autoSaves,
          };
      return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const countFetches = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input instanceof Request ? input.url : input).includes(
          'auto-saves/pending',
        ),
      ).length;

    // Requests need an absolute URL outside a browser.
    const store = makeStore({
      configuration: { ...configurationInitialState, baseUrl: 'http://test/' },
    });
    const pendingSubscription = loadPendingChanges
      ? store.dispatch(
          pendingChangesApi.endpoints.getAllPendingChanges.initiate(),
        )
      : undefined;
    await pendingSubscription;
    const layoutSubscription = store.dispatch(
      componentAndLayoutApi.endpoints.getPageLayout.initiate({
        entityId: '2',
        entityType: 'canvas_page',
      }),
    );
    await layoutSubscription;
    // Let a refetch triggered by tag invalidation start.
    await new Promise((resolve) => setTimeout(resolve, 0));
    pendingSubscription?.unsubscribe();
    layoutSubscription.unsubscribe();
    return countFetches();
  };

  // Updating the page's component instances can remove the content of a
  // removed component slot, so the server auto-saves the page.
  it.each([
    ['fetches again when loading the layout auto-saved it', {}, 'hash-2', 2],
    [
      'keeps the pending changes when they have the auto-save',
      { 'canvas_page:2:en': pendingChange },
      'hash-2',
      1,
    ],
    [
      'fetches again when the auto-save is gone',
      { 'canvas_page:2:en': pendingChange },
      null,
      2,
    ],
  ])('%s', async (_, pendingChanges, hash, fetches) => {
    expect(
      await countPendingChangesFetches(pendingChanges, {
        'canvas_page:2:en': {
          autoSaveStartingPoint: '1',
          hash: hash as string,
        },
      }),
    ).toBe(fetches);
  });

  it('does not fetch pending changes that nothing has loaded', async () => {
    expect(
      await countPendingChangesFetches(
        {},
        { 'canvas_page:2:en': { autoSaveStartingPoint: '1', hash: 'hash-2' } },
        { loadPendingChanges: false },
      ),
    ).toBe(0);
  });
});
