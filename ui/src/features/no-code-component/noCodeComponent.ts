/**
 * Pure helpers for editing a no-code component (a synced pattern).
 *
 * Props and slots are edited with the code editor's props and slots UI, so
 * they are converted with the code editor's serializers. Slots are stored in
 * the shape of a content template's exposed slots.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */

import { isEqual } from 'lodash';

import derivedPropTypes from '@/features/code-editor/component-data/derivedPropTypes';
import { DEFAULT_EXAMPLES } from '@/features/code-editor/component-data/Props';
import {
  deserializeProps,
  deserializeRequired,
  deserializeSlots,
  getMachineNameError,
  getPropMachineName,
  serializeProps,
  serializeRequired,
  serializeSlots,
} from '@/features/code-editor/utils/utils';
import { isGridType } from '@/features/grid/gridLayout';
import {
  exposedSlotsToServer,
  filterNonMarkerComponents,
} from '@/features/layout/exposedSlots';
import { NodeType } from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  findSlotById,
  getDisplayNameForNode,
  walkNodesInOrder,
} from '@/features/layout/layoutUtils';

import type {
  ComponentNode,
  ExposedSlotDefinition,
  NoCodeComponentDefinition,
  RegionNode,
  SlotNode,
} from '@/features/layout/layoutModelSlice';
import type {
  CodeComponentProp,
  CodeComponentPropSerialized,
  CodeComponentSlot,
} from '@/types/CodeComponent';
import type { ComponentsList } from '@/types/Component';
import type {
  NoCodeComponentSlot,
  PatternComponentDefinition,
} from '@/types/Pattern';

/**
 * Prop types of the code editor that no-code components do not offer.
 *
 * A content entity reference prop of a code component keeps its field
 * expressions in the code component's data dependencies, which patterns lack.
 */
export const NO_CODE_EXCLUDED_PROP_TYPES = ['contentEntityReference'];

/**
 * Router state that makes the Component panel show one of its props or slots.
 */
export interface PropFocusState {
  // The machine name of the prop.
  focusProp?: string;
  // Whether to focus the example value of the prop rather than its name.
  focusExample?: boolean;
  // The ID of the slot in the slots UI, whose name is focused.
  focusSlotId?: string;
}

/**
 * Gets the prop that a validation error of a component is about.
 *
 * @param pointer - The source pointer of the error, such as `props.count`,
 *   `props.count.examples` for an error about its example value, or
 *   `props.count.enum` for an error about its options.
 */
export const getPropFocusFromPointer = (
  pointer: string | undefined,
): PropFocusState | undefined => {
  const match = pointer?.match(
    /^props\.([^.]+)(?:\.(examples)|\.(?:items\.)?enum)?$/,
  );
  return match ? { focusProp: match[1], focusExample: !!match[2] } : undefined;
};

/**
 * PHP encodes an empty map as a JSON array, so accept both.
 */
const asMap = <T>(value: Record<string, T> | T[] | undefined | null) =>
  value && !Array.isArray(value) ? value : ({} as Record<string, T>);

/**
 * Converts the pattern Layout API's component definition to the slice state.
 *
 * @returns The definition, or undefined when the pattern is not synced.
 */
export const noCodeComponentFromServer = (
  component: PatternComponentDefinition | undefined,
): NoCodeComponentDefinition | undefined => {
  if (!component?.synced) {
    return undefined;
  }
  return {
    props: asMap(component.props),
    required: Array.isArray(component.required) ? component.required : [],
    slots: Object.fromEntries(
      Object.entries(asMap<NoCodeComponentSlot>(component.slots)).map(
        ([name, slot]) => [
          name,
          {
            label: slot.label,
            componentUuid: slot.component_uuid,
            slotName: slot.slot_name,
          },
        ],
      ),
    ),
  };
};

/**
 * Converts the slice state to the pattern Layout API's `component` body key.
 */
export const noCodeComponentToServer = (
  definition: NoCodeComponentDefinition,
): {
  props: Record<string, CodeComponentPropSerialized>;
  required: string[];
  slots: Record<string, NoCodeComponentSlot>;
} => ({
  props: definition.props,
  required: definition.required,
  // Same shape as a content template's exposed slots.
  slots: exposedSlotsToServer(definition.slots),
});

/**
 * Serializes the code editor's slots, each with the slot in the tree it uses.
 *
 * Slots are keyed by the machine names that the code editor's serializer
 * derives from their names, which are their labels. A slot without a target
 * cannot be saved, so it is left out.
 */
export const serializeNoCodeSlots = (
  slots: CodeComponentSlot[],
): NoCodeComponentDefinition['slots'] => {
  const withTarget = slots.filter((slot) => slot.target);
  const targets = new Map(
    withTarget.map((slot) => [getPropMachineName(slot.name), slot.target!]),
  );
  return Object.fromEntries(
    Object.entries(serializeSlots(withTarget)).map(([name, { title }]) => {
      const [componentUuid, slotName] = targets.get(name)!.split('/');
      return [name, { label: title, componentUuid, slotName }];
    }),
  );
};

/**
 * Deserializes slots for the code editor's slots UI.
 *
 * A slot keeps the ID of the slot with the same machine name in `current`, so
 * React keys and the saved slot IDs stay stable when the slots are loaded
 * again, such as after an undo.
 */
export const deserializeNoCodeSlots = (
  slots: NoCodeComponentDefinition['slots'],
  current: CodeComponentSlot[] = [],
): CodeComponentSlot[] => {
  const currentIds = new Map(
    current
      .filter((slot) => slot.name)
      .map((slot) => [getPropMachineName(slot.name), slot.id]),
  );
  const entries = Object.entries(slots);
  return deserializeSlots(
    Object.fromEntries(
      entries.map(([name, { label }]) => [name, { title: label }]),
    ),
  ).map((slot, index) => {
    const [name, { componentUuid, slotName }] = entries[index];
    return {
      ...slot,
      id: currentIds.get(name) ?? slot.id,
      target: `${componentUuid}/${slotName}`,
    };
  });
};

/**
 * Whether the published component has a slot.
 *
 * @param name
 *   The machine name of the slot.
 * @param publishedNames
 *   The names of the published slots, or undefined to count every slot as
 *   published.
 */
export const isPublishedSlotName = (
  name: string,
  publishedNames: readonly string[] | undefined,
): boolean => !publishedNames || publishedNames.includes(name);

/**
 * Finds the slots that keep their name, because the published component has
 * them.
 *
 * @param slots
 *   The slots in the slots UI.
 * @param publishedNames
 *   The names of the published slots, or undefined to count every slot as
 *   published.
 *
 * @returns The IDs of the saved slots.
 */
export const getSavedSlotIds = (
  slots: CodeComponentSlot[],
  publishedNames: readonly string[] | undefined,
): string[] =>
  slots
    .filter((slot) => {
      const name = getPropMachineName(slot.name);
      return name && isPublishedSlotName(name, publishedNames);
    })
    .map((slot) => slot.id);

/**
 * Serializes the code editor's props, required prop IDs, and slots.
 */
export const serializeNoCodeComponent = (
  props: CodeComponentProp[],
  requiredIds: string[],
  slots: CodeComponentSlot[],
): NoCodeComponentDefinition => ({
  ...serializeNoCodeProps(props, requiredIds),
  slots: serializeNoCodeSlots(slots),
});

/**
 * Serializes the code editor's props and required prop IDs.
 */
export const serializeNoCodeProps = (
  props: CodeComponentProp[],
  requiredIds: string[],
): Pick<NoCodeComponentDefinition, 'props' | 'required'> => ({
  props: serializeProps(props),
  required: serializeRequired(props, requiredIds),
});

// Keys that do not change which values a prop accepts, so the server ignores
// them when it compares a prop with its published version.
// @see \Drupal\canvas\PropShape\PropShape::normalizePropSchema()
const NON_SHAPE_KEYS = [
  'title',
  'description',
  'examples',
  'default',
  'meta:enum',
  'x-translation-context',
  'x-canvas-color-picker',
  'x-canvas-color-folders',
];

const toShape = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(toShape);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !NON_SHAPE_KEYS.includes(key))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, toShape(item)]),
    );
  }
  return value;
};

const getSerializedPropShape = (
  prop: CodeComponentPropSerialized | undefined,
): string => JSON.stringify(toShape(prop ?? null));

/**
 * The shape of a prop: the values it accepts, such as its type and options.
 *
 * @returns A string that is the same for props of the same shape.
 */
export const getPropShape = (prop: CodeComponentProp): string =>
  getSerializedPropShape(Object.values(serializeProps([prop]))[0]);

/**
 * A prop of the published component.
 */
export interface PublishedProp {
  shape: string;
  derivedType: CodeComponentProp['derivedType'];
}

/**
 * The props of the published component, keyed by machine name.
 */
export const getPublishedProps = (
  props: Record<string, CodeComponentPropSerialized> | undefined,
): Map<string, PublishedProp> =>
  new Map(
    Object.entries(asMap(props)).map(([machineName, serialized]) => {
      // Loaded like the props in the props UI, so that their shapes compare.
      const [prop] = deserializeProps({ [machineName]: serialized });
      return [
        machineName,
        { shape: getPropShape(prop), derivedType: prop.derivedType },
      ];
    }),
  );

/**
 * A prop that keeps its name and type, because it is published.
 */
export interface SavedProp {
  id: string;
  shape: string;
}

/**
 * Finds the props that have the name and shape of a published prop.
 *
 * @param props
 *   The props in the props UI.
 * @param published
 *   The published props, or undefined to count every prop as published.
 * @param previous
 *   The saved props found before. A published prop that is not in `props`,
 *   such as one that was removed, keeps its ID here, so that it is locked
 *   again when an undo restores it.
 *
 * @returns The saved props, keyed by machine name.
 */
export const getSavedProps = (
  props: CodeComponentProp[],
  published: ReadonlyMap<string, PublishedProp> | undefined,
  previous: ReadonlyMap<string, SavedProp> = new Map(),
): Map<string, SavedProp> => {
  const saved = new Map<string, SavedProp>();
  for (const prop of props) {
    const machineName = getPropMachineName(prop.name);
    const shape = getPropShape(prop);
    if (
      machineName &&
      (!published || published.get(machineName)?.shape === shape)
    ) {
      saved.set(machineName, { id: prop.id, shape });
    }
  }
  published?.forEach(({ shape }, machineName) => {
    const savedProp = previous.get(machineName);
    if (
      !saved.has(machineName) &&
      savedProp?.shape === shape &&
      !props.some((prop) => prop.id === savedProp.id)
    ) {
      saved.set(machineName, savedProp);
    }
  });
  return saved;
};

export const RETIRED_PROP_NAME_MESSAGE =
  'A removed prop used this name. Use another name.';

/**
 * Checks a prop name against the published component.
 *
 * The server rejects a published prop whose shape changes, because the pages
 * that use the component store values of that shape. It also rejects a prop
 * with the name of a removed prop, because published pages still have its
 * values.
 *
 * @param retiredNames
 *   The names of the props that the published component removed.
 *
 * @returns An error message, or undefined when the prop is valid.
 */
export const getPublishedPropNameError = (
  prop: CodeComponentProp,
  published: ReadonlyMap<string, PublishedProp> | undefined,
  retiredNames: readonly string[] = [],
): string | undefined => {
  const machineName = getPropMachineName(prop.name);
  if (retiredNames.includes(machineName)) {
    return RETIRED_PROP_NAME_MESSAGE;
  }
  const publishedProp = published?.get(machineName);
  if (!publishedProp || publishedProp.shape === getPropShape(prop)) {
    return undefined;
  }
  const typeName = derivedPropTypes.find(
    (type) => type.type === publishedProp.derivedType,
  )?.displayName;
  return typeName && publishedProp.derivedType !== prop.derivedType
    ? `This name was published as ${typeName}. Use another name.`
    : 'This name was published with other settings. Use another name.';
};

/**
 * Deserializes props for the code editor's props UI.
 *
 * A prop keeps the ID of the prop with the same machine name in `saved`, or
 * else in `current`, so React keys and the saved prop IDs stay stable when the
 * props are loaded again, such as after an undo. A saved prop that was removed
 * and then restored gets its saved ID back, so its name and type stay locked.
 * A prop whose shape is not the saved one does not, so it is never locked.
 */
export const deserializeNoCodeProps = (
  definition: Pick<NoCodeComponentDefinition, 'props' | 'required'>,
  current: CodeComponentProp[] = [],
  saved: ReadonlyMap<string, SavedProp> = new Map(),
): { props: CodeComponentProp[]; required: string[] } => {
  const currentIds = new Map(
    current
      .filter((prop) => prop.name)
      .map((prop) => [getPropMachineName(prop.name), prop.id]),
  );
  const props = deserializeProps(definition.props).map((prop) => {
    const machineName = getPropMachineName(prop.name);
    const savedProp = saved.get(machineName);
    const currentId = currentIds.get(machineName);
    const id =
      savedProp?.shape === getPropShape(prop)
        ? savedProp.id
        : currentId !== savedProp?.id
          ? currentId
          : undefined;
    return id ? { ...prop, id } : prop;
  });
  return { props, required: deserializeRequired(props, definition.required) };
};

/**
 * The machine name of each named prop, or slot, keyed by its ID.
 */
export const getPropMachineNames = (
  props: Array<{ id: string; name: string }>,
): Map<string, string> =>
  new Map(
    props
      .map((prop): [string, string] => [prop.id, getPropMachineName(prop.name)])
      .filter(([, machineName]) => machineName),
  );

/**
 * Compares the props by ID to find the props that were renamed or removed.
 *
 * A prop whose name is cleared keeps its earlier machine name until it gets a
 * new name, so the inputs linked to it follow the new name. A prop whose shape
 * changed, such as its type or options, counts as removed, because the inputs
 * linked to it no longer fit it.
 *
 * @param previous
 *   The machine name of each prop before the change, keyed by prop ID.
 * @param props
 *   The props after the change.
 * @param previousProps
 *   The serialized props before the change, keyed by machine name, to find the
 *   props whose shape changed.
 *
 * @returns The new machine names of renamed props, keyed by their old machine
 *   names, the machine names of removed props, and the machine name of each
 *   prop after the change, keyed by prop ID.
 */
export const getPropNameChanges = (
  previous: ReadonlyMap<string, string>,
  props: CodeComponentProp[],
  previousProps: Record<string, CodeComponentPropSerialized> = {},
): {
  renamed: Record<string, string>;
  removed: string[];
  names: Map<string, string>;
} => {
  const names = getPropMachineNames(props);
  const ids = new Set(props.map((prop) => prop.id));
  previous.forEach((machineName, id) => {
    if (ids.has(id) && !names.has(id)) {
      names.set(id, machineName);
    }
  });
  const propsByName = new Map(
    props.map((prop) => [names.get(prop.id), prop] as const),
  );
  const isReshaped = (machineName: string, prop: CodeComponentProp) =>
    Object.hasOwn(previousProps, machineName) &&
    getSerializedPropShape(previousProps[machineName]) !== getPropShape(prop);
  const renamed: Record<string, string> = {};
  const removed: string[] = [];
  previous.forEach((machineName, id) => {
    // A machine name that a prop still has keeps its links, if they fit.
    const sameNameProp = propsByName.get(machineName);
    if (sameNameProp) {
      if (isReshaped(machineName, sameNameProp)) {
        removed.push(machineName);
      }
      return;
    }
    const nextName = names.get(id);
    const prop = props.find((item) => item.id === id);
    if (nextName && prop && !isReshaped(machineName, prop)) {
      renamed[machineName] = nextName;
    } else {
      removed.push(machineName);
    }
  });
  return { renamed, removed, names };
};

/**
 * The props, or slots, to save while some of them have an error.
 *
 * A prop with an error keeps the version that was last saved, or is left out
 * if it was never saved, so that the other props are still saved. A prop that
 * takes the name such a prop keeps is held back too.
 *
 * @param props
 *   The props in the props UI, or the slots in the slots UI.
 * @param invalidIds
 *   The IDs of the props that have an error.
 * @param saved
 *   The props as they were last saved, keyed by ID.
 * @param keep
 *   What a held back prop saves, from its saved and its edited version.
 *   Defaults to the saved version.
 *
 * @returns The props to save, and the IDs of the props that are held back.
 */
export const getSavableProps = <T extends { id: string; name: string }>(
  props: T[],
  invalidIds: ReadonlySet<string>,
  saved: ReadonlyMap<string, T>,
  keep: (saved: T, edited: T) => T = (savedProp) => savedProp,
): { props: T[]; heldBackIds: Set<string> } => {
  const heldBackIds = new Set(invalidIds);
  let savable: T[];
  let clashing: T[];
  do {
    savable = props.flatMap((prop) => {
      if (!heldBackIds.has(prop.id)) {
        return [prop];
      }
      const savedProp = saved.get(prop.id);
      return savedProp ? [keep(savedProp, prop)] : [];
    });
    const keptNames = new Set(
      savable
        .filter((prop) => heldBackIds.has(prop.id))
        .map((prop) => getPropMachineName(prop.name)),
    );
    clashing = savable.filter(
      (prop) =>
        !heldBackIds.has(prop.id) &&
        keptNames.has(getPropMachineName(prop.name)),
    );
    clashing.forEach((prop) => heldBackIds.add(prop.id));
  } while (clashing.length);
  return { props: savable, heldBackIds };
};

/**
 * Keeps a slot's name while it has an error, but saves its other changes, so
 * the slot in the tree that it uses is always saved.
 *
 * @see getSavableProps()
 */
export const keepSavedSlotName = (
  saved: CodeComponentSlot,
  edited: CodeComponentSlot,
): CodeComponentSlot => ({ ...edited, name: saved.name });

/**
 * Keeps the edits that are not saved when the props, or slots, are loaded
 * again, such as after an undo, so they are not lost: those held back by an
 * error, and props that were never saved, such as a new prop without a name.
 *
 * @param loaded
 *   The props loaded again. A prop keeps its ID when it is loaded again.
 * @param edited
 *   The props in the props UI.
 * @param heldBackIds
 *   The IDs of the props that are held back.
 * @param saved
 *   The props as they were last saved, keyed by ID.
 * @param merge
 *   Merges a held back prop into its loaded version. Defaults to the edited
 *   version.
 *
 * @returns The loaded props, with the held back props that are still loaded
 *   in their edited version, and the props that were never saved at the end.
 */
export const keepHeldBackProps = <T extends { id: string }>(
  loaded: T[],
  edited: T[],
  heldBackIds: ReadonlySet<string>,
  saved: ReadonlyMap<string, T>,
  merge: (loaded: T, edited: T) => T = (_, editedProp) => editedProp,
): T[] => {
  const heldBack = new Map(
    edited
      .filter((prop) => heldBackIds.has(prop.id))
      .map((prop): [string, T] => [prop.id, prop]),
  );
  return [
    ...loaded.map((prop) => {
      const editedProp = heldBack.get(prop.id);
      return editedProp ? merge(prop, editedProp) : prop;
    }),
    ...edited.filter((prop) => !saved.has(prop.id)),
  ];
};

/**
 * Makes an input's value the example of the prop it is linked to.
 *
 * Pages that already use the component show the example of a prop that is new
 * to them, so linking an input to a prop that is not published yet keeps the
 * input's value on those pages. An example that the author entered stays: only
 * an empty example or the default example of the prop's type is replaced.
 *
 * @param props
 *   The props of the component, keyed by machine name.
 * @param propName
 *   The machine name of the prop the input is linked to.
 * @param value
 *   The input's value.
 * @param published
 *   The published props.
 *
 * @returns The props with the new example, or undefined when it stays.
 */
export const getLinkedInputExampleProps = (
  props: Record<string, CodeComponentPropSerialized>,
  propName: string,
  value: unknown,
  published: ReadonlyMap<string, PublishedProp>,
): Record<string, CodeComponentPropSerialized> | undefined => {
  const serialized = props[propName];
  // Only a single value of a scalar type is a valid example as it is. An
  // image, for example, resolves to a URL that is not a valid example URL.
  if (
    !serialized ||
    published.has(propName) ||
    serialized.type === 'array' ||
    (typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean') ||
    value === ''
  ) {
    return undefined;
  }
  const [prop] = deserializeProps({ [propName]: serialized });
  const typeDefault =
    prop.derivedType === 'boolean'
      ? false
      : (DEFAULT_EXAMPLES[prop.format ?? ''] ??
        DEFAULT_EXAMPLES[prop.derivedType ?? '']);
  if (prop.example !== '' && prop.example !== typeDefault) {
    return undefined;
  }
  return { ...props, [propName]: { ...serialized, examples: [value] } };
};

/**
 * A prop that the server defined for an input, so the input can be linked to
 * a new prop.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getNewPropForInput()
 */
export interface NewPropFromInput {
  prop: CodeComponentPropSerialized;
  required: boolean;
}

/**
 * Adds a prop made from an input to the component's props.
 *
 * The prop goes through the props UI's serializers, so it is stored like a
 * prop added there. It is named after the input's label, with a number when
 * the name is taken, and the input's value becomes its example.
 *
 * @param definition
 *   The component's props and slots.
 * @param newProp
 *   The prop the server defined for the input.
 * @param value
 *   The input's value.
 * @param retiredNames
 *   The names of the props that the published component removed.
 *
 * @returns The props and required props with the new prop, and its machine
 *   name, or undefined when the props UI cannot edit such a prop.
 */
export const addPropFromInput = (
  definition: Pick<NoCodeComponentDefinition, 'props' | 'required' | 'slots'>,
  newProp: NewPropFromInput,
  value: unknown,
  retiredNames: readonly string[] = [],
):
  | (Pick<NoCodeComponentDefinition, 'props' | 'required'> & { name: string })
  | undefined => {
  const isAvailable = (machineName: string) =>
    !!machineName &&
    !getMachineNameError(machineName, machineName) &&
    !(machineName in definition.props) &&
    !(machineName in definition.slots) &&
    !retiredNames.includes(machineName);
  const label = newProp.prop.title?.trim() ?? '';
  const base = /^[a-zA-Z]/.test(getPropMachineName(label)) ? label : 'Prop';
  const title = numberLabel(base, (label) =>
    isAvailable(getPropMachineName(label)),
  );
  const name = getPropMachineName(title);
  // Only a single value of a scalar type is a valid example as it is.
  // @see getLinkedInputExampleProps()
  const hasScalarValue =
    newProp.prop.type !== 'array' &&
    ['string', 'number', 'boolean'].includes(typeof value) &&
    value !== '';
  const { props, required } = deserializeNoCodeProps({
    props: {
      [name]: {
        ...newProp.prop,
        title,
        ...(hasScalarValue && { examples: [value as string] }),
      },
    },
    required: newProp.required ? [name] : [],
  });
  const derivedType = props[0]?.derivedType;
  if (!derivedType || NO_CODE_EXCLUDED_PROP_TYPES.includes(derivedType)) {
    return undefined;
  }
  const serialized = serializeNoCodeProps(props, required);
  // A prop that the props UI would store with another shape could not be
  // linked to the input.
  if (
    getSerializedPropShape(serialized.props[name]) !==
    getSerializedPropShape(newProp.prop)
  ) {
    return undefined;
  }
  return {
    props: { ...definition.props, ...serialized.props },
    required: [...definition.required, ...serialized.required],
    name,
  };
};

/**
 * Lists the props that no input in the component's tree is linked to.
 *
 * Such a prop shows up in the form of every instance but changes nothing.
 *
 * @param props
 *   The props in the props UI.
 * @param linkedProps
 *   The machine names of the props that inputs are linked to.
 *
 * @returns The IDs of the props that are not linked.
 *
 * @see getLinkedComponentProps()
 */
export const getUnlinkedPropIds = (
  props: CodeComponentProp[],
  linkedProps: readonly string[],
): Set<string> =>
  new Set(
    props
      .filter(
        (prop) =>
          prop.name && !linkedProps.includes(getPropMachineName(prop.name)),
      )
      .map((prop) => prop.id),
  );

/**
 * Whether two component definitions are the same.
 *
 * The order of the props and the slots counts, because instances show them in
 * it. The order of the keys within a prop or a slot does not.
 */
export const isSameNoCodeComponent = (
  a: Partial<NoCodeComponentDefinition> | undefined,
  b: Partial<NoCodeComponentDefinition> | undefined,
): boolean =>
  isEqual(a && { required: a.required }, b && { required: b.required }) &&
  isEqual(Object.entries(a?.props ?? {}), Object.entries(b?.props ?? {})) &&
  isEqual(Object.entries(a?.slots ?? {}), Object.entries(b?.slots ?? {}));

export const RETIRED_SLOT_NAME_MESSAGE =
  'A removed slot used this name. Use another name.';

export const SLOT_NAME_LENGTH_MESSAGE = 'Use at least 3 letters or numbers.';

/**
 * Checks a slot name beyond the rules that prop names follow too.
 *
 * Slot names need at least 3 characters. A slot cannot take the name of a slot
 * that the published component removed, because published pages still have
 * content for that slot.
 *
 * @param retiredNames
 *   The names of the slots that the published component removed.
 *
 * @returns An error message, or undefined when the slot name is valid.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidSlotNameConstraint::VALID_NAME
 */
export const getComponentSlotNameError = (
  slot: CodeComponentSlot,
  retiredNames: readonly string[] = [],
): string | undefined => {
  const name = getPropMachineName(slot.name);
  if (name.length < 3) {
    return SLOT_NAME_LENGTH_MESSAGE;
  }
  return retiredNames.includes(name) ? RETIRED_SLOT_NAME_MESSAGE : undefined;
};

/**
 * Adds " 2", " 3", and so on to a label until it is free.
 */
const numberLabel = (
  label: string,
  isFree: (label: string) => boolean,
): string => {
  let numbered = label;
  for (let number = 2; !isFree(numbered); number++) {
    numbered = `${label} ${number}`;
  }
  return numbered;
};

/**
 * Suggests a label for a new slot of the component: the title of the slot it
 * uses, numbered when its name is taken.
 *
 * @param takenNames
 *   The machine names that the slot cannot use: those of the component's props
 *   and slots, and those of the slots that the published component removed.
 */
export const getNewComponentSlotLabel = (
  slotTitle: string,
  takenNames: readonly string[],
): string => {
  const machineName = getPropMachineName(slotTitle);
  const base =
    machineName && !getMachineNameError(slotTitle, machineName)
      ? slotTitle
      : 'Slot';
  return numberLabel(base, (label) => {
    const name = getPropMachineName(label);
    return name.length >= 3 && !takenNames.includes(name);
  });
};

/**
 * Why a slot in the pattern's tree cannot become a slot of the component.
 *
 * @returns The reason, or null when it can.
 */
export const getComponentSlotBlocker = (
  slot: SlotNode,
  parentComponent: ComponentNode,
): 'notEmpty' | 'grid' | null => {
  // The outlet holds the instance's children as one value, so they cannot
  // carry a placement inside a grid.
  if (isGridType(parentComponent.type)) {
    return 'grid';
  }
  if (filterNonMarkerComponents(slot.components).length > 0) {
    return 'notEmpty';
  }
  return null;
};

/**
 * Whether a slot in the pattern's tree holds content, which publishing rejects
 * for a slot that a component slot uses.
 *
 * @param slotId
 *   The slot ID: `componentUuid/slotName`.
 */
export const isComponentSlotFilled = (
  layout: RegionNode[],
  slotId: string,
): boolean => {
  const slot = findSlotById(layout, slotId);
  const parentComponent = findComponentByUuid(layout, slotId.split('/')[0]);
  return (
    !!slot &&
    !!parentComponent &&
    getComponentSlotBlocker(slot, parentComponent) === 'notEmpty'
  );
};

/**
 * Finds what to select for a slot of the component: its first content, which
 * publishing rejects, or else the component it is a slot of.
 *
 * @returns The UUID, or undefined when the slot is unknown.
 */
export const findComponentSlotSelection = (
  layout: RegionNode[],
  slots: Record<string, ExposedSlotDefinition> | undefined,
  name: string,
): string | undefined => {
  const definition = slots?.[name];
  if (!definition) {
    return undefined;
  }
  const slot = findSlotById(
    layout,
    `${definition.componentUuid}/${definition.slotName}`,
  );
  return (
    filterNonMarkerComponents(slot?.components ?? [])[0]?.uuid ??
    definition.componentUuid
  );
};

/**
 * Where a slot in the pattern's tree is: its title and its component's name.
 */
export type SlotLocation = { slotTitle: string; componentName: string };

/**
 * Formats a slot location as "Slot (Component)".
 */
export const formatSlotLocation = ({
  slotTitle,
  componentName,
}: SlotLocation): string => `${slotTitle} (${componentName})`;

/**
 * Where each slot in the pattern's tree is.
 *
 * When two slots would read the same, as in two Sections, each component of
 * that type is numbered in tree order, whether or not its slots are listed:
 * "Content (Section 2)".
 *
 * @returns The locations, keyed by slot ID.
 */
export const getSlotLocations = (
  layout: RegionNode[],
  components: ComponentsList | undefined,
): Map<string, SlotLocation> => {
  const entries: Array<SlotLocation & { id: string; position: number }> = [];
  const positions = new Map<string, number>();
  const componentPositions = new Map<string, number>();
  for (const region of layout) {
    walkNodesInOrder(region, (node, parent) => {
      if (node.nodeType === NodeType.Component) {
        if (node.slots.length) {
          const componentName = getDisplayNameForNode(node, null, components);
          const position = (positions.get(componentName) ?? 0) + 1;
          positions.set(componentName, position);
          componentPositions.set(node.uuid, position);
        }
        return;
      }
      const parentComponent = parent as ComponentNode;
      entries.push({
        id: node.id,
        slotTitle: getDisplayNameForNode(node, parentComponent, components),
        componentName: getDisplayNameForNode(parentComponent, null, components),
        position: componentPositions.get(parentComponent.uuid) ?? 1,
      });
    });
  }

  const counts = new Map<string, number>();
  entries.forEach((entry) => {
    const location = formatSlotLocation(entry);
    counts.set(location, (counts.get(location) ?? 0) + 1);
  });
  return new Map(
    entries.map(({ id, slotTitle, componentName, position }) => [
      id,
      {
        slotTitle,
        componentName:
          (counts.get(formatSlotLocation({ slotTitle, componentName })) ?? 0) >
          1
            ? `${componentName} ${position}`
            : componentName,
      },
    ]),
  );
};

/**
 * Lists the slots in the pattern's tree that a slot of the component can use:
 * its own, and the empty slots that are not grid slots and that no other slot
 * of the component uses, in tree order.
 *
 * @param layout
 *   The pattern's tree.
 * @param slots
 *   The slots of the component in the slots UI.
 * @param slotId
 *   The ID of the slot of the component, or undefined for a new slot.
 *
 * @returns The IDs of the slots in the tree.
 */
export const getComponentSlotTargets = (
  layout: RegionNode[],
  slots: CodeComponentSlot[],
  slotId?: string,
): string[] => {
  const own = slots.find((slot) => slot.id === slotId)?.target;
  const taken = new Set(
    slots.filter((slot) => slot.id !== slotId).map((slot) => slot.target),
  );
  const targets: string[] = [];
  for (const region of layout) {
    walkNodesInOrder(region, (node, parent) => {
      if (
        node.nodeType === NodeType.Slot &&
        !taken.has(node.id) &&
        !getComponentSlotBlocker(node, parent as ComponentNode)
      ) {
        targets.push(node.id);
      }
    });
  }
  // A slot that holds content is not available, but it stays selected, unless
  // it is no longer in the tree.
  return own && !targets.includes(own) && findSlotById(layout, own)
    ? [own, ...targets]
    : targets;
};
