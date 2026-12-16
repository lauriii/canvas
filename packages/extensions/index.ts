interface CanvasData {
  previewHtml: string;
  selectedComponentUuid: string | undefined;
}

interface CanvasMessage<T = unknown> {
  type: string;
  payload: T;
}

type UnsubscribeFn = () => void;

/**
 * Get data from Canvas for a specific type (one-time request).
 */
function get<K extends keyof CanvasData>(type: K): Promise<CanvasData[K]> {
  return new Promise((resolve) => {
    const handler = (event: MessageEvent<CanvasMessage<CanvasData[K]>>) => {
      if (event.data.type === `canvas:data:get:${type}`) {
        resolve(event.data.payload);
        window.removeEventListener('message', handler);
      }
    };

    window.addEventListener('message', handler);

    window.parent.postMessage(
      { type: `canvas:data:get:${type}` },
      window.location.origin,
    );
  });
}

/**
 * Subscribe to data changes from Canvas.
 */
function subscribe<K extends keyof CanvasData>(
  type: K,
  callback: (data: CanvasData[K]) => void,
): UnsubscribeFn {
  const handler = (event: MessageEvent<CanvasMessage<CanvasData[K]>>) => {
    if (event.data.type === `canvas:data:subscribe:${type}`) {
      callback(event.data.payload);
    }
  };

  window.addEventListener('message', handler);

  window.parent.postMessage(
    { type: `canvas:data:subscribe:${type}` },
    window.location.origin,
  );

  // Return unsubscribe function.
  return () => {
    window.parent.postMessage(
      { type: `canvas:data:unsubscribe:${type}` },
      window.location.origin,
    );
    window.removeEventListener('message', handler);
  };
}

// Convenience wrappers for specific data types.

/**
 * Get preview HTML.
 */
export function getPreviewHtml(): Promise<string> {
  return get('previewHtml');
}

/**
 * Subscribe to preview HTML changes.
 */
export function subscribeToPreviewHtml(
  callback: (html: string) => void,
): UnsubscribeFn {
  return subscribe('previewHtml', callback);
}

/**
 * Get currently selected component UUID.
 */
export function getSelectedComponentUuid(): Promise<string | undefined> {
  return get('selectedComponentUuid');
}

/**
 * Subscribe to currently selected component UUID changes.
 */
export function subscribeToSelectedComponentUuid(
  callback: (uuid: string | undefined) => void,
): UnsubscribeFn {
  return subscribe('selectedComponentUuid', callback);
}

// Contributions and commands. See ADR 0039 in the Canvas codebase.

/**
 * A short note about a component, shown as an icon with a tooltip at the end
 * of its row in the Layers panel.
 */
export interface LayerFact {
  tone: 'warning' | 'info';
  /** The icon's tooltip and accessible name. */
  label: string;
}

/**
 * An action offered in the context menu of components.
 */
export interface ComponentAction {
  /** Unique among the extension's actions. */
  id: string;
  /** The menu item's label. */
  label: string;
  /**
   * The component IDs the action applies to, such as `sdc.my_theme.card`.
   * Omit it to offer the action on every component.
   */
  appliesTo?: string[];
}

function post(type: string, payload: unknown): void {
  window.parent.postMessage({ type, payload }, window.location.origin);
}

/**
 * Set the facts shown on component rows in the Layers panel.
 *
 * Replaces every fact the extension set earlier: pass `{}` to remove them all.
 * The facts stay after the extension closes, until it sets facts again or the
 * editor reloads.
 */
export function contributeLayerFacts(facts: Record<string, LayerFact[]>): void {
  post('canvas:contribute:layerFacts', facts);
}

const actions = new Map<
  string,
  { action: ComponentAction; onSelect: (uuid: string) => void }
>();

let listening = false;

// Calls an action's onSelect() for Canvas' `canvas:action:<id>` messages.
function listenForActions(): void {
  if (listening) return;
  listening = true;
  window.addEventListener(
    'message',
    (event: MessageEvent<CanvasMessage<{ uuid?: unknown } | undefined>>) => {
      const type = event.data?.type;
      const uuid = event.data?.payload?.uuid;
      if (
        event.source !== window.parent ||
        typeof type !== 'string' ||
        !type.startsWith('canvas:action:') ||
        typeof uuid !== 'string'
      ) {
        return;
      }
      actions.get(type.slice('canvas:action:'.length))?.onSelect(uuid);
    },
  );
}

/**
 * Offer an action in the context menu of components.
 *
 * Registering an action with the ID of an earlier one replaces it. Actions are
 * offered while the extension is open.
 *
 * @param action - The action.
 * @param onSelect - Called with the component's UUID when the user picks the
 *   action.
 * @returns A function that removes the action.
 */
export function registerComponentAction(
  action: ComponentAction,
  onSelect: (uuid: string) => void,
): UnsubscribeFn {
  listenForActions();
  const registration = { action, onSelect };
  actions.set(action.id, registration);
  const contribute = () =>
    post(
      'canvas:contribute:componentActions',
      [...actions.values()].map((entry) => entry.action),
    );
  contribute();
  return () => {
    if (actions.get(action.id) === registration) {
      actions.delete(action.id);
      contribute();
    }
  };
}

/**
 * Select a component in the editor, as a click on it does.
 *
 * Canvas ignores a UUID that is not in the current layout.
 */
export function selectComponent(uuid: string): void {
  post('canvas:command:select', { uuid });
}
