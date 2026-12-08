import { createElement } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { initialState as configuration } from '@/features/configuration/configurationSlice';
import { selectModel } from '@/features/layout/layoutModelSlice';
import {
  isPreviewEditedSince,
  notePreviewEdit,
} from '@/features/layout/preview/previewEdits';
import {
  selectPreviewHtml,
  selectPreviewHtmlEditsAtRequest,
} from '@/features/pagePreview/previewSlice';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';
import {
  createLayoutSaveQueue,
  previewApi,
  useQueuedPostPreviewMutation,
  waitForComponentUpdates,
  waitForLayoutSave,
} from '@/services/preview';

import type { ComponentProps } from 'react';

const C = '11111111-1111-4111-8111-111111111111';
const layout = [
  {
    id: 'content',
    name: 'Content',
    nodeType: 'region',
    components: [{ uuid: C, type: 'sdc.test.a@1', nodeType: 'component' }],
  },
];

/** Settles the held requests, in the order they were sent. */
let respond: Array<(body: unknown) => void> = [];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('updateComponent', () => {
  beforeEach(() => {
    respond = [];
    window.history.pushState({}, '', '/canvas/editor/node/1');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      if ((input as Request).url.includes('session/token')) {
        return new Response('token');
      }
      return new Promise<Response>((resolve) => {
        respond.push((body) =>
          resolve(
            new Response(JSON.stringify(body), {
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        );
      });
    });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    // Let the timer popCanvasLayoutRequest() starts run while the document
    // still exists.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  const setup = () => {
    const store = makeStore({
      configuration: { ...configuration, baseUrl: 'http://localhost/' },
    });
    const patch = async (text: string) => {
      const request = store.dispatch(
        previewApi.endpoints.updateComponent.initiate({
          type: EditorFrameContext.ENTITY,
          componentInstanceUuid: C,
          componentType: 'sdc.test.a@1',
          model: { resolved: { text } },
        }),
      );
      await flush();
      const index = respond.length - 1;
      return async () => {
        respond[index]({
          html: `<p>${text}</p>`,
          layout,
          model: { [C]: { resolved: { text } } },
          autoSaves: {},
        });
        await request;
        await flush();
      };
    };
    // A render built from the store, e.g. after a move.
    const render = async (text: string) => {
      const request = store.dispatch(
        previewApi.endpoints.postPreview.initiate({
          entityType: 'node',
          entityId: '1',
          layout,
          model: { [C]: { resolved: { text } } },
          entity_form_fields: {},
        }),
      );
      await flush();
      const index = respond.length - 1;
      return async () => {
        respond[index]({ html: `<p>moved, ${text}</p>`, autoSaves: {} });
        await request;
        await flush();
      };
    };
    const isStale = () =>
      isPreviewEditedSince(selectPreviewHtmlEditsAtRequest(store.getState()));
    return { store, patch, render, isStale };
  };

  // A prop value reaches the model only with the PATCH response, so a render
  // requested meanwhile, e.g. after a move, doesn't show it.
  it('shows a prop value whose response arrives after the render of a later move', async () => {
    const { store, patch, render, isStale } = setup();
    const settlePatch = await patch('new');
    notePreviewEdit();
    const settleRender = await render('old');
    await settleRender();
    await settlePatch();
    expect(selectPreviewHtml(store.getState())).toBe('<p>new</p>');
    expect(isStale()).toBe(false);
  });

  it('keeps a later move shown while its render is on its way', async () => {
    const { patch, render, isStale } = setup();
    const settlePatch = await patch('new');
    notePreviewEdit();
    const settleRender = await render('old');
    await settlePatch();
    expect(isStale()).toBe(true);
    await settleRender();
    expect(isStale()).toBe(false);
  });

  it('keeps typing shown when an earlier response arrives last', async () => {
    const { patch, isStale } = setup();
    // Each keystroke is shown in the preview, then sent.
    notePreviewEdit();
    const settleA = await patch('a');
    notePreviewEdit();
    const settleAb = await patch('ab');
    await settleAb();
    expect(isStale()).toBe(false);
    await settleA();
    expect(isStale()).toBe(true);
  });

  it('waits until the editor frame has saved a layout change', async () => {
    const { store } = setup();
    let isSaved = false;
    waitForLayoutSave(store, Date.now()).then(() => {
      isSaved = true;
    });
    const request = store.dispatch(
      previewApi.endpoints.postPreview.initiate(
        {
          entityType: 'node',
          entityId: '1',
          layout,
          model: {},
          entity_form_fields: {},
        },
        { fixedCacheKey: 'editorFramePreview' },
      ),
    );
    await flush();
    expect(isSaved).toBe(false);
    respond[respond.length - 1]({ html: '<p>saved</p>', autoSaves: {} });
    await request;
    await flush();
    expect(isSaved).toBe(true);
  });

  it('waits until the form has saved a change to the model', async () => {
    const { store, patch } = setup();
    // A form change marks a layout request as in progress at once, and sends
    // its request after a debounce.
    document.body.setAttribute(
      'data-canvas-layout-request-in-progress',
      'true',
    );
    let isSaved = false;
    waitForComponentUpdates().then(() => {
      isSaved = true;
    });
    await flush();
    expect(isSaved).toBe(false);
    const settlePatch = await patch('new');
    expect(isSaved).toBe(false);
    await settlePatch();
    // popCanvasLayoutRequest() removes the attribute after a timer.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(isSaved).toBe(true);
    expect(selectModel(store.getState())[C]).toEqual({
      resolved: { text: 'new' },
    });
  });
});

describe('createLayoutSaveQueue', () => {
  it('sends one save at a time, and then only the newest waiting one', async () => {
    const queue = createLayoutSaveQueue();
    const sent: string[] = [];
    const settle: Array<() => void> = [];
    const save = (body: string) =>
      queue.send(() => {
        sent.push(body);
        return new Promise<string>((resolve) => {
          settle.push(() => resolve(body));
        });
      });
    let isIdle = false;
    const first = save('a');
    const second = save('ab');
    const third = save('abc');
    queue.waitUntilIdle().then(() => {
      isIdle = true;
    });
    let isSecondSettled = false;
    second.then(
      () => (isSecondSettled = true),
      () => (isSecondSettled = true),
    );
    await flush();
    expect(sent).toEqual(['a']);
    settle[0]();
    await expect(first).resolves.toBe('a');
    await flush();
    expect(sent).toEqual(['a', 'abc']);
    expect(isIdle).toBe(false);
    settle[1]();
    await expect(third).resolves.toBe('abc');
    await flush();
    expect(isIdle).toBe(true);
    expect(isSecondSettled).toBe(false);
  });

  it('sends the next save after a failed one', async () => {
    const queue = createLayoutSaveQueue();
    let fail: (error: Error) => void = () => {};
    const failed = queue.send(
      () =>
        new Promise<string>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const next = queue.send(() => Promise.resolve('next'));
    fail(new Error('Conflict'));
    await expect(failed).rejects.toThrow('Conflict');
    await expect(next).resolves.toBe('next');
  });
});

describe('useQueuedPostPreviewMutation', () => {
  it('keeps its trigger across renders', () => {
    const store = makeStore({});
    const { result, rerender } = renderHook(
      () => useQueuedPostPreviewMutation(),
      {
        wrapper: ({ children }) =>
          createElement(
            Provider,
            { store } as ComponentProps<typeof Provider>,
            children,
          ),
      },
    );
    const [trigger] = result.current;
    rerender();
    expect(result.current[0]).toBe(trigger);
  });
});

describe('template and pattern layout saves', () => {
  let urls: string[] = [];
  beforeEach(() => {
    urls = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const { url } = input as Request;
      if (url.includes('session/token')) {
        return new Response('token');
      }
      urls.push(url);
      return new Response(JSON.stringify({ html: '', autoSaves: {} }), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('are sent to the entity named in the save, not the current location', async () => {
    const store = makeStore({
      configuration: { ...configuration, baseUrl: 'http://localhost/' },
    });
    const save = { layout, model: {}, entity_form_fields: {} };
    // The editor has moved on to another pattern and template.
    window.history.pushState({}, '', '/canvas/pattern/other');
    await store.dispatch(
      componentAndLayoutApi.endpoints.postPatternLayout.initiate({
        patternId: 'hero',
        ...save,
      }),
    );
    window.history.pushState({}, '', '/canvas/template/node/page/full/2');
    await store.dispatch(
      componentAndLayoutApi.endpoints.postTemplateLayout.initiate({
        entityType: 'node',
        bundle: 'article',
        viewMode: 'teaser',
        previewEntityId: '1',
        ...save,
      }),
    );
    expect(urls).toEqual([
      'http://localhost/canvas/api/v0/layout-pattern/hero',
      'http://localhost/canvas/api/v0/layout-content-template/node.article.teaser/1',
    ]);
  });
});
