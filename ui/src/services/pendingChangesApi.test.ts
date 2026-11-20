import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import { selectErrors } from '@/components/review/PublishReview.slice';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import {
  applyConflictStateFromResponse,
  CONFLICT_CODE,
  pendingChangesApi,
} from '@/services/pendingChangesApi';
import { previewApi } from '@/services/preview';
import { workspacesApi } from '@/services/workspacesApi';
import { getDrupalSettings } from '@/utils/drupal-globals';

import type { PendingChange } from '@/services/pendingChangesApi';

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

describe('publishAllPendingChanges request', () => {
  const pendingKey = 'canvas_page:2:en';
  let publishPosts: Array<Record<string, unknown>>;
  let publishResponse: () => Response;
  // The hash the pending list reports, and a gate that holds back any request
  // that is neither the pending list nor the publish (an "auto-save").
  let serverHash: string;
  let releaseAutoSave: () => void;
  let autoSaveGate: Promise<void>;

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  beforeEach(() => {
    publishPosts = [];
    publishResponse = () => json({ message: 'Published' }, 200);
    serverHash = pendingChange.data_hash;
    autoSaveGate = new Promise((resolve) => {
      releaseAutoSave = resolve;
    });
    (getDrupalSettings() as any).canvas.workspaces = {
      stagingWorkspaceId: 'main',
    };
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        if (request.url.includes('session/token')) {
          return new Response('test-csrf-token', { status: 200 });
        }
        if (request.method === 'GET') {
          return json(
            { [pendingKey]: { ...pendingChange, data_hash: serverHash } },
            200,
          );
        }
        if (!request.url.includes('auto-saves/publish')) {
          // An auto-save: the draft on the server changes once it lands.
          await autoSaveGate;
          serverHash = 'hash-after-auto-save';
          return new Response(null, { status: 204 });
        }
        publishPosts.push(await request.clone().json());
        return publishResponse();
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (getDrupalSettings() as any).canvas.workspaces;
  });

  const setup = async () => {
    const store = makeStore({
      configuration: { baseUrl: 'http://localhost/' },
    } as any);
    await store.dispatch(
      pendingChangesApi.endpoints.getAllPendingChanges.initiate(),
    );
    const publish = () =>
      store.dispatch(
        pendingChangesApi.endpoints.publishAllPendingChanges.initiate(),
      );
    const cached = () =>
      pendingChangesApi.endpoints.getAllPendingChanges.select(undefined)(
        store.getState(),
      ).data;
    return { store, publish, cached };
  };

  // Asserts that the publish request carries the exact data hashes of the
  // cached pending changes, ensuring what is reviewed is what gets sent.
  it('sends the staging workspace and the cached pending list as key => hash', async () => {
    const { publish } = await setup();
    await publish();
    expect(publishPosts).toEqual([
      {
        workspace: 'main',
        pendingChanges: { [pendingKey]: pendingChange.data_hash },
      },
    ]);
  });

  // The user's own edit can still be saving when they click publish. The
  // request waits for it and sends the hash the draft has afterwards, so the
  // server does not refuse the user's own edit as "edited after the review".
  it('waits for an in-flight auto-save of this tab and sends the refreshed hashes', async () => {
    const { store, publish } = await setup();
    // Any running mutation of the layout API stands in for the auto-save.
    const autoSave = store.dispatch(
      componentAndLayoutApi.endpoints.deletePageTranslation.initiate(
        'canvas/api/v0/layout/canvas_page/2',
      ),
    );
    const published = publish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(publishPosts).toEqual([]);

    releaseAutoSave();
    await autoSave;
    await published;
    expect(publishPosts).toEqual([
      {
        workspace: 'main',
        pendingChanges: { [pendingKey]: 'hash-after-auto-save' },
      },
    ]);
  });

  // Asserts that the client always includes the staging workspace ID,
  // ensuring requests target the correct active workspace.
  it('sends a null workspace when drupalSettings has no staging workspace id', async () => {
    delete (getDrupalSettings() as any).canvas.workspaces;
    const { publish } = await setup();
    await publish();
    expect(publishPosts[0]).toEqual({
      workspace: null,
      pendingChanges: { [pendingKey]: pendingChange.data_hash },
    });
  });

  // A 204 response (even when no changes are technically in the payload)
  // acts as a full publish: the pending list is emptied, and the review
  // panel displays the "Published" success state.
  it('treats a 204 as a successful publish and empties the pending list', async () => {
    publishResponse = () => new Response(null, { status: 204 });
    const { publish, cached } = await setup();
    expect(Object.keys(cached() ?? {})).toEqual([pendingKey]);
    await publish();
    expect(cached()).toEqual({});
  });

  // Concern: asserts current behavior, open for discussion. A 403 (for example
  // publish access revoked after the page loaded) is resent once by the base
  // query, which assumes a stale CSRF token, so the publish is POSTed twice.
  // The 403 body lists plain strings, which the review panel cannot attribute
  // to an entity (see the ReviewErrors test).
  it('sends the publish twice when the server answers 403', async () => {
    publishResponse = () =>
      json({ errors: ['You do not have permission to publish.'] }, 403);
    const { store, publish, cached } = await setup();
    await publish();
    expect(publishPosts).toHaveLength(2);
    expect(selectErrors(store.getState())).toEqual({
      errors: ['You do not have permission to publish.'],
    });
    // The pending list is untouched: nothing was published.
    expect(Object.keys(cached() ?? {})).toEqual([pendingKey]);
  });
});

describe('workspace badge freshness', () => {
  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  beforeEach(() => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const request = new Request(input);
      if (request.url.includes('session/token')) {
        return new Response('test-csrf-token', { status: 200 });
      }
      if (request.method === 'DELETE') {
        return json({ message: 'Discarded' }, 200);
      }
      return json({ html: '', autoSaves: {} }, 200);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const makeTestStore = () =>
    makeStore({ configuration: { baseUrl: 'http://localhost/' } } as any);

  // The workspace badge shows whether the workspace has pending changes, so
  // a change to the pending changes has to refresh the cached workspaces.
  it('refreshes the cached workspaces after a discard', async () => {
    const invalidate = vi.spyOn(workspacesApi.util, 'invalidateTags');
    const store = makeTestStore();
    await store.dispatch(
      pendingChangesApi.endpoints.discardPendingChange.initiate(pendingChange),
    );
    expect(invalidate).toHaveBeenCalledWith(['Workspaces']);
  });

  it('refreshes the cached workspaces after an auto-save', async () => {
    const invalidate = vi.spyOn(workspacesApi.util, 'invalidateTags');
    const store = makeTestStore();
    await store.dispatch(
      previewApi.endpoints.postPreview.initiate({
        entityType: 'canvas_page',
        entityId: '2',
        layout: [],
        model: {},
        entity_form_fields: {},
      }),
    );
    expect(invalidate).toHaveBeenCalledWith(['Workspaces']);
  });
});

describe('review request refusals', () => {
  const refuse = (status: number, body: string, contentType: string) =>
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const request = new Request(input);
      if (request.url.includes('session/token')) {
        return new Response('test-csrf-token', { status: 200 });
      }
      return new Response(body, {
        status,
        headers: { 'Content-Type': contentType },
      });
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The panel branches on the HTTP status of the rejected request, so it has
  // to reach it through the real base query, not a mocked rejection.
  it('rejects a stale transition with its HTTP status', async () => {
    refuse(409, JSON.stringify({ errors: ['Stale'] }), 'application/json');
    const store = makeStore({
      configuration: { baseUrl: 'http://localhost/' },
    } as any);
    await expect(
      store
        .dispatch(
          workspacesApi.endpoints.transitionWorkspaceStatus.initiate({
            id: 'campaign',
            transition: 'approve',
          }),
        )
        .unwrap(),
    ).rejects.toMatchObject({ status: 409 });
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
      // The publish request sends the cached pending list, so the server has
      // to list the change first.
      const requestUrl = input instanceof Request ? input.url : url;
      const body = requestUrl.endsWith('canvas/api/v0/auto-saves/pending')
        ? { key: published }
        : {};
      return new Response(JSON.stringify(body), {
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
      pendingChangesApi.endpoints.getAllPendingChanges.initiate(),
    );
    await store.dispatch(
      pendingChangesApi.endpoints.publishAllPendingChanges.initiate(),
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
});
