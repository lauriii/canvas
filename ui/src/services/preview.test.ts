import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeStore } from '@/app/store';
import { initialState as configuration } from '@/features/configuration/configurationSlice';
import {
  initialState as layoutModelInitialState,
  selectNodeCapability,
  selectStyleCapability,
  setComponentStyles,
  setInitialLayoutModel,
} from '@/features/layout/layoutModelSlice';
import {
  isPreviewEditedSince,
  notePreviewEdit,
} from '@/features/layout/preview/previewEdits';
import {
  selectPreviewHtml,
  selectPreviewHtmlEditsAtRequest,
} from '@/features/pagePreview/previewSlice';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import {
  isUpdateComponentInProgress,
  previewApi,
  UPDATE_COMPONENT_COMPLETE_EVENT,
} from '@/services/preview';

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
/** The bodies of the requests, in the order they were sent. */
let sent: unknown[] = [];

vi.mock('sonner', () => ({ toast: vi.fn() }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  respond = [];
  sent = [];
  window.history.pushState({}, '', '/canvas/editor/node/1');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if ((input as Request).url.includes('session/token')) {
      return new Response('token');
    }
    sent.push(await (input as Request).clone().json());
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

describe('updateComponent', () => {
  const setup = (preloadedState = {}) => {
    const store = makeStore({
      configuration: { ...configuration, baseUrl: 'http://localhost/' },
      ...preloadedState,
    });
    const patch = async (
      text: string,
      undoGroup?: string,
      extra: Record<string, unknown> = {},
    ) => {
      const request = store.dispatch(
        previewApi.endpoints.updateComponent.initiate({
          type: EditorFrameContext.ENTITY,
          componentInstanceUuid: C,
          componentType: 'sdc.test.a@1',
          model: { resolved: { text } },
          undoGroup,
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
          ...extra,
        });
        await request;
        await flush();
      };
    };
    // A render built from the store, e.g. after a move.
    const render = async (
      text: string,
      extra: Record<string, unknown> = {},
    ) => {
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
        respond[index]({
          html: `<p>moved, ${text}</p>`,
          autoSaves: {},
          ...extra,
        });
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

  it('tracks the PATCH until its response sets the layout model', async () => {
    const { store, patch, render } = setup();
    const modelsAtComplete: unknown[] = [];
    const onComplete = () =>
      modelsAtComplete.push(store.getState().layoutModel.present.model);
    document.addEventListener(UPDATE_COMPONENT_COMPLETE_EVENT, onComplete);
    try {
      // A preview render is not tracked.
      const settleRender = await render('old');
      expect(isUpdateComponentInProgress()).toBe(false);
      const settlePatch = await patch('new');
      expect(isUpdateComponentInProgress()).toBe(true);
      await settleRender();
      expect(isUpdateComponentInProgress()).toBe(true);
      expect(modelsAtComplete).toHaveLength(0);
      await settlePatch();
      expect(isUpdateComponentInProgress()).toBe(false);
      // The event fires once the response is in the store.
      expect(modelsAtComplete).toEqual([
        { [C]: { resolved: { text: 'new' } } },
      ]);
    } finally {
      document.removeEventListener(UPDATE_COMPONENT_COMPLETE_EVENT, onComplete);
    }
  });

  it('replaces the capabilities with each response, outside undo history', async () => {
    const { store, patch, render } = setup({
      layoutModel: {
        present: { ...layoutModelInitialState, layout, model: {} },
        past: [],
        future: [],
      },
    });
    const capabilities = (remove: boolean) => ({
      regions: { content: { structure: true } },
      nodes: { [C]: { remove, duplicate: true, copy: true } },
      style: { use: remove, custom: false },
    });
    const settlePatch = await patch('new', undefined, {
      capabilities: capabilities(false),
    });
    await settlePatch();
    expect(selectNodeCapability(store.getState(), C, 'remove')).toBe(false);
    expect(selectStyleCapability(store.getState()).use).toBe(false);
    const past = store.getState().layoutModel.past.length;
    const settleRender = await render('new', {
      capabilities: capabilities(true),
    });
    await settleRender();
    expect(selectNodeCapability(store.getState(), C, 'remove')).toBe(true);
    expect(selectStyleCapability(store.getState()).use).toBe(true);
    expect(store.getState().layoutModel.past.length).toBe(past);
    // A response without capabilities keeps the previous ones.
    const settleBare = await render('new');
    await settleBare();
    expect(selectNodeCapability(store.getState(), C, 'remove')).toBe(true);
  });

  it('adds the response to the undo group without sending the group', async () => {
    const { store, patch } = setup({
      layoutModel: {
        present: {
          ...layoutModelInitialState,
          layout,
          model: { [C]: { resolved: { text: 'old' } } },
        },
        past: [],
        future: [],
      },
    });
    const settlePatch = await patch('new', 'ai:1');
    expect(sent.at(-1)).toHaveProperty('componentInstanceUuid', C);
    expect(sent.at(-1)).not.toHaveProperty('undoGroup');
    await settlePatch();
    expect(store.getState().layoutModel.group).toBe('ai:1');
    expect(store.getState().ui.undoStack).toHaveLength(1);
  });
});

describe('postPreview stylesRestored', () => {
  const setup = () => {
    const store = makeStore({
      configuration: { ...configuration, baseUrl: 'http://localhost/' },
    });
    const styledLayout = structuredClone(layout);
    (styledLayout[0].components[0] as any).styles = { spacing: 'large' };
    store.dispatch(
      setInitialLayoutModel({
        ...layoutModelInitialState,
        layout: styledLayout as any,
        model: { [C]: { resolved: {} } } as any,
        updatePreview: false,
      }),
    );
    const styles = () =>
      store.getState().layoutModel.present.layout[0].components[0].styles;
    const setStyles = (value: Record<string, string>) =>
      store.dispatch(
        setComponentStyles({ changes: [{ uuid: C, styles: value }] }),
      );
    // Sends the current layout. The server keeps `spacing: large`.
    const render = async (reason = 'permission') => {
      const request = store.dispatch(
        previewApi.endpoints.postPreview.initiate({
          entityType: 'node',
          entityId: '1',
          layout: store.getState().layoutModel.present.layout,
          model: store.getState().layoutModel.present.model,
          entity_form_fields: {},
        }),
      );
      await flush();
      const index = respond.length - 1;
      return async () => {
        respond[index]({
          html: '<p></p>',
          autoSaves: {},
          stylesRestored: {
            [C]: { styles: { spacing: 'large' }, reason },
          },
        });
        await request;
        await flush();
      };
    };
    return { store, styles, setStyles, render };
  };

  it('puts back the styles the server kept, outside undo history', async () => {
    const { store, styles, setStyles, render } = setup();
    setStyles({ spacing: 'small' });
    const past = store.getState().layoutModel.past.length;
    const undo = store.getState().ui.undoStack.length;
    vi.mocked(toast).mockClear();
    await (
      await render()
    )();
    expect(styles()).toEqual({ spacing: 'large' });
    expect(store.getState().layoutModel.past.length).toBe(past);
    expect(store.getState().ui.undoStack.length).toBe(undo);
    expect(toast).toHaveBeenCalledOnce();
    expect(vi.mocked(toast).mock.calls[0][0]).toBe(
      'Styles were not saved: you do not have permission to change styles.',
    );
  });

  it('shows a general notice for a reason it does not know', async () => {
    const { styles, setStyles, render } = setup();
    setStyles({ spacing: 'small' });
    vi.mocked(toast).mockClear();
    await (
      await render('future_reason')
    )();
    expect(styles()).toEqual({ spacing: 'large' });
    expect(toast).toHaveBeenCalledOnce();
    expect(vi.mocked(toast).mock.calls[0][0]).toBe(
      'Some styles were not saved.',
    );
  });

  it('says when a choice that would not render was not saved', async () => {
    const { styles, setStyles, render } = setup();
    setStyles({ spacing: 'small' });
    vi.mocked(toast).mockClear();
    await (
      await render('unavailable_choice')
    )();
    expect(styles()).toEqual({ spacing: 'large' });
    expect(vi.mocked(toast).mock.calls[0][0]).toBe(
      'Some style choices were not saved: they are not available for this component.',
    );
  });

  it('keeps a style edit made while the request was in flight', async () => {
    const { styles, setStyles, render } = setup();
    setStyles({ spacing: 'small' });
    vi.mocked(toast).mockClear();
    const settle = await render();
    setStyles({ spacing: 'medium' });
    await settle();
    expect(styles()).toEqual({ spacing: 'medium' });
    expect(toast).not.toHaveBeenCalled();
  });
});
