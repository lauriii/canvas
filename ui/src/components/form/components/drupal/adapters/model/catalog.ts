/**
 * The catalog of the adapters: what the server declares about each adapter
 * besides the fields that its inputs offer for a prop, and how the editor
 * reads it.
 *
 * Every rule of the editor that is about one adapter reads it here: the
 * labels of the inputs and of their values, their defaults, the operators of
 * a condition, the conversions of the field menu, the editor of numbered
 * inputs. An adapter of another module gets them by declaring them. The
 * editor knows no adapter ID.
 */

import type {
  AdapterCatalogEntry,
  AdapterDefinition,
  AdapterInputSlot,
  LiteralEditorValue,
} from './types';

// Adds what the catalog declares about an adapter to its definition and its
// slots. An adapter that the catalog does not describe keeps the definition
// as it is: it is shown with its inputs, labeled by their names.
export const withAdapterCatalog = (
  adapter: AdapterDefinition,
  entry: AdapterCatalogEntry | undefined,
): AdapterDefinition => {
  if (!entry) {
    return adapter;
  }
  const { editor, condition, fieldConversion, choiceOf } = entry;
  return {
    ...adapter,
    ...(editor && { editor }),
    ...(condition && { condition }),
    ...(fieldConversion && { fieldConversion }),
    ...(choiceOf && { choiceOf }),
    inputs: adapter.inputs.map((slot) => ({
      ...slot,
      ...entry.inputs[slot.name],
    })),
  };
};

// Turns an enum value into a display label, e.g. "starts_with" → "Starts
// with". Capitals are kept as they are: a value can be a name ("YouTube").
// For what has no label of its own: an allowed value of a prop, and a value
// of an input whose adapter the catalog does not describe (see
// enumValueLabel). The server writes the values of adapter inputs the same
// way.
// @see \Drupal\canvas\Plugin\Adapter\AdapterInput::inWords()
export const humanizeEnumValue = (value: string): string => {
  const spaced = value.replace(/_+/g, ' ').trim();
  if (spaced === '') {
    return value;
  }
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// Turns an input machine name into a display label, e.g. "text_1" → "Text 1"
// and "imageStyle" → "Image style". Only a capital that starts a lowercase
// word is split off, so acronyms stay intact. For a prop name, and an input
// that the catalog does not describe (see inputLabel).
export const humanizeInputName = (name: string): string =>
  humanizeEnumValue(
    name.replace(
      /([a-z])([A-Z])(?=[a-z])/g,
      (_, a, b) => `${a} ${b.toLowerCase()}`,
    ),
  );

// Whether the panel shows an adapter as a text with placeholders, whose
// inputs `text_1` … are pills (Compose text).
export const isPatternAdapter = (adapter: AdapterDefinition): boolean =>
  adapter.editor === 'pattern';

// Whether the panel shows an adapter as rows of a case and an output, its
// inputs `case_1`, `output_1` … (Mapping).
export const isPairsAdapter = (adapter: AdapterDefinition): boolean =>
  adapter.editor === 'pairs';

// How many numbered inputs of the given kinds an adapter declares: N when
// it declares `<prefix>_1` … `<prefix>_N` for every prefix, counted up to
// the first number one of them lacks. Compose text declares `text_1` …
// `text_10`: 10. Mapping declares `case_1`/`output_1` … `case_20`/
// `output_20`: 20. The pattern and pairs editors write no more than that.
export const numberedInputCount = (
  slots: Pick<AdapterInputSlot, 'name'>[],
  ...prefixes: string[]
): number => {
  const names = new Set(slots.map((slot) => slot.name));
  let count = 0;
  while (prefixes.every((prefix) => names.has(`${prefix}_${count + 1}`))) {
    count++;
  }
  return count;
};

// The numbers N of the inputs `<prefix>_N` that a stored source holds, in
// ascending order.
export const storedInputNumbers = (
  inputs: Record<string, unknown> | undefined,
  prefix: string,
): number[] => {
  const pattern = new RegExp(`^${prefix}_([1-9]\\d*)$`);
  return Object.keys(inputs ?? {})
    .map((name) => pattern.exec(name)?.[1])
    .filter((number): number is string => number !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
};

// The label of an input: the one the catalog declares, else its name in
// words.
export const inputLabel = (
  slot: Pick<AdapterInputSlot, 'name' | 'label'>,
): string => slot.label ?? humanizeInputName(slot.name);

// The label of a value that the schema of an input allows: the one the
// catalog declares, the one of the prop for an input that mirrors it (its
// `meta:enum`), else the value in words.
export const enumValueLabel = (
  slot: Pick<AdapterInputSlot, 'enumLabels'> & {
    schema?: AdapterInputSlot['schema'];
  },
  value: LiteralEditorValue,
): string => {
  const propLabels = slot.schema?.['meta:enum'];
  const propLabel =
    propLabels !== null && typeof propLabels === 'object'
      ? (propLabels as Record<string, unknown>)[String(value)]
      : undefined;
  return (
    slot.enumLabels?.[String(value)] ??
    (typeof propLabel === 'string' ? propLabel : undefined) ??
    humanizeEnumValue(String(value))
  );
};
