import { describe, expect, it } from 'vitest';
import {
  buildMappingStep,
  integerMappingSuggestion,
  linkSchema,
  linkStatic,
  makeMappingSlots,
  makeSlot,
  mappingSuggestion,
  titleCandidate,
} from '@tests/vitest/fixtures/adapterSuggestions';
import { stringStatic } from '@tests/vitest/fixtures/propSources';

import {
  createStep,
  isStepComplete,
  mappingDuplicateRowSlots,
  mappingMaxRows,
  mappingRowSlotsWithoutCase,
  mappingSourceToRows,
  nextMappingRowSlot,
  serializeMappingRowOutput,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  MappingRow,
} from '@/components/form/components/drupal/adapterSource';

describe('mapping rows helpers', () => {
  const textOutput = makeSlot('output_1', false, {
    mirrorsOutput: true,
    schema: { type: 'string' },
    candidates: [],
  });
  const typedOutput = (type: string, extra: Record<string, unknown> = {}) =>
    makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: { type, ...extra },
      candidates: [],
    });
  const output = (
    row: Partial<MappingRow>,
    slot: AdapterInputSlot = textOutput,
  ) =>
    serializeMappingRowOutput({ slot: 1, key: 'a', value: '', ...row }, slot);

  it('types an edited or new output by the output slot', () => {
    expect(output({ value: '2' }, typedOutput('integer'))?.value).toBe(2);
    // Values the type cannot represent stay strings: the preview rejects
    // them.
    expect(output({ value: 'x' }, typedOutput('integer'))?.value).toBe('x');
    expect(output({ value: 'true' }, typedOutput('boolean'))?.value).toBe(true);
    expect(output({ value: '2.5' }, typedOutput('number'))?.value).toBe(2.5);
    expect(output({ value: '2' })).toEqual({ ...stringStatic, value: '2' });
    // A slot that accepts any value takes text.
    expect(
      output({ value: '2' }, makeSlot('output_1', false, { candidates: [] })),
    ).toEqual({ ...stringStatic, value: '2' });
  });

  it('keeps the original typed value for unedited rows only', () => {
    expect(output({ value: '1', originalValue: 1 })?.value).toBe(1);
    // An edited row no longer matches its original value and is typed again.
    expect(
      output({ value: '2', originalValue: 1 }, typedOutput('integer'))?.value,
    ).toBe(2);
  });

  it('writes an edited output into the form it was stored in', () => {
    const linkOutput = makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: linkSchema,
      candidates: [],
      static: linkStatic,
      staticTextProperty: 'uri',
    });
    const stored = {
      uri: 'https://example.com/pre-order',
      title: 'Pre-order',
      options: { attributes: { rel: 'nofollow' } },
    };
    // Unedited: the stored value itself.
    expect(
      output({ value: stored.uri, originalValue: stored }, linkOutput)?.value,
    ).toBe(stored);
    // Edited: only the URL is replaced. The text of the stored value is never
    // written as the URL.
    expect(
      output(
        { value: 'https://example.com/preorder', originalValue: stored },
        linkOutput,
      ),
    ).toEqual({
      ...linkStatic,
      value: { ...stored, uri: 'https://example.com/preorder' },
    });
    expect(output({ value: '', originalValue: stored }, linkOutput)).toEqual({
      ...linkStatic,
      value: { ...stored, uri: '' },
    });

    // The file of an image URL prop: its ID is a number in the stored value
    // and text in the row.
    const imageStatic = {
      sourceType: 'static:field_item:image',
      expression: 'ℹ︎image␟src_with_alternate_widths',
      value: null,
    };
    const imageOutput = makeSlot('output_1', false, {
      mirrorsOutput: true,
      schema: linkSchema,
      candidates: [],
      static: imageStatic,
      staticTextProperty: 'target_id',
    });
    const [row] = mappingSourceToRows(
      {
        sourceType: 'adapter:mapping',
        adapterInputs: {
          case_1: { ...stringStatic, value: 'a' },
          output_1: { ...imageStatic, value: { target_id: 6 } },
        },
      },
      { id: 'mapping', inputs: [imageOutput] },
    );
    expect(row).toEqual({
      slot: 1,
      key: 'a',
      value: '6',
      originalValue: { target_id: 6 },
    });
    expect(serializeMappingRowOutput(row, imageOutput)?.value).toBe(
      row.originalValue,
    );
    expect(
      serializeMappingRowOutput({ ...row, value: '7' }, imageOutput)?.value,
    ).toEqual({ target_id: '7' });
  });

  it('accepts an empty output for a text prop only', () => {
    // The case maps to an empty text.
    expect(output({ value: '' })).toEqual({ ...stringStatic, value: '' });
    // Any other prop has no empty value: the row has no output yet.
    expect(output({ value: '' }, typedOutput('integer'))).toBeNull();
    expect(output({ value: '' }, typedOutput('boolean'))).toBeNull();
    expect(
      output({ value: '' }, typedOutput('string', { enum: ['a', 'b'] })),
    ).toBeNull();
  });

  it('has no output when the output slot takes no literal', () => {
    expect(
      output({ value: 'x' }, makeSlot('output_1', false, { static: null })),
    ).toBeNull();
    expect(output({ value: 'x' }, typedOutput('object'))).toBeNull();
    expect(
      serializeMappingRowOutput({ slot: 1, key: 'a', value: 'x' }, undefined),
    ).toBeNull();
  });

  it('numbers a new row after the highest number in use', () => {
    const rows = (...slots: number[]): MappingRow[] =>
      slots.map((slot) => ({ slot, key: `case ${slot}`, value: '' }));
    expect(nextMappingRowSlot([], 20)).toBe(1);
    expect(nextMappingRowSlot(rows(1, 2, 3), 20)).toBe(4);
    // A removed row leaves a gap: the rows after it are not renumbered, and
    // the gap is not filled while a higher number is free.
    expect(nextMappingRowSlot(rows(1, 3), 20)).toBe(4);
    // The number of a removed last row is free again.
    expect(nextMappingRowSlot(rows(1, 2), 20)).toBe(3);
    // Past the last pair, the lowest free number is used.
    expect(nextMappingRowSlot(rows(1, 2, 4, 20), 20)).toBe(3);
    // No number is free when every pair is in use.
    const all = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(nextMappingRowSlot(rows(...all), 20)).toBeNull();
    // An adapter that declares five pairs holds five rows.
    expect(nextMappingRowSlot(rows(1, 2, 3, 4), 5)).toBe(5);
    expect(nextMappingRowSlot(rows(1, 2, 3, 4, 5), 5)).toBeNull();
    expect(nextMappingRowSlot(rows(2, 5), 5)).toBe(1);
  });

  it('holds as many rows as its adapter declares pairs', () => {
    expect(mappingMaxRows(mappingSuggestion.adapter)).toBe(4);
    expect(
      mappingMaxRows({ id: 'pairs', inputs: makeMappingSlots({}, 5) }),
    ).toBe(5);
    // A pair counts when both of its inputs are declared, up to the first
    // number that is missing.
    expect(
      mappingMaxRows({
        id: 'pairs',
        inputs: makeMappingSlots({}, 5).filter(
          (slot) => slot.name !== 'output_3',
        ),
      }),
    ).toBe(2);
  });

  it('finds the rows that repeat an earlier case', () => {
    expect(
      mappingDuplicateRowSlots([
        { slot: 1, key: 'a', value: '' },
        { slot: 2, key: 'b', value: '' },
        { slot: 4, key: 'a', value: '' },
        // Rows without a case are not written, so they repeat nothing.
        { slot: 5, key: '', value: '' },
        { slot: 6, key: '', value: '' },
      ]),
    ).toEqual(new Set([4]));
  });

  it('reads the pairs in the order of their numbers', () => {
    const rows = mappingSourceToRows(
      {
        sourceType: 'adapter:mapping',
        adapterInputs: {
          value: titleCandidate.source,
          // Stored out of order: the server tests `case_2` before `case_3`.
          case_3: { ...stringStatic, value: 'red' },
          output_3: { ...stringStatic, value: 'danger' },
          case_2: { ...stringStatic, value: 'blue' },
          output_2: { ...stringStatic, value: '' },
        },
      },
      mappingSuggestion.adapter,
    );
    expect(rows).toEqual([
      { slot: 2, key: 'blue', value: '', originalValue: '' },
      { slot: 3, key: 'red', value: 'danger', originalValue: 'danger' },
    ]);
  });

  it('keeps a stored pair above the pairs of its adapter', () => {
    const rows = mappingSourceToRows(
      {
        sourceType: 'adapter:mapping',
        adapterInputs: {
          value: titleCandidate.source,
          case_25: { ...stringStatic, value: 'late' },
          output_25: { ...stringStatic, value: 'Late' },
          case_1: { ...stringStatic, value: 'early' },
          output_1: { ...stringStatic, value: 'Early' },
        },
      },
      mappingSuggestion.adapter,
    );
    expect(rows.map((row) => row.slot)).toEqual([1, 25]);
  });

  it('falls back to a single empty row when no pair is stored', () => {
    expect(
      mappingSourceToRows(
        {
          sourceType: 'adapter:mapping',
          adapterInputs: { value: titleCandidate.source },
        },
        mappingSuggestion.adapter,
      ),
    ).toEqual([{ slot: 1, key: '', value: '' }]);
  });
});

describe('mapping step completeness', () => {
  it('needs at least one case', () => {
    expect(isStepComplete(createStep(mappingSuggestion), 1)).toBe(false);
    expect(isStepComplete(buildMappingStep([]), 0)).toBe(false);
    expect(
      isStepComplete(buildMappingStep([{ slot: 1, key: '', value: 'x' }]), 0),
    ).toBe(false);
    expect(
      isStepComplete(buildMappingStep([{ slot: 1, key: 'a', value: 'x' }]), 0),
    ).toBe(true);
  });

  it('still needs its value', () => {
    const step = createStep(mappingSuggestion);
    step.rows = [{ slot: 1, key: 'a', value: 'x' }];
    expect(isStepComplete(step, 0)).toBe(false);
    // A later step takes the previous step's output as its value.
    expect(isStepComplete(step, 1)).toBe(true);
  });

  it('needs an output for every case, unless the prop is text', () => {
    const rows = [
      { slot: 1, key: 'a', value: '1' },
      { slot: 2, key: 'b', value: '' },
    ];
    expect(isStepComplete(buildMappingStep(rows), 0)).toBe(true);
    expect(
      isStepComplete(buildMappingStep(rows, integerMappingSuggestion), 0),
    ).toBe(false);
  });

  it('needs a case for every output', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'a', value: 'x' },
      // A row without case and output is not written: it does not count.
      { slot: 2, key: '', value: '' },
    ]);
    expect(isStepComplete(step, 0)).toBe(true);
    // An output without a case would be lost.
    step.rows![1].value = 'y';
    expect(mappingRowSlotsWithoutCase(step.rows!)).toEqual(new Set([2]));
    expect(isStepComplete(step, 0)).toBe(false);
    step.rows![1].key = 'b';
    expect(isStepComplete(step, 0)).toBe(true);
    // So would a kept output that is not a literal.
    step.rows![1] = {
      slot: 2,
      key: '',
      value: '',
      source: titleCandidate.source,
    };
    expect(isStepComplete(step, 0)).toBe(false);
  });

  it('does not accept a case that is listed twice', () => {
    const step = buildMappingStep([
      { slot: 1, key: 'a', value: 'x' },
      { slot: 2, key: 'a', value: 'y' },
    ]);
    expect(isStepComplete(step, 0)).toBe(false);
    step.rows![1].key = 'b';
    expect(isStepComplete(step, 0)).toBe(true);
  });
});
