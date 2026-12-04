/**
 * The case/output rows of a Mapping step.
 */

import {
  isPairsAdapter,
  numberedInputCount,
  storedInputNumbers,
} from './catalog';
import { literalEditorValue, literalValueToStore } from './literals';
import { supportsLiteralBinding } from './slots';

import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type {
  AdapterDefinition,
  AdapterInputSlot,
  AdapterStep,
  LiteralEditorValue,
  MappingRow,
} from './types';

// The number of rows a mapping can hold: one per pair `case_N`/`output_N`
// that its adapter declares (Mapping declares 20).
export const mappingMaxRows = (adapter: AdapterDefinition): number =>
  numberedInputCount(adapter.inputs, 'case', 'output');

const MAPPING_PAIR_SLOT_PATTERN = /^(?:case|output)_\d+$/;

// The mapping adapter's `case_N` and `output_N` slots are edited together as
// case/output rows rather than as one row per slot.
export const isMappingPairSlot = (
  adapter: AdapterDefinition,
  slotName: string,
): boolean =>
  isPairsAdapter(adapter) && MAPPING_PAIR_SLOT_PATTERN.test(slotName);

// The text form of a mapping output, used both to populate the rows editor
// and to detect whether a row has been edited.
const outputToString = (value: LiteralEditorValue | undefined): string =>
  value === null || value === undefined ? '' : String(value);

const coerceByType = (value: string, type: string): unknown => {
  switch (type) {
    case 'integer': {
      const parsed = parseInt(value, 10);
      return Number.isNaN(parsed) ? value : parsed;
    }
    case 'number': {
      const parsed = parseFloat(value);
      return Number.isNaN(parsed) ? value : parsed;
    }
    case 'boolean':
      return value === 'true' ? true : value === 'false' ? false : value;
    default:
      return value;
  }
};

// The slots that every row of a mapping is written from: all `case_N` slots
// are alike, and so are all `output_N` slots (they mirror the target prop).
export const mappingPairSlots = (
  adapter: AdapterDefinition,
): { caseSlot?: AdapterInputSlot; outputSlot?: AdapterInputSlot } => ({
  caseSlot: adapter.inputs.find((slot) => /^case_\d+$/.test(slot.name)),
  outputSlot: adapter.inputs.find((slot) => /^output_\d+$/.test(slot.name)),
});

// The number for a new mapping row: the one after the highest number in use,
// so a new row is also the last one when the rows are read back in the order
// of their numbers. Only when that is past the last pair that the adapter
// declares (see mappingMaxRows), the lowest free number. The rows that exist
// are never renumbered. `null` when every pair is in use.
export const nextMappingRowSlot = (
  rows: MappingRow[],
  maxRows: number,
): number | null => {
  const used = new Set(rows.map((row) => row.slot));
  const highest = Math.max(0, ...used);
  if (highest < maxRows) {
    return highest + 1;
  }
  for (let slot = 1; slot <= maxRows; slot++) {
    if (!used.has(slot)) {
      return slot;
    }
  }
  return null;
};

// The numbers of the rows whose case repeats the case of an earlier row. The
// server uses the first matching case, so such a row would never apply.
export const mappingDuplicateRowSlots = (rows: MappingRow[]): Set<number> => {
  const seen = new Set<string>();
  const duplicates = new Set<number>();
  rows.forEach((row) => {
    if (row.key === '') {
      return;
    }
    if (seen.has(row.key)) {
      duplicates.add(row.slot);
    }
    seen.add(row.key);
  });
  return duplicates;
};

// The prop source of one mapping row's output, or null when the row has none
// yet. An unedited row keeps its original stored value; an edited or new row
// is typed by the output slot, which mirrors the target prop, and an edited
// one is written into the form of its stored value (see
// literalValueToStore). Only a text prop without a list of allowed values
// accepts an empty output: the case then maps to an empty text.
export const serializeMappingRowOutput = (
  row: MappingRow,
  outputSlot: AdapterInputSlot | undefined,
): PropSource | null => {
  if (row.source !== undefined) {
    return row.source;
  }
  if (
    !outputSlot ||
    outputSlot.static === null ||
    !supportsLiteralBinding(outputSlot)
  ) {
    return null;
  }
  const textProperty = outputSlot.staticTextProperty;
  if (
    row.originalValue !== undefined &&
    outputToString(literalEditorValue(textProperty, row.originalValue)) ===
      row.value
  ) {
    return { ...outputSlot.static, value: row.originalValue };
  }
  const type = outputSlot.schema?.type ?? 'string';
  if (row.value === '' && (type !== 'string' || outputSlot.schema?.enum)) {
    return null;
  }
  return {
    ...outputSlot.static,
    value: literalValueToStore(
      textProperty,
      coerceByType(row.value, type),
      row.originalValue,
    ),
  };
};

// The rows that are written: a row without a case text is not.
const populatedMappingRows = (rows: MappingRow[]): MappingRow[] =>
  rows.filter((row) => row.key !== '');

// Whether a row holds an output.
export const mappingRowHasOutput = (row: MappingRow): boolean =>
  row.value !== '' || row.source !== undefined;

// The numbers of the rows that hold an output without a case. Such a row is
// not written, so its output would be lost without a word. A row loses its
// case when another field is picked to compare, and the case is none of the
// values of that field (see bindSlotToCandidate).
export const mappingRowSlotsWithoutCase = (rows: MappingRow[]): Set<number> =>
  new Set(
    rows
      .filter((row) => row.key === '' && mappingRowHasOutput(row))
      .map((row) => row.slot),
  );

// Whether the rows of a mapping step can be written: at least one case, an
// output for every case, a case for every output, and no case listed twice.
export const mappingRowsComplete = (step: AdapterStep): boolean => {
  const rows = populatedMappingRows(step.rows ?? []);
  const { caseSlot, outputSlot } = mappingPairSlots(step.adapter);
  return (
    rows.length > 0 &&
    !!caseSlot?.static &&
    mappingRowSlotsWithoutCase(step.rows ?? []).size === 0 &&
    mappingDuplicateRowSlots(rows).size === 0 &&
    rows.every((row) => serializeMappingRowOutput(row, outputSlot) !== null)
  );
};

// Reconstructs the rows of the rows editor from a stored mapping source, in
// the order of the pair numbers: the order in which the server tests the
// cases. A row keeps the number of its pair, also one above the pairs that
// the adapter declares: it is not dropped. An output is editable when it is
// a literal of the output slot whose value the editor has a text for (see
// literalEditorValue); any other output is kept as it is.
export const mappingSourceToRows = (
  source: AdaptedPropSource,
  adapter: AdapterDefinition,
): MappingRow[] => {
  const { caseSlot, outputSlot } = mappingPairSlots(adapter);
  const rows: MappingRow[] = [];
  for (const slot of storedInputNumbers(source.adapterInputs, 'case')) {
    const caseInput = source.adapterInputs?.[`case_${slot}`];
    const outputInput = source.adapterInputs?.[`output_${slot}`];
    if (caseInput === undefined) {
      continue;
    }
    const row: MappingRow = {
      slot,
      key: outputToString(
        literalEditorValue(caseSlot?.staticTextProperty, caseInput.value),
      ),
      value: '',
    };
    const expression =
      outputInput && 'expression' in outputInput
        ? outputInput.expression
        : undefined;
    const text =
      outputInput !== undefined &&
      outputSlot?.static &&
      supportsLiteralBinding(outputSlot) &&
      outputInput.sourceType === outputSlot.static.sourceType &&
      expression === outputSlot.static.expression
        ? literalEditorValue(outputSlot.staticTextProperty, outputInput.value)
        : undefined;
    if (outputInput !== undefined && text !== undefined) {
      // A literal written from the output slot's own static template.
      row.value = outputToString(text);
      row.originalValue = outputInput.value ?? null;
    } else if (outputInput !== undefined) {
      row.source = outputInput;
    }
    rows.push(row);
  }
  return rows.length > 0 ? rows : [{ slot: 1, key: '', value: '' }];
};
