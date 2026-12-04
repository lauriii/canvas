import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  allSuggestions,
  altCandidate,
  buildEqualsStep,
  combineSuggestion,
  equalsSuggestion,
  fallbackSuggestion,
  makeSlot,
  serializedEquals,
  titleCandidate,
  wrapSuggestion,
} from '@tests/vitest/fixtures/adapterSuggestions';
import { stringStatic } from '@tests/vitest/fixtures/propSources';

import {
  combineCanHoldTransformPills,
  combineChainInputName,
  combineHasContent,
  combineInputCount,
  combineMaxParts,
  combinePartsText,
  combinePartsToInputs,
  combineSourceToParts,
  combineTextCandidates,
  combineTransformPillSteps,
  createStep,
  escapeCombinePatternText,
  insertCombinePart,
  isChainComplete,
  isStepComplete,
  normalizeChainSteps,
  optimisticCombineValue,
  parseCombinePattern,
  previewErrorLocation,
  previousPillName,
  sourceToSteps,
  stepsToSource,
  transformPillLabel,
  transformPillName,
  withCombineParts,
} from '@/components/form/components/drupal/adapterSource';

import combinePatternFixture from '../../../../../tests/fixtures/prop-adapters/combine-pattern.json';

import type {
  AdapterStep,
  CombinePart,
} from '@/components/form/components/drupal/adapterSource';

describe('a transform pill', () => {
  const textStatic = (value: string) => ({ ...stringStatic, value });
  const wrapped = (prefix: string) => ({
    sourceType: 'adapter:wrap',
    adapterInputs: {
      value: titleCandidate.source,
      prefix: { ...stringStatic, value: prefix },
    },
  });
  // The step "Wrap" as the panel creates and fills it.
  const wrapStep = (prefix: string): AdapterStep => {
    const step = createStep(wrapSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: titleCandidate.id,
      source: titleCandidate.source,
    };
    step.bindings.prefix = { mode: 'literal', enabled: true, value: prefix };
    return step;
  };
  const pill = (step: AdapterStep, slot?: number): CombinePart =>
    slot === undefined
      ? { kind: 'transform', step }
      : { kind: 'transform', step, slot };
  const text = (value: string): CombinePart => ({ kind: 'text', text: value });
  // Compose text as a later step, with these parts.
  const composed = (parts: CombinePart[]): AdapterStep => ({
    ...createStep(combineSuggestion),
    parts,
  });
  const combineSource = (adapterInputs: Record<string, unknown>) => ({
    sourceType: 'adapter:combine',
    adapterInputs,
  });
  const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
  const suggestions = [...allSuggestions, fallbackSuggestion];

  it('is held by a step of the list that has a previous step', () => {
    expect(combineCanHoldTransformPills(1)).toBe(true);
    expect(combineCanHoldTransformPills(2)).toBe(true);
    // The first step: the chain link rule would read the transform pill
    // with the lowest number as the previous step.
    expect(combineCanHoldTransformPills(0)).toBe(false);
    // A Compose text that is the transform of a branch or of a pill.
    expect(combineCanHoldTransformPills(1, true)).toBe(false);
  });

  it('is written into a text input and read back as it was built', () => {
    // "Posted (previous step) · Apply by (a transform of its own)".
    const steps = [
      wrapStep('a'),
      composed([
        text('Posted '),
        { kind: 'previous' },
        text(' · Apply by '),
        pill(wrapStep('b')),
      ]),
    ];
    expect(isChainComplete(steps)).toBe(true);
    const stored = combineSource({
      pattern: textStatic('Posted {1} · Apply by {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // The text input with the lowest number that holds a transform is the
    // previous step. The other one is the transform pill: it is read like a
    // first step.
    const read = sourceToSteps(stored, suggestions)!;
    expect(read.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    expect(read[1].parts).toEqual([
      text('Posted '),
      { kind: 'previous', slot: 1 },
      text(' · Apply by '),
      pill(wrapStep('b'), 2),
    ]);
    expect(combineTransformPillSteps(read[1].parts!)).toEqual([wrapStep('b')]);
    expect(isChainComplete(read)).toBe(true);
    expect(JSON.stringify(stepsToSource(read))).toBe(JSON.stringify(stored));
  });

  it('is named by a preview error', () => {
    // "Posted (previous step) · Apply by (a transform) or (a transform)".
    const steps = [
      wrapStep('a'),
      composed([
        text('Posted '),
        { kind: 'previous' },
        text(' · Apply by '),
        pill(wrapStep('b')),
        text(' or '),
        pill(wrapStep('c')),
      ]),
    ];
    expect(JSON.stringify(stepsToSource(steps)?.adapterInputs.text_3)).toBe(
      JSON.stringify(wrapped('c')),
    );
    // Two pills of the same transform are told apart by their number.
    expect(
      previewErrorLocation(steps, ['combine', 'text_3', 'wrap', 'prefix']),
    ).toBe('Step 2 (Combine), pill “Wrap: Title (2)”');
    expect(
      previewErrorLocation(steps, ['combine', 'text_2', 'wrap', 'prefix']),
    ).toBe('Step 2 (Combine), pill “Wrap: Title (1)”');
    // The pill of the previous step is that step.
    expect(
      previewErrorLocation(steps, ['combine', 'text_1', 'wrap', 'prefix']),
    ).toBe('Step 1 (Wrap)');
    // The step itself: the pattern.
    expect(previewErrorLocation(steps, ['combine', 'pattern'])).toBe(
      'Step 2 (Combine)',
    );
  });

  it('gets a higher number than the previous step, wherever the pills are in the text', () => {
    // Two transform pills before the pill of the previous step. The chain
    // link rule reads the nested transform with the lowest number as the
    // previous step, so that pill is `text_1`.
    const steps = [
      wrapStep('a'),
      composed([
        pill(wrapStep('b')),
        text(', '),
        pill(wrapStep('c')),
        text(' and '),
        { kind: 'previous' },
      ]),
    ];
    const stored = combineSource({
      pattern: textStatic('{2}, {3} and {1}'),
      text_2: wrapped('b'),
      text_3: wrapped('c'),
      text_1: wrapped('a'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
    const read = sourceToSteps(stored, suggestions)!;
    expect(read).toHaveLength(2);
    expect(read[0]).toEqual(wrapStep('a'));
    expect(read[1].parts).toEqual([
      pill(wrapStep('b'), 2),
      text(', '),
      pill(wrapStep('c'), 3),
      text(' and '),
      { kind: 'previous', slot: 1 },
    ]);
    expect(JSON.stringify(stepsToSource(read))).toBe(JSON.stringify(stored));

    // The pill of the previous step was removed and inserted again, so it
    // has no number, and the lowest free one is above that of a transform
    // pill: the two trade numbers. A field keeps its number.
    const titlePill: CombinePart = {
      kind: 'field',
      label: 'Title',
      source: titleCandidate.source,
      candidateId: titleCandidate.id,
      slot: 1,
    };
    const moved = [
      wrapStep('a'),
      composed([titlePill, pill(wrapStep('b'), 2), { kind: 'previous' }]),
    ];
    const written = stepsToSource(moved)!;
    expect(written.adapterInputs).toEqual({
      pattern: textStatic('{1}{3}{2}'),
      text_1: titleCandidate.source,
      text_3: wrapped('b'),
      text_2: wrapped('a'),
    });
    const reread = sourceToSteps(written, suggestions)!;
    expect(reread[0]).toEqual(wrapStep('a'));
    expect(reread[1].parts).toEqual([
      titlePill,
      pill(wrapStep('b'), 3),
      { kind: 'previous', slot: 2 },
    ]);
  });

  it('is added to a stored step with a gap without moving the previous step', () => {
    // A stored text with a gap below the pill of the previous step.
    const stored = combineSource({
      pattern: textStatic('{1} {3}'),
      text_1: titleCandidate.source,
      text_3: wrapped('a'),
    });
    const read = sourceToSteps(stored, suggestions)!;
    expect(read[1].parts).toEqual([
      expect.objectContaining({ kind: 'field', slot: 1 }),
      text(' '),
      { kind: 'previous', slot: 3 },
    ]);
    // A new transform pill gets the lowest free number above that of the
    // previous step: no pill trades its number.
    const added = [
      read[0],
      { ...read[1], parts: [...read[1].parts!, pill(wrapStep('b'))] },
    ];
    expect(stepsToSource(added)?.adapterInputs).toEqual({
      pattern: textStatic('{1} {3}{4}'),
      text_1: titleCandidate.source,
      text_3: wrapped('a'),
      text_4: wrapped('b'),
    });

    // No number above that of the previous step is free: the new pill takes
    // a lower one, and trades it with the previous step.
    const top = combineSource({
      pattern: textStatic('{1} {10}'),
      text_1: titleCandidate.source,
      text_10: wrapped('a'),
    });
    const readTop = sourceToSteps(top, suggestions)!;
    const addedTop = [
      readTop[0],
      { ...readTop[1], parts: [...readTop[1].parts!, pill(wrapStep('b'))] },
    ];
    expect(stepsToSource(addedTop)?.adapterInputs).toEqual({
      pattern: textStatic('{1} {2}{10}'),
      text_1: titleCandidate.source,
      text_2: wrapped('a'),
      text_10: wrapped('b'),
    });
  });

  it('keeps its number when the pill of the previous step is removed and inserted again', () => {
    const stored = combineSource({
      pattern: textStatic('{1} {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    const [first, step] = sourceToSteps(stored, suggestions)!;
    // The author removes the pill of the previous step, inserts a field, and
    // inserts the pill of the previous step again.
    const removed = withCombineParts(
      step,
      step.parts!.filter((part) => part.kind !== 'previous'),
    );
    expect(isChainComplete([first, removed])).toBe(false);
    const titlePill: CombinePart = {
      kind: 'field',
      label: 'Title',
      source: titleCandidate.source,
      candidateId: titleCandidate.id,
    };
    const withField = withCombineParts(removed, [...removed.parts!, titlePill]);
    const inserted = withCombineParts(withField, [
      ...withField.parts!,
      { kind: 'previous' },
    ]);
    expect(inserted.parts).toContainEqual({ kind: 'previous', slot: 1 });
    expect(stepsToSource([first, inserted])?.adapterInputs).toEqual({
      pattern: textStatic(' {2}{3}{1}'),
      text_2: wrapped('b'),
      text_3: titleCandidate.source,
      text_1: wrapped('a'),
    });
    // So does a step that is moved to the first place and back.
    const [moved] = normalizeChainSteps([step]);
    const [, back] = normalizeChainSteps([first, moved]);
    expect(back.parts).toContainEqual({ kind: 'previous', slot: 1 });
    expect(JSON.stringify(stepsToSource([first, back]))).toBe(
      JSON.stringify(stored),
    );
  });

  it('holds any transform that is offered, with its own editor', () => {
    const mapping = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: altCandidate.source,
        case_1: { ...stringStatic, value: 'blue' },
        output_1: { ...stringStatic, value: 'sky' },
      },
    };
    const inner = combineSource({
      pattern: textStatic(' · by {1}'),
      text_1: altCandidate.source,
    });
    const stored = combineSource({
      pattern: textStatic('{1}{2}{3}'),
      text_1: wrapped('a'),
      text_2: mapping,
      text_3: inner,
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    const [mappingPill, combinePill] = combineTransformPillSteps(
      steps[1].parts!,
    );
    expect(mappingPill.rows).toEqual([
      { slot: 1, key: 'blue', value: 'sky', originalValue: 'sky' },
    ]);
    expect(mappingPill.bindings.value.candidateId).toBe(altCandidate.id);
    // A Compose text in a pill holds its text with the field: when the
    // field is empty, so is the pill. It has no previous step.
    expect(combinePill.parts).toEqual([
      text(' · by '),
      {
        kind: 'field',
        label: 'Alternative text',
        source: altCandidate.source,
        candidateId: altCandidate.id,
        slot: 1,
      },
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
  });

  it('shows the same transform twice as two pills, and stores it once', () => {
    const stored = combineSource({
      pattern: textStatic('{2}{1} – {2}'),
      text_2: wrapped('b'),
      text_1: wrapped('a'),
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps[1].parts).toEqual([
      pill(wrapStep('b'), 2),
      { kind: 'previous', slot: 1 },
      text(' – '),
      pill(wrapStep('b'), 2),
    ]);
    expect(combineInputCount(steps[1].parts!)).toBe(2);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));
    // Each pill is edited by itself. Once they differ, the second one gets
    // a number of its own.
    const parts = [...steps[1].parts!];
    parts[3] = pill(wrapStep('c'), 2);
    expect(combineInputCount(parts)).toBe(3);
    expect(
      stepsToSource([steps[0], { ...steps[1], parts }])?.adapterInputs,
    ).toEqual({
      pattern: textStatic('{2}{1} – {3}'),
      text_2: wrapped('b'),
      text_1: wrapped('a'),
      text_3: wrapped('c'),
    });
  });

  it('is one level deep, and what the panel cannot show is kept as it is stored', () => {
    // A transform that is not offered for the prop, and a Compose text in a
    // pill that holds a transform itself.
    const deep = combineSource({
      pattern: textStatic('{1}!'),
      text_1: wrapped('c'),
    });
    const stored = combineSource({
      pattern: textStatic('{1}{2}{3}'),
      text_1: wrapped('a'),
      text_2: unknown,
      text_3: deep,
    });
    const steps = sourceToSteps(stored, suggestions)!;
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    const [, kept, shown] = steps[1].parts!;
    expect(kept).toEqual({
      kind: 'field',
      label: 'Field',
      source: unknown,
      candidateId: undefined,
      slot: 2,
    });
    // The transform inside the pill is not a transform pill itself, and is
    // not read as a previous step: it is a pill that is kept as it is.
    expect(shown.kind === 'transform' && shown.step.parts).toEqual([
      {
        kind: 'field',
        label: 'Field',
        source: wrapped('c'),
        candidateId: undefined,
        slot: 1,
      },
      text('!'),
    ]);
    expect(isChainComplete(steps)).toBe(true);
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // A first step has no previous step: the list ends at a transform that
    // the panel cannot show, and no transform in a later text input is read
    // as a transform pill.
    const first = combineSource({
      pattern: textStatic('{1}{2}'),
      text_1: unknown,
      text_2: wrapped('b'),
    });
    const firstSteps = sourceToSteps(first, suggestions)!;
    expect(firstSteps).toHaveLength(1);
    expect(firstSteps[0].parts?.map((part) => part.kind)).toEqual([
      'field',
      'field',
    ]);
    expect(JSON.stringify(stepsToSource(firstSteps))).toBe(
      JSON.stringify(first),
    );
  });

  it('must be complete, and in a step that has a previous step', () => {
    const withPill = (step: AdapterStep) =>
      composed([{ kind: 'previous' }, text(' / '), pill(step)]);
    // An incomplete transform in a pill: its primary input is not bound.
    expect(
      isChainComplete([wrapStep('a'), withPill(createStep(wrapSuggestion))]),
    ).toBe(false);
    const step = withPill(wrapStep('b'));
    expect(isChainComplete([wrapStep('a'), step])).toBe(true);

    // The step became the first one: it loses the pill of the previous
    // step, and its transform pill would be read as the previous step.
    const [first] = normalizeChainSteps([step]);
    expect(first.parts).toEqual([text(' / '), pill(wrapStep('b'))]);
    expect(isChainComplete([first])).toBe(false);
    // As a later step again it gets the pill of the previous step back.
    expect(isChainComplete(normalizeChainSteps([wrapStep('a'), first]))).toBe(
      true,
    );
    // The pill of the previous step was removed to move it.
    expect(
      isChainComplete([wrapStep('a'), composed([pill(wrapStep('b'))])]),
    ).toBe(false);

    // A Compose text in a branch or in a pill holds no transform pill.
    const condition: AdapterStep = {
      ...buildEqualsStep(),
      chainInput: 'value',
    };
    condition.bindings.else = {
      mode: 'transform',
      enabled: true,
      nested: composed([text('By '), pill(wrapStep('c'))]),
    };
    expect(isChainComplete([wrapStep('a'), condition])).toBe(false);
    expect(
      isChainComplete([
        wrapStep('a'),
        withPill(composed([text('By '), pill(wrapStep('c'))])),
      ]),
    ).toBe(false);
  });

  it('counts as one of the ten text inputs', () => {
    const fields = Array.from({ length: 8 }, (_, index): CombinePart => ({
      kind: 'field',
      label: `Field ${index}`,
      source: {
        sourceType: 'entity-field',
        expression: `ℹ︎␜entity:node:article␝field_${index}␞␟value`,
      },
    }));
    const parts: CombinePart[] = [
      ...fields,
      { kind: 'previous' },
      pill(wrapStep('b')),
    ];
    expect(combineInputCount(parts)).toBe(10);
    expect(isChainComplete([wrapStep('a'), composed(parts)])).toBe(true);
    // An eleventh pill would not be written.
    const tooMany = [...parts, pill(wrapStep('c'))];
    expect(combineInputCount(tooMany)).toBe(11);
    expect(isChainComplete([wrapStep('a'), composed(tooMany)])).toBe(false);
    // An adapter that declares fewer text inputs holds fewer pills.
    const threeTexts = {
      ...createStep(combineSuggestion),
      adapter: {
        ...combineSuggestion.adapter,
        inputs: combineSuggestion.adapter.inputs.filter(
          (slot) => !/^text_([4-9]|10)$/.test(slot.name),
        ),
      },
    };
    expect(combineMaxParts(threeTexts.adapter.inputs)).toBe(3);
    expect(
      isChainComplete([
        wrapStep('a'),
        { ...threeTexts, parts: [...fields.slice(0, 2), { kind: 'previous' }] },
      ]),
    ).toBe(true);
    expect(
      isChainComplete([
        wrapStep('a'),
        { ...threeTexts, parts: [...fields.slice(0, 3), { kind: 'previous' }] },
      ]),
    ).toBe(false);
  });

  it('is labelled by its transform and the field it reads', () => {
    expect(transformPillLabel(createStep(wrapSuggestion))).toBe('Wrap');
    expect(transformPillLabel(wrapStep('b'))).toBe('Wrap: Title');
    // The last segment of the path of the field.
    const step = createStep(wrapSuggestion);
    step.bindings.value = {
      mode: 'field',
      enabled: true,
      candidateId: altCandidate.id,
      source: altCandidate.source,
    };
    expect(transformPillLabel(step)).toBe('Wrap: Alternative text');
    // A Compose text has no single field.
    expect(transformPillLabel(composed([text('By ')]))).toBe('Combine');
  });

  it('is named apart from the previous step and from a pill of the same transform', () => {
    const parts: CombinePart[] = [
      { kind: 'previous' },
      text(' – '),
      pill(createStep(wrapSuggestion)),
      text(' / '),
      pill(wrapStep('b')),
      pill(createStep(wrapSuggestion)),
    ];
    // Two pills with the same label are numbered in the order of the text.
    // A pill with a label of its own needs no number.
    expect(transformPillName(parts, 2)).toBe('Wrap (1)');
    expect(transformPillName(parts, 4)).toBe('Wrap: Title');
    expect(transformPillName(parts, 5)).toBe('Wrap (2)');
    expect(transformPillName([pill(createStep(wrapSuggestion))], 0)).toBe(
      'Wrap',
    );
    expect(transformPillName(parts, 1)).toBe('');
    // The previous step can be the same transform.
    expect(previousPillName('Wrap')).toBe('Wrap (previous step)');
  });

  it('reads in the composed text by its name in brackets', () => {
    const parts: CombinePart[] = [
      { kind: 'previous' },
      text(' – '),
      pill(createStep(wrapSuggestion)),
      text(' / '),
      pill(wrapStep('b')),
      { kind: 'field', label: 'Sponsor', source: stringStatic },
      text('.'),
    ];
    expect(combinePartsText(parts, 'Wrap')).toBe(
      '[Wrap (previous step)] – [Wrap] / [Wrap: Title][Sponsor].',
    );
    expect(combinePartsText(parts)).toMatch(/^\[Previous step\] – /);
    expect(combinePartsText([text('')])).toBe('');
  });
});

describe('combine pill editor helpers', () => {
  const combineSlots = combineSuggestion.adapter.inputs;
  // For a required prop text_1 only offers the fields that are never empty,
  // while the later slots (and so the pill editor) also offer the other ones.
  const requiredPropSlots = [
    makeSlot('text_1', true, { requiredCandidatesOnly: true }),
    ...Array.from({ length: 9 }, (_, index) =>
      makeSlot(`text_${index + 2}`, false),
    ),
    makeSlot('separator', false, { candidates: [] }),
    makeSlot('pattern', false, { candidates: [] }),
  ];
  const textStatic = (value: string) => ({ ...stringStatic, value });
  const titlePill: CombinePart = {
    kind: 'field',
    label: 'Title',
    source: titleCandidate.source,
    candidateId: titleCandidate.id,
  };
  const altPill: CombinePart = {
    kind: 'field',
    label: 'Alternative text',
    source: altCandidate.source,
    candidateId: altCandidate.id,
  };
  // A pill of a field of its own, matching no candidate.
  const fieldSource = (name: string) => ({
    sourceType: 'entity-field',
    expression: `ℹ︎␜entity:node:article␝${name}␞␟value`,
  });
  const fieldPill = (
    name: string,
  ): Extract<CombinePart, { kind: 'field' }> => ({
    kind: 'field',
    label: name,
    source: fieldSource(name),
  });
  const inputNames = (inputs: Record<string, unknown>) => Object.keys(inputs);

  describe('inserting a pill', () => {
    it('inserts a pill where the caret was in the text', () => {
      const text = (value: string): CombinePart => ({
        kind: 'text',
        text: value,
      });
      const parts = [text('From '), titlePill, text(' to ')];
      // In the middle of a text run, in place of the selection: the run is
      // split.
      expect(
        insertCombinePart(parts, altPill, { index: 2, start: 1, end: 3 }),
      ).toEqual({
        parts: [text('From '), titlePill, text(' '), altPill, text(' ')],
        textIndex: 4,
      });
      // Without a caret, at the end, followed by a text run.
      expect(insertCombinePart(parts, altPill, null)).toEqual({
        parts: [...parts, altPill, text('')],
        textIndex: 4,
      });
      // A caret that is not in a text run any more.
      expect(
        insertCombinePart(parts, altPill, { index: 1, start: 0, end: 0 }),
      ).toEqual({ parts: [...parts, altPill, text('')], textIndex: 4 });
      // A caret beyond the text of its run is at its end.
      expect(
        insertCombinePart([text('By')], altPill, {
          index: 0,
          start: 5,
          end: 9,
        }),
      ).toEqual({ parts: [text('By'), altPill, text('')], textIndex: 2 });
    });
  });

  describe('the pattern', () => {
    it('doubles the braces of literal text', () => {
      expect(escapeCombinePatternText('From $ {now}')).toBe('From $ {{now}}');
      expect(escapeCombinePatternText('}{1}')).toBe('}}{{1}}');
      expect(escapeCombinePatternText('No braces')).toBe('No braces');
    });

    it('splits a pattern into text and placeholder numbers', () => {
      expect(parseCombinePattern('From {1} per {10}')).toEqual([
        'From ',
        1,
        ' per ',
        10,
      ]);
      expect(parseCombinePattern('{2}{1}')).toEqual([2, 1]);
      expect(parseCombinePattern('')).toEqual([]);
      expect(parseCombinePattern('Zürich · €')).toEqual(['Zürich · €']);
    });

    it('reads doubled braces as literal braces, from left to right', () => {
      expect(parseCombinePattern('{{1}}')).toEqual(['{1}']);
      expect(parseCombinePattern('{{{1}}}')).toEqual(['{', 1, '}']);
      expect(parseCombinePattern('{1}}}')).toEqual([1, '}']);
      expect(parseCombinePattern('}}{{')).toEqual(['}{']);
    });

    // The cases that the server checks too: the two readers of a pattern
    // cannot drift apart. The server rejects a single brace, which the editor
    // never writes.
    // @see tests/fixtures/prop-adapters/combine-pattern.json
    // @see \Drupal\Tests\canvas\Kernel\Plugin\Adapter\Phase1AdapterPluginsTest::testCombinePattern()
    it.each(
      combinePatternFixture.cases.flatMap(({ pattern, segments }) =>
        segments === undefined ? [] : [{ pattern, segments }],
      ),
    )('reads $pattern as the server does', ({ pattern, segments }) => {
      expect(parseCombinePattern(pattern)).toEqual(segments);
      // Written back from its parts, it reads the same.
      expect(
        parseCombinePattern(
          segments
            .map((segment) =>
              typeof segment === 'number'
                ? `{${segment}}`
                : escapeCombinePatternText(segment),
            )
            .join(''),
        ),
      ).toEqual(segments);
    });

    it('reads back any text it escaped', () => {
      ['{', '}', '{1}', '{{1}}', '}{', 'a{b}c{{d}}', '{10}{0}{}'].forEach(
        (text) => {
          expect(parseCombinePattern(escapeCombinePatternText(text))).toEqual([
            text,
          ]);
        },
      );
    });

    describe('the value of a pattern whose literal text changed', () => {
      const compose = (pattern: string, text_1: unknown = 'sponsor') => ({
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: { ...stringStatic, value: pattern },
          text_1,
          text_2: 'deck',
        },
      });

      it.each([
        [
          'Paid for by {1}',
          'Paid for by Acme',
          'Paid for by {1}.',
          'Paid for by Acme.',
        ],
        ['{1} · {2}', 'Acme · Big news', '{2} ({1})', 'Big news (Acme)'],
        ['{1}, again {1}', 'Acme, again Acme', '{1}!', 'Acme!'],
        ['{{{1}}}', '{Acme}', '[{1}]', '[Acme]'],
        ['a.b {1} $1', 'a.b x $1', '{1}', 'x'],
        // An empty pill leaves nothing behind, and nothing but empty pills
        // is no value.
        ['By {1}, {2}', 'By Acme, ', '{2} by {1}', ' by Acme'],
        ['By {1}{2}', 'By ', '{1}{2}', null],
      ])(
        '%j evaluated to %j: %j evaluates to %j',
        (before, value, after, expected) => {
          expect(
            optimisticCombineValue(compose(before), value, compose(after)),
          ).toBe(expected);
        },
      );

      it('is not known when it is not certain', () => {
        // The literal text splits the value in more than one way.
        expect(
          optimisticCombineValue(
            compose('{1} · {2}'),
            'a · b · c',
            compose('{1} - {2}'),
          ),
        ).toBeUndefined();
        // Adjacent pills: "{1}{2}" splits "Acme" in more than one way.
        expect(
          optimisticCombineValue(
            compose('By {1}{2}'),
            'By Acme',
            compose('{2} by {1}'),
          ),
        ).toBeUndefined();
        // Another pill.
        expect(
          optimisticCombineValue(
            compose('{1}'),
            'Acme',
            compose('{1}', 'author'),
          ),
        ).toBeUndefined();
        // No value to split, a value that the pattern did not make, or not
        // a Compose text.
        expect(
          optimisticCombineValue(compose('{1}'), null, compose('{1}.')),
        ).toBeUndefined();
        expect(
          optimisticCombineValue(compose('By {1}'), 'Acme', compose('{1}')),
        ).toBeUndefined();
        expect(
          optimisticCombineValue(
            { ...compose('{1}'), sourceType: 'adapter:wrap' },
            'Acme',
            compose('{1}.'),
          ),
        ).toBeUndefined();
      });
    });

    it('keeps what is not a placeholder as text', () => {
      // The server rejects these: a stored pattern does not have them.
      expect(parseCombinePattern('{0} {11} {a} { 1 }')).toEqual([
        '{0} {11} {a} { 1 }',
      ]);
    });
  });

  describe('combinePartsToInputs', () => {
    it('writes text plus one pill and ignores the empty trailing run', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Hello ' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs).toEqual({
        pattern: textStatic('Hello {1}'),
        text_1: titleCandidate.source,
      });
      // No separator: the pattern holds the text between the parts.
      expect(inputNames(inputs)).toEqual(['pattern', 'text_1']);
    });

    it('numbers new pills in the order in which they appear', () => {
      const parts: CombinePart[] = [
        titlePill,
        { kind: 'text', text: ' and ' },
        altPill,
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs).toEqual({
        pattern: textStatic('{1} and {2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
      expect(inputNames(inputs)).toEqual(['pattern', 'text_1', 'text_2']);
    });

    it('keeps leading and trailing text runs', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'A' },
        titlePill,
        { kind: 'text', text: 'B' },
      ];
      expect(combinePartsToInputs(parts, combineSlots).pattern).toEqual(
        textStatic('A{1}B'),
      );
    });

    it('doubles the braces of the text runs', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Save {now} on ' },
        titlePill,
        { kind: 'text', text: ' {1}' },
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(inputs.pattern).toEqual(textStatic('Save {{now}} on {1} {{1}}'));
      // And reads them back as typed.
      expect(
        combineSourceToParts(
          { sourceType: 'adapter:combine', adapterInputs: inputs },
          combineSlots,
        ),
      ).toEqual([
        { kind: 'text', text: 'Save {now} on ' },
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ' {1}' },
      ]);
    });

    it('writes a pill without any text', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: '' },
        titlePill,
        { kind: 'text', text: '' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}'),
        text_1: titleCandidate.source,
      });
    });

    it('writes text without any pill as the literal of text_1', () => {
      // `text_1` is required, and a pattern needs an input to refer to. The
      // text is not a pattern there: its braces stay as they are.
      const parts: CombinePart[] = [
        { kind: 'text', text: 'All {sizes}' },
        { kind: 'text', text: '!' },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}'),
        text_1: textStatic('All {sizes}!'),
      });
      // Nothing at all is nothing to write.
      expect(
        combinePartsToInputs([{ kind: 'text', text: '' }], combineSlots),
      ).toEqual({});
    });

    it('stores a field that is used twice once', () => {
      const parts: CombinePart[] = [
        titlePill,
        { kind: 'text', text: ' = ' },
        titlePill,
        altPill,
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1} = {1}{2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
    });

    it('caps the pills at text_1…text_10', () => {
      const parts: CombinePart[] = Array.from({ length: 12 }, (_, index) =>
        fieldPill(`field_${index + 1}`),
      );
      const inputs = combinePartsToInputs(parts, combineSlots);
      expect(
        inputNames(inputs).filter((key) => key.startsWith('text_')),
      ).toHaveLength(10);
      expect(inputs.text_10).toEqual(fieldSource('field_10'));
      expect(inputs.text_11).toBeUndefined();
      // The pattern refers to the pills that are written only.
      expect(inputs.pattern.value).toBe('{1}{2}{3}{4}{5}{6}{7}{8}{9}{10}');
    });

    it('caps the pills at the text inputs that the adapter declares', () => {
      // Two text inputs: no pill is written to an input that the adapter
      // does not have.
      const twoTexts = requiredPropSlots.filter(
        (slot) => !/^text_([3-9]|10)$/.test(slot.name),
      );
      expect(combineMaxParts(requiredPropSlots)).toBe(10);
      expect(combineMaxParts(twoTexts)).toBe(2);
      const inputs = combinePartsToInputs(
        [titlePill, fieldPill('field_a'), fieldPill('field_b')],
        twoTexts,
      );
      expect(inputNames(inputs)).toEqual(['pattern', 'text_1', 'text_2']);
      expect(inputs.pattern.value).toBe('{1}{2}');
      // A stored number above them is not kept.
      expect(
        combinePartsToInputs(
          [titlePill, { ...fieldPill('field_a'), slot: 5 }],
          twoTexts,
        ),
      ).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: fieldSource('field_a'),
      });
    });

    it('keeps the number of a pill that was read from a stored source', () => {
      // `{3} {1}` was stored; a pill is added at the end.
      const parts: CombinePart[] = [
        { ...altPill, slot: 3 },
        { kind: 'text', text: ' ' },
        { ...titlePill, slot: 1 },
        fieldPill('field_new'),
      ];
      const inputs = combinePartsToInputs(parts, combineSlots);
      // The new pill gets the lowest free number.
      expect(inputs).toEqual({
        pattern: textStatic('{3} {1}{2}'),
        text_3: altCandidate.source,
        text_1: titleCandidate.source,
        text_2: fieldSource('field_new'),
      });
      // The inputs are written in the order in which the pills appear.
      expect(inputNames(inputs)).toEqual([
        'pattern',
        'text_3',
        'text_1',
        'text_2',
      ]);
      // Removing a pill does not renumber the others.
      expect(combinePartsToInputs(parts.slice(2), combineSlots)).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: fieldSource('field_new'),
      });
    });

    it('moves the first pill to text_1 when its pill was removed', () => {
      // `{1}, {3}, {2}` was stored; the pill of the required text_1 is
      // removed. The other pill keeps its number.
      const parts: CombinePart[] = [
        { ...altPill, slot: 3 },
        { kind: 'text', text: ', ' },
        { ...fieldPill('field_other'), slot: 2 },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}, {2}'),
        text_1: altCandidate.source,
        text_2: fieldSource('field_other'),
      });
    });

    it('gives two stored pills that claim one number different numbers', () => {
      const parts: CombinePart[] = [
        { ...titlePill, slot: 1 },
        { ...altPill, slot: 1 },
      ];
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: altCandidate.source,
      });
    });

    it('puts a pill that is never empty in text_1 for a required prop', () => {
      // The server evaluates text_1 as a required input: an optional field
      // there fails for an entity that has no value for it.
      const optionalFirst: CombinePart[] = [
        altPill,
        { kind: 'text', text: ' – ' },
        titlePill,
      ];
      const inputs = combinePartsToInputs(optionalFirst, requiredPropSlots);
      expect(inputs).toEqual({
        pattern: textStatic('{2} – {1}'),
        text_2: altCandidate.source,
        text_1: titleCandidate.source,
      });
      expect(inputNames(inputs)).toEqual(['pattern', 'text_2', 'text_1']);
      // Also when a stored source has the optional field in text_1: the two
      // pills trade their numbers.
      expect(
        combinePartsToInputs(
          [
            { ...altPill, slot: 1 },
            { kind: 'text', text: ' – ' },
            { ...titlePill, slot: 4 },
          ],
          requiredPropSlots,
        ),
      ).toEqual({
        pattern: textStatic('{4} – {1}'),
        text_4: altCandidate.source,
        text_1: titleCandidate.source,
      });
      // The value of an optional prop may be empty, so every pill is as good
      // as another: the pills keep the order in which they appear.
      expect(combinePartsToInputs(optionalFirst, combineSlots)).toEqual({
        pattern: textStatic('{1} – {2}'),
        text_1: altCandidate.source,
        text_2: titleCandidate.source,
      });
      // Optional fields only (a step that follows handles the empty value):
      // the first pill is the one of text_1.
      expect(
        combinePartsToInputs(
          [{ kind: 'text', text: 'Photo: ' }, altPill],
          requiredPropSlots,
        ),
      ).toEqual({
        pattern: textStatic('Photo: {1}'),
        text_1: altCandidate.source,
      });
    });

    it('places the previous source at its part position when chained', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        pattern: textStatic('on {1}!'),
        text_1: previous,
      });
      // The previous step always has a value: for a required prop it is the
      // pill of text_1, wherever it is placed.
      expect(
        combinePartsToInputs(
          [altPill, { kind: 'text', text: ' on ' }, { kind: 'previous' }],
          requiredPropSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{2} on {1}'),
        text_2: altCandidate.source,
        text_1: previous,
      });
    });

    it('numbers the previous step before any other nested transform', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      // A transform in a pill that was stored outside the editor: the panel
      // keeps it as it is, with its number.
      const other = { sourceType: 'adapter:wrap', adapterInputs: {} };
      const kept: CombinePart = {
        kind: 'field',
        label: 'Field',
        source: other,
        slot: 1,
      };
      // The pill of the previous step was removed and inserted again, so it
      // has no number. The lowest free one is 2, but the nested transform
      // with the lowest number is read as the previous step: the two pills
      // trade numbers.
      const written = combinePartsToInputs(
        [kept, { kind: 'text', text: ' / ' }, { kind: 'previous' }],
        combineSlots,
        previous,
      );
      expect(written).toEqual({
        pattern: textStatic('{2} / {1}'),
        text_2: other,
        text_1: previous,
      });
      expect(
        combineChainInputName({
          sourceType: 'adapter:combine',
          adapterInputs: written,
        }),
      ).toBe('text_1');
      // Numbers that already are in that order stay.
      expect(
        combinePartsToInputs(
          [
            { ...titlePill, slot: 1 },
            { ...kept, slot: 4 },
            { kind: 'previous', slot: 2 },
          ],
          combineSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{1}{4}{2}'),
        text_1: titleCandidate.source,
        text_4: other,
        text_2: previous,
      });
      // A field has no part in this: it keeps the lower number.
      expect(
        combinePartsToInputs(
          [{ ...titlePill, slot: 1 }, { kind: 'previous' }],
          combineSlots,
          previous,
        ),
      ).toEqual({
        pattern: textStatic('{1}{2}'),
        text_1: titleCandidate.source,
        text_2: previous,
      });
    });

    it('falls back to a leading previous source when no part places it', () => {
      const previous = { sourceType: 'adapter:equals', adapterInputs: {} };
      const parts: CombinePart[] = [{ kind: 'text', text: '!' }];
      expect(combinePartsToInputs(parts, combineSlots, previous)).toEqual({
        pattern: textStatic('{1}!'),
        text_1: previous,
      });
    });
  });

  describe('combineChainInputName', () => {
    it('finds the first text input holding a nested adapter source', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{2} on {1}'),
          text_2: titleCandidate.source,
          text_1: { sourceType: 'adapter:equals', adapterInputs: {} },
        },
      };
      expect(combineChainInputName(source)).toBe('text_1');
    });

    it('finds the one with the lowest number when several hold one', () => {
      // The number decides, not the order in which the inputs are stored or
      // in which the pattern places them.
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{4} {1} {2}'),
          text_4: { sourceType: 'adapter:equals', adapterInputs: {} },
          text_1: titleCandidate.source,
          text_2: { sourceType: 'adapter:wrap', adapterInputs: {} },
        },
      };
      expect(combineChainInputName(source)).toBe('text_2');
      // Also above the ten inputs that Compose text declares.
      expect(
        combineChainInputName({
          sourceType: 'adapter:combine',
          adapterInputs: {
            pattern: textStatic('{12}'),
            text_12: { sourceType: 'adapter:wrap', adapterInputs: {} },
          },
        }),
      ).toBe('text_12');
    });

    it('returns null when no text input holds an adapter source', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: { text_1: textStatic('!') },
      };
      expect(combineChainInputName(source)).toBeNull();
    });
  });

  describe('normalizeChainSteps', () => {
    it('strips the previous pill from a combine step that became first', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'previous' }, { kind: 'text', text: '!' }];
      expect(normalizeChainSteps([step])[0].parts).toEqual([
        { kind: 'text', text: '!' },
      ]);
    });

    it('prepends a previous pill to a combine step that became later', () => {
      const first = createStep(equalsSuggestion);
      const combine = createStep(combineSuggestion);
      combine.parts = [{ kind: 'text', text: '!' }];
      expect(normalizeChainSteps([first, combine])[1].parts).toEqual([
        { kind: 'previous' },
        { kind: 'text', text: '!' },
      ]);
    });
  });

  describe('combineTextCandidates', () => {
    it('unions candidates across all text slots, deduplicated by id', () => {
      // text_1 is restricted (required fields only) while text_2 offers the
      // full set including followed references; the union offers both.
      expect(combineTextCandidates(requiredPropSlots)).toEqual([
        titleCandidate,
        altCandidate,
      ]);
    });
  });

  describe('combineSourceToParts', () => {
    it('reconstructs text runs and pills, resolving pill labels', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('Hello {1}, {{{2}}}'),
          text_1: titleCandidate.source,
          text_2: altCandidate.source,
        },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        { kind: 'text', text: 'Hello ' },
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ', {' },
        { ...altPill, slot: 2 },
        { kind: 'text', text: '}' },
      ]);
    });

    it('shows a field that is used twice as two pills', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('{1} = {1}'),
          text_1: titleCandidate.source,
        },
      };
      const parts = combineSourceToParts(source, combineSlots);
      expect(parts).toEqual([
        { ...titlePill, slot: 1 },
        { kind: 'text', text: ' = ' },
        { ...titlePill, slot: 1 },
      ]);
      expect(combinePartsToInputs(parts, combineSlots)).toEqual(
        source.adapterInputs,
      );
    });

    it('reads a literal in a text input as text', () => {
      // Text without any pill, as the panel writes it.
      expect(
        combineSourceToParts(
          {
            sourceType: 'adapter:combine',
            adapterInputs: {
              pattern: textStatic('{1}'),
              text_1: textStatic('All {sizes}'),
            },
          },
          combineSlots,
        ),
      ).toEqual([{ kind: 'text', text: 'All {sizes}' }]);
      // A source written outside the editor: the literal joins the text
      // around it, and writing the parts folds it into the pattern.
      const parts = combineSourceToParts(
        {
          sourceType: 'adapter:combine',
          adapterInputs: {
            pattern: textStatic('{2}: {1} now'),
            text_1: textStatic('{only}'),
            text_2: titleCandidate.source,
          },
        },
        combineSlots,
      );
      expect(parts).toEqual([
        { ...titlePill, slot: 2 },
        { kind: 'text', text: ': {only} now' },
      ]);
      expect(combinePartsToInputs(parts, combineSlots)).toEqual({
        pattern: textStatic('{1}: {{only}} now'),
        text_1: titleCandidate.source,
      });
    });

    it('shows a generic pill for a source matching no candidate', () => {
      const opaque = { sourceType: 'entity-field', expression: 'unknown' };
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: { pattern: textStatic('{1}'), text_1: opaque },
      };
      expect(combineSourceToParts(source, combineSlots)).toEqual([
        {
          kind: 'field',
          label: 'Field',
          source: opaque,
          candidateId: undefined,
          slot: 1,
        },
      ]);
    });

    it('turns the chain input into a previous part when chained', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('on {2}!'),
          text_1: titleCandidate.source,
          text_2: { sourceType: 'adapter:equals', adapterInputs: {} },
        },
      };
      // The input is the chain link: it is not shown where the pattern does
      // not place it.
      expect(combineSourceToParts(source, combineSlots, 'text_2')).toEqual([
        { kind: 'text', text: 'on ' },
        { kind: 'previous', slot: 2 },
        { kind: 'text', text: '!' },
      ]);
    });

    it('reads a source without a pattern in the order of its inputs', () => {
      const source = {
        sourceType: 'adapter:combine',
        adapterInputs: {
          text_1: textStatic('Hello '),
          text_2: titleCandidate.source,
          text_4: { sourceType: 'adapter:equals', adapterInputs: {} },
          separator: textStatic(''),
        },
      };
      // The pills carry no number: they are numbered anew when written.
      expect(combineSourceToParts(source, combineSlots, 'text_4')).toEqual([
        { kind: 'text', text: 'Hello ' },
        titlePill,
        { kind: 'previous' },
      ]);
      // The separator is text between the parts; without one it is a space.
      expect(
        combineSourceToParts(
          {
            sourceType: 'adapter:combine',
            adapterInputs: {
              text_1: titleCandidate.source,
              text_2: altCandidate.source,
            },
          },
          combineSlots,
        ),
      ).toEqual([titlePill, { kind: 'text', text: ' ' }, altPill]);
    });

    it('round-trips stored → parts → stored', () => {
      const parts: CombinePart[] = [
        { kind: 'text', text: 'Price: ' },
        titlePill,
        { kind: 'text', text: ' {now}' },
        altPill,
      ];
      const stored = combinePartsToInputs(parts, combineSlots);
      const source = { sourceType: 'adapter:combine', adapterInputs: stored };
      const reconstructed = combineSourceToParts(source, combineSlots);
      const written = combinePartsToInputs(reconstructed, combineSlots);
      expect(written).toEqual(stored);
      expect(inputNames(written)).toEqual(inputNames(stored));
    });

    it('writes a stored pattern back as it is', () => {
      // Whatever numbers a source written outside the editor uses.
      const stored = {
        pattern: textStatic('{7}: {{{3}}} {7} {1}'),
        text_7: titleCandidate.source,
        text_3: altCandidate.source,
        text_1: fieldSource('field_first'),
      };
      [stored, { ...stored, pattern: textStatic('{3}{1}{7}') }].forEach(
        (adapterInputs) => {
          const source = { sourceType: 'adapter:combine', adapterInputs };
          expect(
            combinePartsToInputs(
              combineSourceToParts(source, combineSlots),
              combineSlots,
            ),
          ).toEqual(adapterInputs);
        },
      );
    });
  });

  describe('combine completeness', () => {
    it('seeds a fresh combine step with a single empty text part', () => {
      const step = createStep(combineSuggestion);
      expect(step.parts).toEqual([{ kind: 'text', text: '' }]);
    });

    it('is incomplete with no non-empty part and complete once filled', () => {
      const step = createStep(combineSuggestion);
      expect(combineHasContent(step.parts ?? [])).toBe(false);
      expect(isStepComplete(step, 0)).toBe(false);
      expect(isChainComplete([step])).toBe(false);

      step.parts = [{ kind: 'text', text: 'Hi' }];
      expect(combineHasContent(step.parts)).toBe(true);
      expect(isStepComplete(step, 0)).toBe(true);
      expect(isChainComplete([step])).toBe(true);
    });

    it('needs a part that is never empty when the prop is required', () => {
      const step = createStep({
        ...combineSuggestion,
        adapter: catalogAdapter({ id: 'combine', inputs: requiredPropSlots }),
      });
      // Only optional fields: empty for an entity that has none of them.
      step.parts = [altPill, { kind: 'text', text: '' }, altPill];
      expect(isStepComplete(step, 0)).toBe(false);
      // A required field, at any position, is never empty.
      step.parts = [altPill, titlePill];
      expect(isStepComplete(step, 0)).toBe(true);
      // Literal text only decorates the fields: without a value to decorate
      // the composed value is empty.
      step.parts = [altPill, { kind: 'text', text: '!' }];
      expect(isStepComplete(step, 0)).toBe(false);
      step.parts = [{ kind: 'text', text: 'By ' }, titlePill];
      expect(isStepComplete(step, 0)).toBe(true);
      // Text without any field is static content.
      step.parts = [{ kind: 'text', text: '!' }];
      expect(isStepComplete(step, 0)).toBe(true);
      // A step that follows (e.g. a Fallback) handles the empty value.
      step.parts = [altPill];
      expect(isStepComplete(step, 0, false)).toBe(true);
      // A stored source matching no candidate is not known to be one that
      // can be empty.
      step.parts = [{ kind: 'field', label: 'Field', source: altPill.source }];
      expect(isStepComplete(step, 0)).toBe(true);
      // A later chain step holds the previous step's output.
      step.parts = [altPill, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(true);
      // The value of an optional prop may be empty.
      const optionalPropStep = createStep(combineSuggestion);
      optionalPropStep.parts = [altPill];
      expect(isStepComplete(optionalPropStep, 0)).toBe(true);
    });

    it('requires the previous pill in a later chain step', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'text', text: 'on ' }];
      expect(isStepComplete(step, 1)).toBe(false);
      step.parts = [{ kind: 'text', text: 'on ' }, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(true);
    });

    it('counts the inputs that the parts are written to', () => {
      expect(combineInputCount([{ kind: 'text', text: '' }])).toBe(0);
      // Text without any pill is the literal of text_1.
      expect(combineInputCount([{ kind: 'text', text: 'Hi' }])).toBe(1);
      // Text next to pills is stored in the pattern.
      expect(
        combineInputCount([
          { kind: 'text', text: 'By ' },
          titlePill,
          { kind: 'text', text: ', ' },
          altPill,
          { kind: 'previous' },
        ]),
      ).toBe(3);
      // A field that is used twice is stored once.
      expect(combineInputCount([titlePill, altPill, titlePill])).toBe(2);
    });

    it('is incomplete beyond the 10 available slots', () => {
      const step = createStep(combineSuggestion);
      const tenPills = Array.from({ length: 10 }, (_, index) =>
        fieldPill(`field_${index + 1}`),
      );
      // Ten different pills fill every slot. Text runs do not count: they
      // are stored in the pattern.
      step.parts = [
        { kind: 'text', text: 'Re: ' },
        ...tenPills.flatMap((pill): CombinePart[] => [
          pill,
          { kind: 'text', text: ', ' },
        ]),
      ];
      expect(isStepComplete(step, 0)).toBe(true);
      // Nor does a pill that repeats another one.
      step.parts = [...step.parts, tenPills[0]];
      expect(isStepComplete(step, 0)).toBe(true);
      // An 11th pill would be dropped silently when serialized.
      step.parts = [...tenPills, titlePill];
      expect(isStepComplete(step, 0)).toBe(false);
      // In a later chain step the dropped pill could be the chain link.
      step.parts = [...tenPills, { kind: 'previous' }];
      expect(isStepComplete(step, 1)).toBe(false);
    });

    it('serializes a configured combine step through stepsToSource', () => {
      const step = createStep(combineSuggestion);
      step.parts = [{ kind: 'text', text: 'Hello ' }, titlePill];
      expect(stepsToSource([step])).toEqual({
        sourceType: 'adapter:combine',
        adapterInputs: {
          pattern: textStatic('Hello {1}'),
          text_1: titleCandidate.source,
        },
      });
    });

    it('round-trips a chain with a positioned previous pill', () => {
      const combine = createStep(combineSuggestion);
      combine.parts = [
        { kind: 'text', text: 'on ' },
        { kind: 'previous' },
        { kind: 'text', text: '!' },
        titlePill,
      ];
      const source = stepsToSource([buildEqualsStep(), combine]);
      expect(source?.adapterInputs).toEqual({
        pattern: textStatic('on {1}!{2}'),
        text_1: serializedEquals,
        text_2: titleCandidate.source,
      });
      const steps = sourceToSteps(source, allSuggestions);
      expect(steps).toHaveLength(2);
      expect(steps?.[1].parts).toEqual([
        { kind: 'text', text: 'on ' },
        { kind: 'previous', slot: 1 },
        { kind: 'text', text: '!' },
        { ...titlePill, slot: 2 },
      ]);
      expect(stepsToSource(steps!)).toEqual(source);
    });
  });
});
