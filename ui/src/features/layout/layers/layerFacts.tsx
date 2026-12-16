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
 * The "extension" provider shows the facts and actions that extensions
 * contribute with messages (see ADR 0039), set with setExtensionLayerFacts()
 * and setExtensionComponentActions().
 */

import { useSyncExternalStore } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import {
  ExclamationTriangleIcon,
  InfoCircledIcon,
  Link2Icon,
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
import { isLinkedPatternComponentType } from '@/services/patterns';

import type React from 'react';
import type {
  ComponentNode,
  RegionNode,
} from '@/features/layout/layoutModelSlice';

export interface LayerFact {
  /** `link`: the component renders content kept elsewhere. */
  tone: 'warning' | 'info' | 'link';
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
  /**
   * A hook: the facts about one component, no two with the same tone and
   * label.
   */
  useFacts(node: ComponentNode): LayerFact[];
  /** A hook: the menu items for one component. */
  useMenuItems?(node: ComponentNode): LayerMenuItem[];
}

/** An action an extension offers in the context menu of components. */
export interface ExtensionComponentAction {
  id: string;
  label: string;
  /**
   * The component config entity IDs, without a version, that the action
   * applies to. Omitted: every component.
   */
  appliesTo?: string[];
  /** Called with the UUID of the component whose menu offered the action. */
  onSelect: (uuid: string) => void;
}

interface LayerFactsState {
  providers: LayerFactProvider[];
  /** Per extension ID: the facts per component instance UUID. */
  extensionFacts: Record<string, Record<string, LayerFact[]>>;
  extensionActions: ExtensionComponentAction[];
}

const NO_FACTS: LayerFact[] = [];

let state: LayerFactsState = {
  providers: [],
  extensionFacts: {},
  extensionActions: [],
};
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

/**
 * Sets the facts one extension contributes, keyed by component instance UUID.
 *
 * Replaces every fact that extension set earlier, and no other extension's.
 */
export function setExtensionLayerFacts(
  extensionId: string,
  facts: Record<string, LayerFact[]>,
): void {
  emit({
    ...state,
    extensionFacts: { ...state.extensionFacts, [extensionId]: facts },
  });
}

/** Sets the open extension's component actions, replacing earlier ones. */
export function setExtensionComponentActions(
  actions: ExtensionComponentAction[],
): void {
  emit({ ...state, extensionActions: actions });
}

const TONE_ICONS = {
  warning: ExclamationTriangleIcon,
  info: InfoCircledIcon,
  link: Link2Icon,
};
// Info and link facts follow the row's text color, so they stay legible on a
// selected row.
const TONE_STYLES = {
  warning: { color: 'var(--amber-10)' },
  info: { color: 'currentColor', opacity: 0.6 },
  link: { color: 'currentColor', opacity: 0.6 },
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

// A linked pattern renders its pattern's current tree, so its content is
// changed in the pattern editor, or after detaching it into a copy.
registerLayerFactProvider({
  id: 'linked-pattern',
  useFacts: (node) =>
    isLinkedPatternComponentType(node.type)
      ? [
          {
            tone: 'link',
            label:
              'Linked pattern. Edit the pattern to change it everywhere, or detach it to change only this copy.',
            testId: 'canvas-layer-linked-pattern',
          },
        ]
      : NO_FACTS,
});

registerLayerFactProvider({
  id: 'extension',
  // Two extensions, or one extension's list, may hold the same fact: show it
  // once.
  useFacts: (node) => {
    const facts = Object.values(useLayerFactsState().extensionFacts).flatMap(
      (facts) => facts[node.uuid] ?? NO_FACTS,
    );
    return facts.filter(
      (fact, index) =>
        facts.findIndex(
          ({ tone, label }) => tone === fact.tone && label === fact.label,
        ) === index,
    );
  },
  useMenuItems: (node) => {
    const [componentId] = node.type.split('@');
    return useLayerFactsState()
      .extensionActions.filter(
        ({ appliesTo }) => !appliesTo || appliesTo.includes(componentId),
      )
      .map(({ id, label, onSelect }) => ({
        id,
        label,
        onSelect: () => onSelect(node.uuid),
      }));
  },
});
