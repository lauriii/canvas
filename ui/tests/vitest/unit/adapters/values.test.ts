import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  availabilityKeyCandidate,
  availabilityLabelCandidate,
  comparableCandidates,
  fallbackSuggestion,
  makeSlot,
  mappingSuggestion,
  promotedCandidate,
  sizeCandidate,
  titleCandidate,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  booleanStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  bindSlotToCandidate,
  candidateValueChoices,
  comparedCandidate,
  comparedValueChoices,
  createStep,
  defaultBindingForSlot,
  isChainComplete,
  isComparedValueSlot,
  isConditionOperandSlot,
  isValueAmongChoices,
  mappingRowSlotsWithoutCase,
  propValueText,
  sourceToSteps,
  stepsToSource,
} from '@/components/form/components/drupal/adapterSource';

import type { AdapterSuggestion } from '@/components/form/components/drupal/adapterSource';

describe('the values a condition compares with', () => {
  // The conditions as the server offers them for an optional text prop.
  const mirror = { mirrorsOutput: true, schema: { type: 'string' } };
  const conditionEqualsSuggestion: AdapterSuggestion = {
    id: 'suggestion-equals',
    label: 'Equals',
    adapter: catalogAdapter({
      id: 'equals',
      inputs: [
        makeSlot('value', true, { candidates: comparableCandidates }),
        makeSlot('comparison', true, { candidates: comparableCandidates }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
        makeSlot('negate', false, {
          schema: { type: 'boolean' },
          candidates: [],
          static: booleanStatic,
        }),
      ],
    }),
  };
  const compareSuggestion: AdapterSuggestion = {
    id: 'suggestion-compare',
    label: 'Compare numbers',
    adapter: catalogAdapter({
      id: 'compare',
      inputs: [
        makeSlot('value', true, { schema: { type: 'number' } }),
        makeSlot('operator', true, {
          schema: { type: 'string', enum: ['greater_than', 'less_than'] },
          candidates: [],
        }),
        makeSlot('comparison', true, { schema: { type: 'number' } }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
      ],
    }),
  };
  const containsSuggestion: AdapterSuggestion = {
    id: 'suggestion-contains',
    label: 'Contains',
    adapter: catalogAdapter({
      id: 'contains',
      inputs: [
        makeSlot('text', true, { schema: { type: 'string' } }),
        makeSlot('needle', true, { schema: { type: 'string' } }),
        makeSlot('then', true, mirror),
        makeSlot('else', false, mirror),
      ],
    }),
  };
  const conditionMappingSuggestion: AdapterSuggestion = {
    ...mappingSuggestion,
    adapter: catalogAdapter({
      id: 'mapping',
      inputs: mappingSuggestion.adapter.inputs.map((slot) =>
        slot.name === 'value'
          ? { ...slot, candidates: comparableCandidates }
          : slot,
      ),
    }),
  };
  const slotOf = (suggestion: AdapterSuggestion, name: string) =>
    suggestion.adapter.inputs.find((slot) => slot.name === name)!;
  const yesNo = [
    { value: 'true', label: 'Yes' },
    { value: 'false', label: 'No' },
  ];

  it('opens what a condition tests against on the literal editor', () => {
    const modes = (suggestion: AdapterSuggestion) =>
      Object.fromEntries(
        Object.entries(createStep(suggestion).bindings).map(
          ([name, binding]) => [name, binding.mode],
        ),
      );
    // The compared value is typed, although fields are offered for it. The
    // primary input and the outputs open on the field picker.
    expect(modes(conditionEqualsSuggestion)).toEqual({
      value: 'field',
      comparison: 'literal',
      then: 'field',
      else: 'field',
      negate: 'literal',
    });
    expect(modes(compareSuggestion)).toEqual({
      value: 'field',
      // A setting offers no field.
      operator: 'literal',
      comparison: 'literal',
      then: 'field',
      else: 'field',
    });
    expect(modes(containsSuggestion).needle).toBe('literal');
    // An adapter that does not select between outputs has no such input:
    // its second required input opens on the field picker.
    const calculate = {
      id: 'calculate',
      inputs: [
        makeSlot('a', true, { schema: { type: 'number' } }),
        makeSlot('b', true, { schema: { type: 'number' } }),
      ],
    };
    expect(isConditionOperandSlot(calculate, calculate.inputs[1])).toBe(false);
    expect(defaultBindingForSlot(calculate, calculate.inputs[1]).mode).toBe(
      'field',
    );
    // Fallback selects between outputs, but its inputs are those outputs.
    expect(createStep(fallbackSuggestion).bindings.default.mode).toBe('field');
  });

  it('knows which input must equal the primary input', () => {
    const { adapter } = conditionEqualsSuggestion;
    expect(
      adapter.inputs
        .filter((slot) => isComparedValueSlot(adapter, slot))
        .map((slot) => slot.name),
    ).toEqual(['comparison']);
    // A number to compare with and a part of a text are no such values.
    expect(
      isComparedValueSlot(
        compareSuggestion.adapter,
        slotOf(compareSuggestion, 'comparison'),
      ),
    ).toBe(false);
    expect(
      isComparedValueSlot(
        containsSuggestion.adapter,
        slotOf(containsSuggestion, 'needle'),
      ),
    ).toBe(false);
  });

  it('knows the values of a checkbox and of a list field', () => {
    expect(candidateValueChoices(promotedCandidate)).toEqual(yesNo);
    // A list field by its label compares with the labels, by its key with
    // the stored keys: both are shown by the label.
    expect(candidateValueChoices(availabilityLabelCandidate)).toEqual([
      { value: 'In stock', label: 'In stock' },
      { value: 'Sold out', label: 'Sold out' },
    ]);
    expect(candidateValueChoices(availabilityKeyCandidate)).toEqual([
      { value: 'in_stock', label: 'In stock' },
      { value: 'sold_out', label: 'Sold out' },
    ]);
    // Any other field is compared with free text.
    expect(candidateValueChoices(titleCandidate)).toBeNull();
    expect(candidateValueChoices(undefined)).toBeNull();
    expect(
      candidateValueChoices({ ...titleCandidate, options: [] }),
    ).toBeNull();
  });

  it('offers the values of the field that the step compares', () => {
    const step = createStep(conditionEqualsSuggestion);
    // No field yet.
    expect(comparedValueChoices(step, 0)).toBeNull();
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: promotedCandidate.id,
      source: promotedCandidate.source,
    };
    expect(comparedCandidate(step, 0)).toBe(promotedCandidate);
    expect(comparedValueChoices(step, 0)).toEqual(yesNo);
    // In a later chain step the compared value is the previous step's.
    expect(comparedValueChoices(step, 1)).toBeNull();
    // Unless the previous step is in a branch: the step then compares its
    // own field.
    expect(comparedCandidate({ ...step, chainInput: 'else' }, 1)).toBe(
      promotedCandidate,
    );
    expect(comparedValueChoices({ ...step, chainInput: 'else' }, 1)).toEqual(
      yesNo,
    );
    expect(comparedValueChoices({ ...step, chainInput: null }, 1)).toEqual(
      yesNo,
    );
    // Picking that field aligns the compared value, as in the first step.
    const later = {
      ...createStep(conditionEqualsSuggestion),
      chainInput: 'then',
    };
    expect(
      bindSlotToCandidate(later, 1, 'value', promotedCandidate).bindings
        .comparison.value,
    ).toBe('true');
    // Not while the field is not what the step compares.
    expect(
      bindSlotToCandidate(
        createStep(conditionEqualsSuggestion),
        1,
        'value',
        promotedCandidate,
      ).bindings.comparison.value,
    ).toBeUndefined();
    // A bound source that is not one of the candidates has no known values.
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      source: promotedCandidate.source,
    };
    expect(comparedValueChoices(step, 0)).toBeNull();
    // Nor has a literal.
    step.bindings.value = { mode: 'literal', enabled: true, value: 'x' };
    expect(comparedValueChoices(step, 0)).toBeNull();
  });

  it('keeps a stored text that is none of the values as text', () => {
    expect(isValueAmongChoices(yesNo, 'true')).toBe(true);
    expect(isValueAmongChoices(yesNo, '')).toBe(true);
    expect(isValueAmongChoices(yesNo, undefined)).toBe(true);
    expect(isValueAmongChoices(yesNo, null)).toBe(true);
    // Equals also matches a checked checkbox with these texts.
    expect(isValueAmongChoices(yesNo, '1')).toBe(false);
    expect(isValueAmongChoices(yesNo, 'TRUE')).toBe(false);
  });

  it('stores the text that the adapters compare a checkbox with', () => {
    const step = bindSlotToCandidate(
      createStep(conditionEqualsSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    // Picking a checkbox field presets "Yes".
    expect(step.bindings.comparison).toEqual({
      mode: 'literal',
      enabled: true,
      value: 'true',
    });
    step.bindings.then = { mode: 'literal', enabled: true, value: 'Promoted' };
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: promotedCandidate.source,
        comparison: { ...stringStatic, value: 'true' },
        then: { ...stringStatic, value: 'Promoted' },
      },
    });
    // Reading it back gives the same choice.
    const [read] = sourceToSteps(stepsToSource([step]), [
      conditionEqualsSuggestion,
    ])!;
    expect(read.bindings.comparison.value).toBe('true');
    expect(
      isValueAmongChoices(
        comparedValueChoices(read, 0)!,
        read.bindings.comparison.value,
      ),
    ).toBe(true);
  });

  it('aligns the compared value with the field that is picked', () => {
    const typed = createStep(conditionEqualsSuggestion);
    typed.bindings.comparison = {
      mode: 'literal',
      enabled: true,
      value: 'Sold out',
    };
    // One of the labels of the list field: kept.
    const byLabel = bindSlotToCandidate(
      typed,
      0,
      'value',
      availabilityLabelCandidate,
    );
    expect(byLabel.bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      candidateId: availabilityLabelCandidate.id,
      source: availabilityLabelCandidate.source,
    });
    expect(byLabel.bindings.comparison.value).toBe('Sold out');
    // The same field by its key: the key of the option with that label.
    const byKey = bindSlotToCandidate(
      byLabel,
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(byKey.bindings.comparison.value).toBe('sold_out');
    // And back: the label that the key was shown with.
    expect(
      bindSlotToCandidate(byKey, 0, 'value', availabilityLabelCandidate)
        .bindings.comparison.value,
    ).toBe('Sold out');
    // A typed label is the key of its option too.
    expect(
      bindSlotToCandidate(typed, 0, 'value', availabilityKeyCandidate).bindings
        .comparison.value,
    ).toBe('sold_out');
    // Not one of the options of another list field: the author picks one.
    const otherList = bindSlotToCandidate(byKey, 0, 'value', sizeCandidate);
    expect(otherList.bindings.comparison.value).toBeUndefined();
    expect(isChainComplete([otherList])).toBe(false);
    // Two options with one label: the label stands for neither.
    expect(
      bindSlotToCandidate(
        { ...typed, bindings: { ...typed.bindings } },
        0,
        'value',
        {
          ...availabilityKeyCandidate,
          options: [
            { value: 'sold_out', label: 'Sold out' },
            { value: 'gone', label: 'Sold out' },
          ],
        },
      ).bindings.comparison.value,
    ).toBeUndefined();
    // A checkbox: the other texts that Equals matches it with are the
    // choices Yes and No. Any other text becomes Yes.
    const checkbox = (value: string) => {
      const step = createStep(conditionEqualsSuggestion);
      step.bindings.comparison = { mode: 'literal', enabled: true, value };
      return bindSlotToCandidate(step, 0, 'value', promotedCandidate).bindings
        .comparison.value;
    };
    expect(checkbox('false')).toBe('false');
    expect(checkbox('0')).toBe('false');
    expect(checkbox('FALSE')).toBe('false');
    expect(checkbox('1')).toBe('true');
    expect(checkbox('No')).toBe('false');
    expect(checkbox('Sold out')).toBe('true');
    // Free text stays for a field without known values.
    expect(
      bindSlotToCandidate(typed, 0, 'value', titleCandidate).bindings.comparison
        .value,
    ).toBe('Sold out');
    // A comparison that is read from a field is left alone.
    const fromField = createStep(conditionEqualsSuggestion);
    fromField.bindings.comparison = {
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    };
    expect(
      bindSlotToCandidate(fromField, 0, 'value', promotedCandidate).bindings
        .comparison,
    ).toEqual(fromField.bindings.comparison);
    // Only the compared field aligns: not another input, and not the
    // primary input of a later step.
    expect(
      bindSlotToCandidate(typed, 0, 'then', promotedCandidate).bindings
        .comparison.value,
    ).toBe('Sold out');
    expect(
      bindSlotToCandidate(typed, 1, 'value', promotedCandidate).bindings
        .comparison.value,
    ).toBe('Sold out');
    // The step that was passed is not changed.
    expect(typed.bindings.value.candidateId).toBeUndefined();
  });

  it('gives a mapping of a checkbox field its two cases', () => {
    const step = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    expect(step.rows).toEqual([
      { slot: 1, key: 'true', value: '' },
      { slot: 2, key: 'false', value: '' },
    ]);
    expect(comparedValueChoices(step, 0)).toEqual(yesNo);
    step.rows![0].value = 'Featured';
    step.rows![1].value = 'Regular';
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: promotedCandidate.source,
        case_1: { ...stringStatic, value: 'true' },
        output_1: { ...stringStatic, value: 'Featured' },
        case_2: { ...stringStatic, value: 'false' },
        output_2: { ...stringStatic, value: 'Regular' },
      },
    });
    // Rows that the author started are kept, with the case that the typed
    // text stands for. A list field presets none.
    const started = createStep(conditionMappingSuggestion);
    started.rows = [{ slot: 1, key: '1', value: 'Featured' }];
    expect(
      bindSlotToCandidate(started, 0, 'value', promotedCandidate).rows,
    ).toEqual([{ slot: 1, key: 'true', value: 'Featured' }]);
    const list = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(list.rows).toEqual([{ slot: 1, key: '', value: '' }]);
    expect(comparedValueChoices(list, 0)).toEqual(
      availabilityKeyCandidate.options,
    );
  });

  it('aligns the cases of a mapping with the field that is picked', () => {
    const byLabel = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityLabelCandidate,
    );
    byLabel.rows = [
      { slot: 1, key: 'In stock', value: 'Ships today' },
      { slot: 3, key: 'Sold out', value: 'Join the waiting list' },
    ];
    expect(isChainComplete([byLabel])).toBe(true);
    // The same field by its key: every case becomes the key of its option.
    // A row keeps its number and its output.
    const byKey = bindSlotToCandidate(
      byLabel,
      0,
      'value',
      availabilityKeyCandidate,
    );
    expect(byKey.rows).toEqual([
      { slot: 1, key: 'in_stock', value: 'Ships today' },
      { slot: 3, key: 'sold_out', value: 'Join the waiting list' },
    ]);
    expect(isChainComplete([byKey])).toBe(true);
    expect(stepsToSource([byKey])?.adapterInputs).toEqual({
      value: availabilityKeyCandidate.source,
      case_1: { ...stringStatic, value: 'in_stock' },
      output_1: { ...stringStatic, value: 'Ships today' },
      case_3: { ...stringStatic, value: 'sold_out' },
      output_3: { ...stringStatic, value: 'Join the waiting list' },
    });
    // And back to the labels.
    expect(
      bindSlotToCandidate(byKey, 0, 'value', availabilityLabelCandidate).rows,
    ).toEqual(byLabel.rows);
    // The step that was passed is not changed.
    expect(byLabel.rows[0].key).toBe('In stock');

    // A field with other values: a case that is none of them would never
    // match. It is cleared and keeps its output, and Apply waits for a case.
    byKey.rows = [
      ...byKey.rows!,
      { slot: 4, key: 'small', value: 'Only small sizes' },
    ];
    const bySize = bindSlotToCandidate(byKey, 0, 'value', sizeCandidate);
    expect(bySize.rows).toEqual([
      { slot: 1, key: '', value: 'Ships today' },
      { slot: 3, key: '', value: 'Join the waiting list' },
      { slot: 4, key: 'small', value: 'Only small sizes' },
    ]);
    expect(mappingRowSlotsWithoutCase(bySize.rows!)).toEqual(new Set([1, 3]));
    expect(isChainComplete([bySize])).toBe(false);
    // Picking a case for an output, or removing its row, completes it.
    bySize.rows![0].key = 'large';
    bySize.rows = bySize.rows!.filter((row) => row.slot !== 3);
    expect(mappingRowSlotsWithoutCase(bySize.rows)).toEqual(new Set());
    expect(isChainComplete([bySize])).toBe(true);

    // A field whose values are not known compares with the cases as typed.
    expect(bindSlotToCandidate(byKey, 0, 'value', titleCandidate).rows).toEqual(
      byKey.rows,
    );

    // The two cases that a checkbox field preset are dropped when a list
    // field is picked before an output was typed.
    const preset = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      promotedCandidate,
    );
    expect(
      bindSlotToCandidate(preset, 0, 'value', availabilityKeyCandidate).rows,
    ).toEqual([{ slot: 1, key: '', value: '' }]);
    // One with an output stays, without its case.
    preset.rows![1].value = 'Regular';
    expect(
      bindSlotToCandidate(preset, 0, 'value', availabilityKeyCandidate).rows,
    ).toEqual([{ slot: 2, key: '', value: 'Regular' }]);
    // The cases of a list field make way for the two cases of a checkbox.
    const picked = bindSlotToCandidate(
      createStep(conditionMappingSuggestion),
      0,
      'value',
      availabilityKeyCandidate,
    );
    picked.rows = [{ slot: 2, key: 'sold_out', value: '' }];
    expect(
      bindSlotToCandidate(picked, 0, 'value', promotedCandidate).rows,
    ).toEqual([
      { slot: 1, key: 'true', value: '' },
      { slot: 2, key: 'false', value: '' },
    ]);
  });
});

describe('propValueText', () => {
  it('says a boolean by what it means for the prop', () => {
    expect(propValueText(true, { type: 'boolean' }, 'visible')).toEqual({
      text: 'Shown',
      raw: 'true',
    });
    expect(propValueText(false, { type: 'boolean' }, 'showBadge')).toEqual({
      text: 'Hidden',
      raw: 'false',
    });
    expect(propValueText(true, { type: 'boolean' }, 'is_hidden')).toEqual({
      text: 'Hidden',
      raw: 'true',
    });
    expect(propValueText(false, { type: 'boolean' }, 'featured')).toEqual({
      text: 'Off',
      raw: 'false',
    });
  });

  it('says an allowed value by the label that the component gives it', () => {
    const schema = {
      type: 'integer',
      enum: [1, 2],
      'meta:enum': { 1: 'One column', 2: 'Two columns' },
    };
    expect(propValueText(2, schema, 'columns')).toEqual({
      text: 'Two columns',
      raw: '2',
    });
    // A value without a label, and a text, are shown as they are.
    expect(propValueText(3, schema, 'columns')).toEqual({
      text: '3',
      raw: null,
    });
    expect(propValueText('Acme', { type: 'string' }, 'text')).toEqual({
      text: 'Acme',
      raw: null,
    });
  });
});
