import { useCallback, useEffect } from 'react';

import { selectComponent } from '@/app/ExtensionUtilsFacade';
import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import {
  setExtensionComponentActions,
  setExtensionLayerFacts,
} from '@/features/layout/layers/layerFacts';
import { selectLayout } from '@/features/layout/layoutModelSlice';
import { findComponentByUuid } from '@/features/layout/layoutUtils';
import { selectPreviewHtml } from '@/features/pagePreview/previewSlice';
import { selectSelectedComponentUuid } from '@/features/ui/uiSlice';

import {
  selectActiveExtension,
  selectSubscriptions,
  setSubscriptions,
} from './extensionsSlice';

import type {
  ExtensionComponentAction,
  LayerFact,
} from '@/features/layout/layers/layerFacts';
import type { Extension } from '@/types/Extensions';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

// The origin an extension's iframe posts from and receives messages on: the
// origin of an absolute URL, else Canvas' own.
function extensionOrigin(extension: Extension): string | null {
  if (
    extension.url.startsWith('http://') ||
    extension.url.startsWith('https://')
  ) {
    try {
      return new URL(extension.url).origin;
    } catch {
      return null;
    }
  }
  return window.location.origin;
}

const extensionWindow = (extension: Extension) =>
  (
    document.getElementById(
      `canvas-extension-iframe-${extension.id}`,
    ) as HTMLIFrameElement | null
  )?.contentWindow ?? null;

/**
 * The valid facts of a `canvas:contribute:layerFacts` payload, per UUID.
 *
 * Keeps only a fact's tone and label.
 */
function parseLayerFacts(payload: unknown): Record<string, LayerFact[]> {
  const facts: Record<string, LayerFact[]> = {};
  if (!isRecord(payload)) return facts;
  Object.entries(payload).forEach(([uuid, list]) => {
    if (!Array.isArray(list)) return;
    const valid = list.flatMap((fact): LayerFact[] =>
      isRecord(fact) &&
      (fact.tone === 'warning' || fact.tone === 'info') &&
      isNonEmptyString(fact.label)
        ? [{ tone: fact.tone, label: fact.label }]
        : [],
    );
    if (valid.length > 0) facts[uuid] = valid;
  });
  return facts;
}

/** The valid actions of a `canvas:contribute:componentActions` payload. */
function parseComponentActions(
  payload: unknown,
): Omit<ExtensionComponentAction, 'onSelect'>[] {
  if (!Array.isArray(payload)) return [];
  const actions = new Map<string, Omit<ExtensionComponentAction, 'onSelect'>>();
  payload.forEach((action) => {
    if (
      !isRecord(action) ||
      !isNonEmptyString(action.id) ||
      !isNonEmptyString(action.label)
    ) {
      return;
    }
    const { id, label, appliesTo } = action;
    if (appliesTo === undefined) {
      actions.set(id, { id, label });
    } else if (
      Array.isArray(appliesTo) &&
      appliesTo.every((componentId) => typeof componentId === 'string')
    ) {
      actions.set(id, { id, label, appliesTo });
    }
  });
  return [...actions.values()];
}

/**
 * Answers the open extension's messages, and sends it the data it subscribes
 * to.
 *
 * Besides data requests (`canvas:data:*`), the open extension may contribute
 * layer facts and component actions (`canvas:contribute:*`) and select a
 * component (`canvas:command:select`). See ADR 0039.
 */
export default function useExtensions() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const activeExtension = useAppSelector(selectActiveExtension);
  const subscriptions = useAppSelector(selectSubscriptions);
  const previewHtml = useAppSelector(selectPreviewHtml);
  const selectedComponentUuid = useAppSelector(selectSelectedComponentUuid);

  // Helper function to get data for a specific type.
  const getDataForType = useCallback(
    (dataType: string): any => {
      switch (dataType) {
        case 'previewHtml':
          return previewHtml;
        case 'selectedComponentUuid':
          return selectedComponentUuid;
        default:
          return null;
      }
    },
    [previewHtml, selectedComponentUuid],
  );

  // Listen for data requests and subscription requests from extensions.
  const handleMessage = useCallback(
    (event: MessageEvent) => {
      if (!activeExtension || activeExtension.type === 'page') return;

      // Validate origin.
      const expectedOrigin = extensionOrigin(activeExtension);
      if (!expectedOrigin || event.origin !== expectedOrigin) return;

      const messageType = event.data.type;

      // Handle one-time data requests: canvas:data:get:<type>
      if (messageType?.startsWith('canvas:data:get:')) {
        const dataType = messageType.replace('canvas:data:get:', '');
        const contentWindow = extensionWindow(activeExtension);

        if (contentWindow) {
          const data = getDataForType(dataType);
          contentWindow.postMessage(
            {
              type: `canvas:data:get:${dataType}`,
              payload: data,
            },
            expectedOrigin,
          );
        }
      }

      // Handle subscription requests: canvas:data:subscribe:<type>
      if (messageType?.startsWith('canvas:data:subscribe:')) {
        const dataType = messageType.replace('canvas:data:subscribe:', '');
        if (!subscriptions.includes(dataType)) {
          dispatch(setSubscriptions([...subscriptions, dataType]));
        }
      }

      // Handle unsubscribe requests: canvas:data:unsubscribe:<type>
      if (messageType?.startsWith('canvas:data:unsubscribe:')) {
        const dataType = messageType.replace('canvas:data:unsubscribe:', '');
        dispatch(setSubscriptions(subscriptions.filter((s) => s !== dataType)));
      }

      // Contributions and commands are accepted only from the open
      // extension's own iframe.
      const source = extensionWindow(activeExtension);
      if (!source || event.source !== source) return;
      const { payload } = event.data;

      switch (messageType) {
        case 'canvas:contribute:layerFacts':
          setExtensionLayerFacts(activeExtension.id, parseLayerFacts(payload));
          break;
        case 'canvas:contribute:componentActions':
          setExtensionComponentActions(
            parseComponentActions(payload).map((action) => ({
              ...action,
              onSelect: (uuid: string) =>
                source.postMessage(
                  { type: `canvas:action:${action.id}`, payload: { uuid } },
                  expectedOrigin,
                ),
            })),
          );
          break;
        case 'canvas:command:select': {
          const uuid = isRecord(payload) ? payload.uuid : undefined;
          if (
            isNonEmptyString(uuid) &&
            findComponentByUuid(selectLayout(store.getState()), uuid)
          ) {
            selectComponent(uuid);
          }
          break;
        }
      }
    },
    [activeExtension, dispatch, getDataForType, store, subscriptions],
  );

  useEffect(() => {
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [handleMessage]);

  // An extension's actions go when it closes: nothing would receive them. Its
  // facts stay, so they can be seen in the Layers panel (see ADR 0039).
  const activeExtensionId = activeExtension?.id;
  useEffect(() => () => setExtensionComponentActions([]), [activeExtensionId]);

  // Send subscription data to the active extension iframe when data changes.
  useEffect(() => {
    if (
      !activeExtension ||
      activeExtension.type === 'page' ||
      subscriptions.length === 0
    ) {
      return;
    }

    const contentWindow = extensionWindow(activeExtension);
    const targetOrigin = extensionOrigin(activeExtension);
    if (!contentWindow || !targetOrigin) return;

    try {
      // Send separate message for each subscription.
      subscriptions.forEach((dataType) => {
        const data = getDataForType(dataType);
        contentWindow.postMessage(
          {
            type: `canvas:data:subscribe:${dataType}`,
            payload: data,
          },
          targetOrigin,
        );
      });
    } catch (error) {
      console.error('Failed to send messages to extension:', error);
    }
  }, [activeExtension, subscriptions, getDataForType]);
}
