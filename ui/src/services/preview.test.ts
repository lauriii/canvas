import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import { initialState as configuration } from '@/features/configuration/configurationSlice';
import {
  isPreviewEditedSince,
  notePreviewEdit,
} from '@/features/layout/preview/previewEdits';
import { selectPreviewHtmlEditsAtRequest } from '@/features/pagePreview/previewSlice';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import { previewApi } from '@/services/preview';

const C = '11111111-1111-4111-8111-111111111111';
const layout = [
  {
    id: 'content',
    name: 'Content',
    nodeType: 'region',
    components: [{ uuid: C, type: 'sdc.test.a@1', nodeType: 'component' }],
  },
];

/**
 * Settles the held requests, in the order they were sent.
 *
 * Layout mutations are sent one at a time, so a request is only sent once
 * every request dispatched before it has settled.
 *
 * @see withSerializedLayoutMutations
 */
let respond: Array<(body: unknown) => void> = [];

/** The number of requests dispatched so far, sent or not. */
let dispatched = 0;

/** Settles the request dispatched at `index`, once it has been sent. */
const settle = async (index: number, body: unknown) => {
  await vi.waitFor(() => expect(respond[index]).toBeTypeOf('function'));
  respond[index](body);
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('updateComponent', () => {
  beforeEach(() => {
    respond = [];
    dispatched = 0;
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
      const index = dispatched++;
      return async () => {
        await settle(index, {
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
      const index = dispatched++;
      return async () => {
        await settle(index, { html: `<p>moved, ${text}</p>`, autoSaves: {} });
        await request;
        await flush();
      };
    };
    const isStale = () =>
      isPreviewEditedSince(selectPreviewHtmlEditsAtRequest(store.getState()));
    return { patch, render, isStale };
  };

  // A render requested during a prop edit, e.g. after a move, is sent once the
  // PATCH has settled, so its response cannot arrive before the PATCH response.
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

  it('keeps typing shown until the response for the last keystroke arrives', async () => {
    const { patch, isStale } = setup();
    // Each keystroke is shown in the preview, then sent.
    notePreviewEdit();
    const settleA = await patch('a');
    notePreviewEdit();
    const settleAb = await patch('ab');
    await settleA();
    expect(isStale()).toBe(true);
    await settleAb();
    expect(isStale()).toBe(false);
  });
});
