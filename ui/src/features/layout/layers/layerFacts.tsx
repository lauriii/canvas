/**
 * @file
 * Layer facts: short notes and menu items that features add to component rows.
 *
 * A provider reads a component and returns facts, shown as icons with a
 * tooltip at the end of its Layers row, and optionally menu items, offered
 * first in its context menu. Features register built-in providers when this
 * module loads, instead of editing ComponentLayer.tsx. Each provider renders
 * inside its own error boundary: one that throws loses its own facts and menu
 * items, not the row's others or the tree, until the component changes. Facts
 * never add or remove rows.
 *
 * The "extension" provider shows the facts set at runtime, for example from an
 * extension's messages, with setExtensionLayerFacts().
 */

import { useSyncExternalStore } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import {
  ExclamationTriangleIcon,
  InfoCircledIcon,
} from '@radix-ui/react-icons';
import { Flex, Tooltip } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import { UnifiedMenu } from '@/components/UnifiedMenu';
import {
  selectIsInitialized,
  selectNodeRegionStructure,
  selectRegionStructure,
} from '@/features/layout/layoutModelSlice';
import { useHasDegradedStyles } from '@/features/styles/StylesPageNotice';
import { useDefaultLanguageName } from '@/hooks/useDefaultLanguageName';

import type React from 'react';
import type {
  ComponentNode,
  RegionNode,
} from '@/features/layout/layoutModelSlice';

export interface LayerFact {
  tone: 'warning' | 'info';
  /** The tooltip and accessible name of the fact's icon. */
  label: string;
  testId?: string;
}

export interface LayerMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
}

export interface LayerFactProvider {
  id: string;
  /** A hook: the facts about one component. */
  useFacts(node: ComponentNode): LayerFact[];
  /** A hook: the menu items for one component. */
  useMenuItems?(node: ComponentNode): LayerMenuItem[];
}

interface LayerFactsState {
  providers: LayerFactProvider[];
  extensionFacts: Record<string, LayerFact[]>;
}

const NO_FACTS: LayerFact[] = [];

let state: LayerFactsState = { providers: [], extensionFacts: {} };
const listeners = new Set<() => void>();

function emit(next: LayerFactsState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const useLayerFactsState = () => useSyncExternalStore(subscribe, () => state);

// A key per registered provider object, not per ID: a provider replaced under
// the same ID remounts, so React never runs its hooks in the old one's place.
const providerKeys = new WeakMap<LayerFactProvider, number>();
let registrations = 0;

/**
 * Registers a provider, replacing one with the same ID.
 *
 * @return A function that unregisters the provider.
 */
export function registerLayerFactProvider(
  provider: LayerFactProvider,
): () => void {
  providerKeys.set(provider, ++registrations);
  emit({
    ...state,
    providers: [
      ...state.providers.filter(({ id }) => id !== provider.id),
      provider,
    ],
  });
  return () =>
    emit({
      ...state,
      providers: state.providers.filter((candidate) => candidate !== provider),
    });
}

/** Sets the extension facts for one instance, replacing earlier ones. */
export function setExtensionLayerFacts(uuid: string, facts: LayerFact[]): void {
  emit({
    ...state,
    extensionFacts: { ...state.extensionFacts, [uuid]: facts },
  });
}

const TONE_ICONS = {
  warning: ExclamationTriangleIcon,
  info: InfoCircledIcon,
};
// An info fact follows the row's text color, so it stays legible on a
// selected row.
const TONE_STYLES = {
  warning: { color: 'var(--amber-10)' },
  info: { color: 'currentColor', opacity: 0.6 },
};

const ProviderFacts: React.FC<{
  provider: LayerFactProvider;
  node: ComponentNode;
}> = ({ provider, node }) =>
  provider.useFacts(node).map((fact) => {
    const Icon = TONE_ICONS[fact.tone];
    return (
      <Tooltip key={`${fact.tone}:${fact.label}`} content={fact.label}>
        <Flex align="center" data-testid={fact.testId}>
          <Icon style={TONE_STYLES[fact.tone]} aria-label={fact.label} />
        </Flex>
      </Tooltip>
    );
  });

/**
 * The facts every provider has about a component, for a row's trailing
 * content. Renders no element when there are none.
 */
export const LayerFacts: React.FC<{ node: ComponentNode }> = ({ node }) =>
  useLayerFactsState().providers.map((provider) => (
    <ErrorBoundary
      key={providerKeys.get(provider)}
      fallback={null}
      resetKeys={[node]}
    >
      <ProviderFacts provider={provider} node={node} />
    </ErrorBoundary>
  ));

const ProviderMenuItems: React.FC<{
  useMenuItems: NonNullable<LayerFactProvider['useMenuItems']>;
  node: ComponentNode;
}> = ({ useMenuItems, node }) =>
  useMenuItems(node).map((item) => (
    <UnifiedMenu.Item
      key={item.id}
      onClick={(event) => {
        event.stopPropagation();
        item.onSelect();
      }}
    >
      {item.label}
    </UnifiedMenu.Item>
  ));

/** The menu items every provider offers for a component. */
export const LayerMenuItems: React.FC<{ node: ComponentNode }> = ({ node }) =>
  useLayerFactsState().providers.map(
    (provider) =>
      provider.useMenuItems && (
        <ErrorBoundary
          key={providerKeys.get(provider)}
          fallback={null}
          resetKeys={[node]}
        >
          <ProviderMenuItems useMenuItems={provider.useMenuItems} node={node} />
        </ErrorBoundary>
      ),
  );

// Built-in providers.

registerLayerFactProvider({
  id: 'degraded-styles',
  useFacts: (node) =>
    useHasDegradedStyles(node)
      ? [
          {
            tone: 'warning',
            label: 'Uses styles that are no longer available',
            testId: 'canvas-layer-style-warning',
          },
        ]
      : NO_FACTS,
});

// The server locks the structure of a region that all translations share, in
// a non-default translation. Before the layout loads, every region counts as
// locked, so wait. Every row runs this selector on every dispatch, so it walks
// the layout tree only when some region is locked.
registerLayerFactProvider({
  id: 'structure-locked',
  useFacts: (node) => {
    const locked = useAppSelector(
      (state) =>
        selectIsInitialized(state) &&
        state.layoutModel.present.layout.some(
          (region: RegionNode) => !selectRegionStructure(state, region.id),
        ) &&
        !selectNodeRegionStructure(state, node.uuid),
    );
    const defaultLanguageName = useDefaultLanguageName();
    return locked
      ? [
          {
            tone: 'info',
            label: `Placed in a layout shared by all languages. Move or remove it in ${defaultLanguageName}.`,
            testId: 'canvas-layer-structure-locked',
          },
        ]
      : NO_FACTS;
  },
});

registerLayerFactProvider({
  id: 'extension',
  useFacts: (node) =>
    useLayerFactsState().extensionFacts[node.uuid] ?? NO_FACTS,
});
