import { describe, expect, it } from 'vitest';
import {
  adapterCatalog,
  catalogAdapter,
  withCatalog,
} from '@tests/vitest/fixtures/adapterCatalog';
import {
  altCandidate,
  availabilityKeyCandidate,
  availabilityLabelCandidate,
  comparableCandidates,
  fallbackSuggestion,
  makeMappingSlots,
  makeSlot,
  mappingSuggestion,
  promotedCandidate,
  titleCandidate,
  wrapSuggestion,
} from '@tests/vitest/fixtures/adapterSuggestions';
import {
  booleanStatic,
  integerStatic,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import {
  choiceHostSlot,
  conversionOpensPanel,
  convertChoiceStep,
  createConversionStep,
  createStep,
  createStepWithPrimaryField,
  FIELD_MENU_SEARCH_MIN,
  fieldMenuEntries,
  fieldMenuEntryHint,
  fieldMenuEntryIsLinked,
  fieldMenuEntryKind,
  fieldMenuSections,
  fieldValueKind,
  filterFieldMenuEntries,
  isStepComplete,
  linkedFieldKind,
  linkedSourceBadge,
  offeredInputChoices,
  parseLinkedSourceDescription,
  propOutputSchema,
  sourceToSteps,
  stepsToSource,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterInputSlot,
  AdapterSuggestion,
  LinkedSourceDescription,
  SlotCandidate,
} from '@/components/form/components/drupal/adapterSource';
import type { PropSource } from '@/features/layout/layoutModelSlice';

describe('createStepWithPrimaryField', () => {
  it('pre-binds the primary input to the chosen field candidate', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // `value` is the primary input (first required) and is bound to the field.
    expect(step.bindings.value).toEqual({
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    });
  });

  it('leaves the other inputs at their defaults', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // `default` is required but unbound, so it keeps the default binding.
    expect(step.bindings.default.enabled).toBe(true);
    expect(step.bindings.default.source).toBeUndefined();
    expect(step.bindings.default.candidateId).toBeUndefined();
  });

  it('opens format_date with the format slot on the literal editor', () => {
    // The format is a setting: the slot offers no field.
    const formatDateSuggestion: AdapterSuggestion = {
      id: 'suggestion-format-date',
      label: 'Date conversion',
      adapter: catalogAdapter({
        id: 'format_date',
        inputs: [
          makeSlot('date', true, { schema: { type: 'string' } }),
          makeSlot('format', true, {
            schema: { type: 'string' },
            candidates: [],
          }),
        ],
      }),
    };
    const step = createStepWithPrimaryField(
      formatDateSuggestion,
      titleCandidate,
    );
    expect(step.bindings.date.mode).toBe('field');
    // A date format is picked from the known formats, not read from a field.
    expect(step.bindings.format).toEqual({ mode: 'literal', enabled: true });
    expect(isStepComplete(step, 0)).toBe(false);

    step.bindings.format.value = 'medium';
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: titleCandidate.source,
        format: { ...stringStatic, value: 'medium' },
      },
    });
    // Other string slots with field candidates still open field-bound.
    expect(createStep(fallbackSuggestion).bindings.default.mode).toBe('field');
  });

  it('turns Date conversion into Relative date where it is offered, and back', () => {
    const dateSlot = makeSlot('date', true, {
      schema: { type: 'string', format: 'date-time' },
    });
    const formatDateSuggestion: AdapterSuggestion = withCatalog({
      id: 'suggestion-format-date',
      label: 'Date conversion',
      adapter: catalogAdapter({
        id: 'format_date',
        inputs: [
          dateSlot,
          makeSlot('format', true, {
            schema: { type: 'string' },
            candidates: [],
          }),
        ],
      }),
    });
    const relativeDateSuggestion: AdapterSuggestion = withCatalog({
      id: 'suggestion-relative-date',
      label: 'Relative date',
      adapter: catalogAdapter({
        id: 'relative_date',
        inputs: [
          dateSlot,
          makeSlot('granularity', false, {
            schema: { type: 'integer', minimum: 1, maximum: 3 },
            candidates: [],
            static: integerStatic,
          }),
        ],
      }),
    });
    const withTime = [formatDateSuggestion, relativeDateSuggestion];
    // The format lists the date formats of the site. Relative date declares
    // that it is a choice of it: without the module of the transforms whose
    // output depends on the current time, the server suggests no Relative
    // date, and the format select does not offer it.
    const withoutTime = [formatDateSuggestion];
    const format = formatDateSuggestion.adapter.inputs[1];
    const relativeChoice = {
      adapter: 'relative_date',
      label: 'Relative ("2 days ago")',
    };
    expect(offeredInputChoices(format, withoutTime)).toEqual([
      { value: 'long', label: 'Default long date' },
      { value: 'medium', label: 'Default medium date' },
      { value: 'short', label: 'Default short date' },
    ]);
    expect(offeredInputChoices(format, withTime)[0]).toEqual(relativeChoice);
    const absolute = createStepWithPrimaryField(
      formatDateSuggestion,
      titleCandidate,
    );
    absolute.bindings.format.value = 'medium';
    expect(convertChoiceStep(absolute, relativeChoice, withoutTime)).toBeNull();

    // "Relative" makes the step a Relative date of the same date.
    const relative = convertChoiceStep(absolute, relativeChoice, withTime)!;
    expect(relative.adapter.id).toBe('relative_date');
    expect(relative.label).toBe('Relative date');
    expect(isStepComplete(relative, 0)).toBe(true);
    expect(stepsToSource([relative])).toEqual({
      sourceType: 'adapter:relative_date',
      adapterInputs: { date: titleCandidate.source },
    });
    // A Relative date step shows the format of Date conversion.
    expect(choiceHostSlot(relative, withTime)?.name).toBe('format');
    expect(choiceHostSlot(absolute, withTime)).toBeUndefined();
    // A stored Relative date opens as it was stored.
    const reopened = sourceToSteps(stepsToSource([relative]), withTime)!;
    expect(reopened[0].adapter.id).toBe('relative_date');
    // Already a Relative date: nothing to turn it into.
    expect(convertChoiceStep(relative, relativeChoice, withTime)).toBeNull();

    // Another format makes it a Date conversion in that format again.
    const long = convertChoiceStep(
      relative,
      { value: 'long', label: 'Default long date' },
      withTime,
    )!;
    expect(long.adapter.id).toBe('format_date');
    expect(stepsToSource([long])).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: titleCandidate.source,
        format: { ...stringStatic, value: 'long' },
      },
    });
    // Without Date conversion for the prop, the format select is not shown.
    expect(choiceHostSlot(relative, [relativeDateSuggestion])).toBeUndefined();

    // In a later step, the previous step stays where it is.
    const later = { ...absolute, chainInput: 'date' };
    expect(convertChoiceStep(later, relativeChoice, withTime)!.chainInput).toBe(
      'date',
    );
  });

  it('is incomplete until the remaining required input is filled', () => {
    const step = createStepWithPrimaryField(fallbackSuggestion, titleCandidate);
    // Only the primary field is bound; `default` still needs a value.
    expect(isStepComplete(step, 0)).toBe(false);

    step.bindings.default = {
      mode: 'field',
      enabled: true,
      candidateId: altCandidate.id,
      source: altCandidate.source,
    };
    expect(isStepComplete(step, 0)).toBe(true);
    expect(stepsToSource([step])).toEqual({
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: titleCandidate.source,
        default: altCandidate.source,
      },
    });
  });
});

describe('the field-first menu', () => {
  // A field of a referenced entity, a date, a number, a sponsor text.
  const authorNameCandidate: SlotCandidate = {
    id: 'candidate-author-name',
    label: 'Authored by → User → Name',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝name␞␟value',
    },
    schema: { type: 'string' },
    required: false,
  };
  const updatedCandidate: SlotCandidate = {
    id: 'candidate-updated',
    label: 'Updated',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_updated␞␟value',
    },
    schema: { type: 'string', format: 'date-time' },
    required: false,
  };
  const minutesCandidate: SlotCandidate = {
    id: 'candidate-minutes',
    label: 'Reading time',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_minutes␞␟value',
    },
    schema: { type: 'integer' },
    required: false,
  };
  const sponsorCandidate: SlotCandidate = {
    id: 'candidate-sponsor',
    label: 'Sponsor',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝field_sponsor␞␟value',
    },
    schema: { type: 'string' },
    required: false,
  };
  // A timestamp: the server describes it as a number.
  const createdCandidate: SlotCandidate = {
    id: 'candidate-created',
    label: 'Authored on',
    source: {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:article␝created␞␟value',
    },
    schema: { type: 'integer' },
    required: true,
  };
  const direct = (candidate: SlotCandidate) => ({
    id: candidate.id,
    label: candidate.label,
    source: candidate.source,
  });
  const suggestion = (
    id: string,
    label: string,
    inputs: AdapterInputSlot[],
  ): AdapterSuggestion => ({
    id: `suggestion-${id}`,
    label,
    adapter: catalogAdapter({ id, inputs }),
  });
  const mirror = (
    name: string,
    required: boolean,
    schema: AdapterInputSlot['schema'],
    overrides: Partial<AdapterInputSlot> = {},
  ) => makeSlot(name, required, { mirrorsOutput: true, schema, ...overrides });

  // The transforms that a boolean prop is offered.
  const booleanSchema = { type: 'boolean' };
  const booleanSuggestions = [
    suggestion('fallback', 'Fallback', [
      mirror('value', true, booleanSchema, { candidates: [promotedCandidate] }),
      mirror('default', true, booleanSchema, {
        candidates: [promotedCandidate],
        static: booleanStatic,
      }),
    ]),
    suggestion('equals', 'Equals', [
      makeSlot('value', true, { candidates: comparableCandidates }),
      makeSlot('comparison', true, { candidates: comparableCandidates }),
      mirror('then', true, booleanSchema, { static: booleanStatic }),
      mirror('else', false, booleanSchema, { static: booleanStatic }),
    ]),
    suggestion('is_set', 'Is set / not set', [
      makeSlot('value', true, {
        candidates: [
          ...comparableCandidates,
          sponsorCandidate,
          updatedCandidate,
          authorNameCandidate,
        ],
      }),
      makeSlot('negate', false, {
        schema: booleanSchema,
        candidates: [],
        static: booleanStatic,
      }),
    ]),
  ];

  it('lists the fields that reach a boolean prop through a condition', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    expect(
      entries.map((entry) => [
        entry.label,
        entry.conversion?.suggestion.adapter.id ?? 'direct',
        fieldMenuEntryHint(entry),
      ]),
    ).toEqual([
      // A field that fits the prop comes first, and only once: not again
      // with Fallback or Is set.
      ['Promoted', 'direct', null],
      // A list field is compared, by its keys: a label can be edited.
      ['Availability (key)', 'equals', 'Equals…'],
      ['Size (key)', 'equals', 'Equals…'],
      // Any other field that can be empty is tested for a value. A field
      // that is never empty (Title) would always be set.
      ['Image → Alternative text', 'is_set', 'Is set'],
      ['Sponsor', 'is_set', 'Is set'],
      ['Updated', 'is_set', 'Is set'],
      ['Authored by → User → Name', 'is_set', 'Is set'],
    ]);
    // A field that fits the prop has the shape of the prop.
    expect(entries[0].source).toEqual(promotedCandidate.source);
    expect(entries[0].candidate).toBe(promotedCandidate);
  });

  it('applies a condition with the field in its primary input', () => {
    const entries = fieldMenuEntries([], booleanSuggestions);
    const isSet = entries.find((entry) => entry.label === 'Sponsor')!;
    const isSetStep = createConversionStep({
      ...isSet,
      conversion: isSet.conversion!,
    });
    expect(conversionOpensPanel(isSet.conversion!)).toBe(false);
    expect(isStepComplete(isSetStep, 0)).toBe(true);
    expect(stepsToSource([isSetStep])).toEqual({
      sourceType: 'adapter:is_set',
      adapterInputs: { value: sponsorCandidate.source },
    });
    // Equals selects true for the option that the author picks in the
    // panel, and false for every other one.
    const equals = entries.find(
      (entry) => entry.label === 'Availability (key)',
    )!;
    const equalsStep = createConversionStep({
      ...equals,
      conversion: equals.conversion!,
    });
    expect(conversionOpensPanel(equals.conversion!)).toBe(true);
    expect(equalsStep.bindings.then).toMatchObject({
      mode: 'literal',
      enabled: true,
      value: true,
    });
    expect(equalsStep.bindings.else).toMatchObject({
      mode: 'literal',
      enabled: true,
      value: false,
    });
    expect(isStepComplete(equalsStep, 0)).toBe(false);
  });

  it('lists a list field by its labels where it is tested for a value', () => {
    const optional = {
      ...availabilityLabelCandidate,
      required: false,
    };
    const optionalKey = { ...availabilityKeyCandidate, required: false };
    const entries = fieldMenuEntries(
      [],
      [
        suggestion('is_set', 'Is set / not set', [
          makeSlot('value', true, { candidates: [optionalKey, optional] }),
        ]),
        suggestion('when_set', 'If set', [
          makeSlot('value', true),
          mirror('then', true, booleanSchema),
        ]),
      ],
    );
    expect(entries.map((entry) => entry.label)).toEqual(['Availability']);
  });

  it('converts a date and a number for a text prop', () => {
    const textSchema = { type: 'string' };
    const entries = fieldMenuEntries(
      [direct(titleCandidate)],
      [
        suggestion('fallback', 'Fallback', [
          mirror('value', true, textSchema, {
            candidates: [titleCandidate, altCandidate],
          }),
          mirror('default', true, textSchema, { requiredCandidatesOnly: true }),
        ]),
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [updatedCandidate, createdCandidate],
          }),
          makeSlot('format', true, { schema: textSchema, candidates: [] }),
        ]),
        suggestion('format_number', 'Format number', [
          makeSlot('number', true, {
            schema: { type: 'number' },
            candidates: [minutesCandidate],
          }),
        ]),
        // No condition for a text prop: it is a transform of its own.
        suggestion('is_set', 'Is set / not set', [
          makeSlot('value', true, { candidates: [sponsorCandidate] }),
        ]),
      ],
    );
    expect(
      entries.map((entry) => [entry.label, fieldMenuEntryHint(entry)]),
    ).toEqual([
      ['Title', null],
      // A field that can be empty gets a default.
      ['Image → Alternative text', 'Fallback…'],
      // A date text may be a date only: the panel opens to pick the format.
      ['Updated', 'Date conversion…'],
      // A timestamp always has a time of day: applied at once.
      ['Authored on', 'Date conversion'],
      ['Reading time', 'Format number'],
    ]);
    const date = entries[2];
    const dateStep = createConversionStep({
      ...date,
      conversion: date.conversion!,
    });
    // A date conversion starts with a date format that every site has: the
    // conversion of Date conversion declares it.
    expect(stepsToSource([dateStep])).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: updatedCandidate.source,
        format: { ...stringStatic, value: 'medium' },
      },
    });
    expect(conversionOpensPanel(date.conversion!)).toBe(true);
    expect(conversionOpensPanel(entries[3].conversion!)).toBe(false);
    expect(conversionOpensPanel(entries[4].conversion!)).toBe(false);
    expect(conversionOpensPanel(entries[1].conversion!)).toBe(true);
  });

  it('offers only the fields that a slot offers for a required prop', () => {
    const entries = fieldMenuEntries(
      [],
      [
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [updatedCandidate, titleCandidate],
            requiredCandidatesOnly: true,
          }),
          makeSlot('format', true, {
            schema: { type: 'string' },
            candidates: [],
          }),
          mirror('then', true, { type: 'string' }),
        ]),
      ],
    );
    // Updated can be empty, so it is no value for a required text prop.
    expect(entries.map((entry) => entry.label)).toEqual(['Title']);
  });

  it('maps a list field or a checkbox for a prop with allowed values', () => {
    const toneSchema = { type: 'string', enum: ['neutral', 'critical'] };
    const toneMapping = suggestion(
      'mapping',
      'Mapping',
      makeMappingSlots({ schema: toneSchema }).map((slot) =>
        slot.name === 'value'
          ? { ...slot, candidates: comparableCandidates }
          : slot,
      ),
    );
    const entries = fieldMenuEntries([], [toneMapping]);
    expect(
      entries.map((entry) => [entry.label, fieldMenuEntryHint(entry)]),
    ).toEqual([
      ['Promoted', 'Mapping…'],
      ['Availability (key)', 'Mapping…'],
      ['Size (key)', 'Mapping…'],
    ]);
    // A Mapping of a checkbox starts with its two cases.
    const step = createConversionStep({
      ...entries[0],
      conversion: entries[0].conversion!,
    });
    expect(step.rows?.map((row) => row.key)).toEqual(['true', 'false']);
    // Not for a text prop: a text has no allowed values to map to.
    expect(fieldMenuEntries([], [mappingSuggestion])).toEqual([]);
  });

  it('marks the field that the prop reads, whichever transform reads it', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const [promoted, availability, alt] = entries;
    const sponsor = entries.find((entry) => entry.label === 'Sponsor')!;
    const updated = entries.find((entry) => entry.label === 'Updated')!;
    expect(fieldMenuEntryIsLinked(promoted, promotedCandidate.source)).toBe(
      true,
    );
    expect(fieldMenuEntryIsLinked(promoted, undefined)).toBe(false);
    expect(fieldMenuEntryIsLinked(promoted, booleanStatic)).toBe(false);
    // A conversion by the field in its primary input, whatever else the
    // transform holds.
    const equals = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: availabilityKeyCandidate.source,
        comparison: { ...stringStatic, value: 'sold_out' },
      },
    };
    expect(fieldMenuEntryIsLinked(availability, equals)).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, equals)).toBe(false);
    // Linked as it is, the field is the same field.
    expect(
      fieldMenuEntryIsLinked(availability, availabilityKeyCandidate.source),
    ).toBe(true);
    // Another transform that reads the field: Contains on a field that the
    // menu lists with Is set.
    const contains = {
      sourceType: 'adapter:contains',
      adapterInputs: {
        text: sponsorCandidate.source,
        needle: { ...stringStatic, value: 'DL-' },
        then: { ...stringStatic, value: 'Instant download' },
      },
    };
    expect(fieldMenuEntryIsLinked(sponsor, contains)).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, contains)).toBe(false);
    // A field that fits the prop as it is, read by a transform.
    expect(
      fieldMenuEntryIsLinked(promoted, {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: promotedCandidate.source,
          comparison: { ...stringStatic, value: 'true' },
        },
      }),
    ).toBe(true);
    // A chain: the field is in the first step, a date conversion, and a
    // Fallback holds that step. Key order does not matter.
    const chain = {
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: {
          sourceType: 'adapter:format_date',
          adapterInputs: {
            format: { ...stringStatic, value: 'job_day' },
            date: {
              expression: 'ℹ︎␜entity:node:article␝field_updated␞␟value',
              sourceType: 'entity-field',
            },
          },
        },
        default: { ...stringStatic, value: 'Open until filled' },
      },
    };
    expect(fieldMenuEntryIsLinked(updated, chain)).toBe(true);
    expect(fieldMenuEntryIsLinked(sponsor, chain)).toBe(false);
    // The inputs are read in the order in which the catalog declares them,
    // as the server names the field of the badge, not in the order in which
    // they are stored: `then` is stored first here, `value` is declared
    // first.
    const storedOutOfOrder = {
      sourceType: 'adapter:contains',
      adapterInputs: {
        then: availabilityKeyCandidate.source,
        text: sponsorCandidate.source,
        needle: { ...stringStatic, value: 'DL-' },
      },
    };
    expect(
      fieldMenuEntryIsLinked(sponsor, storedOutOfOrder, [], adapterCatalog),
    ).toBe(true);
    expect(
      fieldMenuEntryIsLinked(
        availability,
        storedOutOfOrder,
        [],
        adapterCatalog,
      ),
    ).toBe(false);
    // Without the catalog, in the order in which they are stored.
    expect(fieldMenuEntryIsLinked(availability, storedOutOfOrder)).toBe(true);
    // A list field that is stored by its labels is the field that the menu
    // lists by its keys: the suggestions say that the two are the same.
    const byLabel = {
      sourceType: 'adapter:equals',
      adapterInputs: {
        value: availabilityLabelCandidate.source,
        comparison: { ...stringStatic, value: 'Sold out' },
      },
    };
    expect(fieldMenuEntryIsLinked(availability, byLabel)).toBe(false);
    expect(
      fieldMenuEntryIsLinked(availability, byLabel, booleanSuggestions),
    ).toBe(true);
    expect(fieldMenuEntryIsLinked(alt, byLabel, booleanSuggestions)).toBe(
      false,
    );
    // So is a field that the suggestions describe in two shapes with the
    // same label (a timestamp as a date and as a number).
    const updatedAsNumber: SlotCandidate = {
      ...updatedCandidate,
      id: 'candidate-updated-number',
      source: {
        sourceType: 'entity-field',
        expression: 'ℹ︎␜entity:node:article␝field_updated␞␟timestamp',
      },
      schema: { type: 'integer' },
    };
    const withNumber = [
      ...booleanSuggestions,
      suggestion('date_condition', 'Compare date with now', [
        makeSlot('date', true, { candidates: [updatedAsNumber] }),
      ]),
    ];
    const dateCondition = {
      sourceType: 'adapter:date_condition',
      adapterInputs: { date: updatedAsNumber.source },
    };
    expect(fieldMenuEntryIsLinked(updated, dateCondition, withNumber)).toBe(
      true,
    );
    expect(fieldMenuEntryIsLinked(sponsor, dateCondition, withNumber)).toBe(
      false,
    );
    // A transform that reads no field.
    expect(
      fieldMenuEntryIsLinked(sponsor, {
        sourceType: 'adapter:combine',
        adapterInputs: { pattern: { ...stringStatic, value: 'Hello' } },
      }),
    ).toBe(false);
  });

  it('puts the fields of other entities and the parts of fields under More', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const { main, more } = fieldMenuSections(entries);
    expect(main.map((entry) => entry.label)).toEqual([
      'Promoted',
      'Availability (key)',
      'Size (key)',
      'Sponsor',
      'Updated',
    ]);
    expect(more.map((entry) => entry.label)).toEqual([
      'Image → Alternative text',
      'Authored by → User → Name',
    ]);
    // A bundle without fields of its own shows the other ones.
    expect(fieldMenuSections(more)).toEqual({ main: more, more: [] });
  });

  it('searches the labels of the fields', () => {
    const entries = fieldMenuEntries(
      [direct(promotedCandidate)],
      booleanSuggestions,
    );
    const labels = (query: string) =>
      filterFieldMenuEntries(entries, query).map((entry) => entry.label);
    expect(labels('user')).toEqual(['Authored by → User → Name']);
    // Every word, in any case and order.
    expect(labels('NAME authored')).toEqual(['Authored by → User → Name']);
    // The fields of the bundle first.
    expect(labels('te')).toEqual([
      'Promoted',
      'Updated',
      'Image → Alternative text',
    ]);
    expect(labels('nothing like it')).toEqual([]);
    expect(FIELD_MENU_SEARCH_MIN).toBe(8);
  });

  it('tells the kind of value of a field for its icon', () => {
    expect(fieldValueKind({ type: 'string' })).toBe('text');
    expect(fieldValueKind({ type: 'integer' })).toBe('number');
    expect(fieldValueKind({ type: 'number' })).toBe('number');
    expect(fieldValueKind({ type: 'boolean' })).toBe('boolean');
    expect(fieldValueKind({ type: 'string', format: 'date' })).toBe('date');
    expect(fieldValueKind({ type: 'string', format: 'date-time' })).toBe(
      'date',
    );
    expect(fieldValueKind({ type: 'string', format: 'uri-reference' })).toBe(
      'link',
    );
    expect(fieldValueKind({ type: 'object' })).toBe('image');
    expect(fieldValueKind({ type: 'string', enum: ['a'] })).toBe('list');
    expect(
      fieldValueKind(
        availabilityKeyCandidate.schema,
        availabilityKeyCandidate.options,
      ),
    ).toBe('list');
    expect(fieldValueKind(undefined)).toBe('other');
    expect(fieldValueKind(null)).toBe('other');
  });

  it('tells the kind of value of a field of the menu', () => {
    const textSchema = { type: 'string' };
    const createdCandidate: SlotCandidate = {
      ...minutesCandidate,
      id: 'candidate-created',
      label: 'Authored on',
      required: true,
    };
    const [title, created, minutes] = fieldMenuEntries(
      [
        {
          id: 'not-a-candidate',
          label: 'Title',
          source: titleCandidate.source,
        },
      ],
      [
        suggestion('format_date', 'Date conversion', [
          makeSlot('date', true, {
            schema: { type: 'string', format: 'date-time' },
            candidates: [createdCandidate],
          }),
          makeSlot('format', true, { schema: textSchema, candidates: [] }),
        ]),
        suggestion('format_number', 'Format number', [
          makeSlot('number', true, {
            schema: { type: 'number' },
            candidates: [minutesCandidate],
          }),
          mirror('prefix', false, textSchema),
        ]),
      ],
    );
    // A field that fits the prop as it is has the shape of the prop.
    expect(fieldMenuEntryKind(title, textSchema)).toBe('text');
    expect(fieldMenuEntryKind(title, { type: 'boolean' })).toBe('boolean');
    // A timestamp is a number to the server, and a date to the author.
    expect(fieldMenuEntryKind(created, textSchema)).toBe('date');
    expect(fieldMenuEntryKind(minutes, textSchema)).toBe('number');
  });

  it('reads the shape of the prop from the inputs that mirror it', () => {
    expect(propOutputSchema(booleanSuggestions)).toEqual(booleanSchema);
    expect(propOutputSchema([wrapSuggestion])).toBeUndefined();
    expect(propOutputSchema([])).toBeUndefined();
  });
});

describe('linkedSourceBadge', () => {
  const sponsor = {
    sourceType: 'entity-field',
    expression: 'ℹ︎␜entity:node:story␝field_story_sponsor␞␟value',
  };
  // The description of a source by the server (see
  // AdaptedPropSource::describe()): the transforms, the outermost one first,
  // and the field.
  const described = (
    transforms: Array<[string, string, string | null]>,
    field: { label: string; source: PropSource } | null,
  ): LinkedSourceDescription => ({
    transforms: transforms.map(([id, label, hint], index) => ({
      id,
      label,
      hint,
      path: Array(index).fill('value'),
    })),
    field: field && { ...field, path: Array(transforms.length).fill('value') },
  });

  it('names a field that is linked as it is', () => {
    expect(
      linkedSourceBadge(
        described([], { label: 'Title', source: titleCandidate.source }),
        false,
      ),
    ).toEqual({
      field: 'Title',
      fieldPath: 'Title',
      fieldSource: titleCandidate.source,
      hint: null,
      adapted: false,
    });
    expect(
      linkedSourceBadge(
        described([], {
          label: 'Image → Alternative text',
          source: altCandidate.source,
        }),
        false,
      ),
    ).toMatchObject({
      field: 'Alternative text',
      fieldPath: 'Image / Alternative text',
    });
  });

  it('names the field of a transform, and the transform as a hint', () => {
    expect(
      linkedSourceBadge(
        described([['is_set', 'Is set / not set', 'Is set']], {
          label: 'Sponsor',
          source: sponsor,
        }),
        true,
      ),
    ).toEqual({
      field: 'Sponsor',
      fieldPath: 'Sponsor',
      fieldSource: sponsor,
      hint: 'Is set',
      adapted: true,
      fieldTransform: 'is_set',
    });
    // Without a hint, the label of the transform.
    expect(
      linkedSourceBadge(
        described([['fallback', 'Fallback', null]], {
          label: 'Image → Alternative text',
          source: altCandidate.source,
        }),
        true,
      ),
    ).toMatchObject({
      field: 'Alternative text',
      fieldPath: 'Image / Alternative text',
      hint: 'Fallback',
    });
    // The parts are not read from a label: a field label with `: ` and a
    // label of a transform that ends with one are named as they are.
    expect(
      linkedSourceBadge(
        described([['fallback', 'Fallback :', null]], {
          label: 'Note: internal',
          source: sponsor,
        }),
        true,
      ),
    ).toMatchObject({ field: 'Note: internal', hint: 'Fallback :' });
  });

  it('names what the transform that reads the field does as the editor says it', () => {
    const equals = described(
      [
        ['fallback', 'Fallback', null],
        ['equals', 'Equals', null],
      ],
      { label: 'Published', source: sponsor },
    );
    // The operator of a condition with branches, which the server does not
    // name.
    expect(
      linkedSourceBadge(equals, true, { id: 'equals', hint: 'Is on' }),
    ).toMatchObject({ hint: 'Is on, Fallback', fieldTransform: 'equals' });
    // Only for the transform that reads the field, and only with a hint.
    expect(
      linkedSourceBadge(equals, true, { id: 'fallback', hint: 'Is on' }),
    ).toMatchObject({ hint: 'Equals, Fallback' });
    expect(
      linkedSourceBadge(equals, true, { id: 'equals', hint: null }),
    ).toMatchObject({ hint: 'Equals, Fallback' });
  });

  it('names the transforms of a chain in the order they apply', () => {
    expect(
      linkedSourceBadge(
        described(
          [
            ['fallback', 'Fallback', null],
            ['format_number', 'Format number', null],
          ],
          {
            label: 'Reading time',
            source: {
              sourceType: 'entity-field',
              expression: 'ℹ︎␜entity:node:story␝field_story_minutes␞␟value',
            },
          },
        ),
        true,
      ),
    ).toMatchObject({
      field: 'Reading time',
      hint: 'Format number, Fallback',
      fieldTransform: 'format_number',
    });
  });

  it('tells the kind of value of the field for its icon', () => {
    const created = {
      sourceType: 'entity-field',
      expression: 'ℹ︎␜entity:node:story␝created␞␟value',
    };
    const timestamp = { schema: { type: 'integer' }, required: true };
    const badgeSuggestions = [
      withCatalog({
        label: 'Date conversion',
        adapter: {
          id: 'format_date',
          inputs: [
            makeSlot('date', true, {
              schema: { type: 'string', format: 'date-time' },
            }),
            makeSlot('format', true, { candidates: [] }),
          ],
        },
      }),
    ];
    const isSet = linkedSourceBadge(
      described([['is_set', 'Is set / not set', 'Is set']], {
        label: 'Authored on',
        source: created,
      }),
      true,
    );
    // What the server says about the field.
    expect(linkedFieldKind(isSet, timestamp, { type: 'boolean' })).toBe(
      'number',
    );
    // A timestamp that a date conversion reads is a date to the author.
    const formatted = linkedSourceBadge(
      described(
        [
          ['combine', 'Compose text', null],
          ['format_date', 'Date conversion', null],
        ],
        { label: 'Authored on', source: created },
      ),
      true,
    );
    expect(formatted.field).toBe('Authored on');
    expect(
      linkedFieldKind(
        formatted,
        timestamp,
        { type: 'string' },
        badgeSuggestions,
      ),
    ).toBe('date');
    // A field that is linked as it is has the shape of the prop.
    const title = linkedSourceBadge(
      described([], { label: 'Title', source: titleCandidate.source }),
      false,
    );
    expect(linkedFieldKind(title, undefined, { type: 'string' })).toBe('text');
    // Nothing is known about the field of a transform: the default icon.
    expect(linkedFieldKind(isSet, undefined, { type: 'boolean' })).toBe(
      'other',
    );
  });

  it('names a transform that reads no field by its label', () => {
    expect(
      linkedSourceBadge(
        described([['combine', 'Compose text', null]], null),
        true,
      ),
    ).toEqual({ field: null, fieldPath: null, hint: null, adapted: true });
    // Without a description, or with one that is not.
    expect(linkedSourceBadge(null, true)).toEqual({
      field: null,
      fieldPath: null,
      hint: null,
      adapted: true,
    });
    expect(parseLinkedSourceDescription(undefined)).toBeNull();
    expect(parseLinkedSourceDescription('Fallback: Title')).toBeNull();
    expect(parseLinkedSourceDescription('{"field": null}')).toBeNull();
    const description = described([['fallback', 'Fallback', null]], null);
    expect(parseLinkedSourceDescription(JSON.stringify(description))).toEqual(
      description,
    );
    // The form parses an attribute that holds JSON.
    expect(parseLinkedSourceDescription(description)).toBe(description);
    expect(parseLinkedSourceDescription({ transforms: 'x' })).toBeNull();
  });
});
