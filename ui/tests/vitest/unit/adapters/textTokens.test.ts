import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  allSuggestions,
  altCandidate,
  combineSuggestion,
  fallbackSuggestion,
  serializedEquals,
  titleCandidate,
  wrapSuggestion,
} from '@tests/vitest/fixtures/adapterSuggestions';
import { stringStatic } from '@tests/vitest/fixtures/propSources';

import {
  createStep,
  createStepWithPrimaryField,
  isChainComplete,
  sourceToSteps,
  stepMustHaveValue,
  stepsToSource,
  textTokenAnchorIndex,
  textTokensPlainText,
  textTokenStep,
  textTokensToSteps,
  textWithToken,
} from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
} from '@/components/form/components/drupal/adapterSource';

describe('field tokens in a text prop', () => {
  const text = (value: string): CombinePart => ({ kind: 'text', text: value });
  const titlePill = (slot?: number): CombinePart =>
    slot === undefined
      ? {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
        }
      : {
          kind: 'field',
          label: 'Title',
          source: titleCandidate.source,
          candidateId: titleCandidate.id,
          slot,
        };
  // The step "Wrap" as a transform pill holds it.
  const wrapStep = (prefix: string): AdapterStep => {
    const step = createStepWithPrimaryField(wrapSuggestion, titleCandidate);
    step.bindings.prefix = { mode: 'literal', enabled: true, value: prefix };
    return step;
  };
  const wrapped = (prefix: string) => ({
    sourceType: 'adapter:wrap',
    adapterInputs: {
      value: titleCandidate.source,
      prefix: { ...stringStatic, value: prefix },
    },
  });
  const pill = (step: AdapterStep, slot?: number): CombinePart =>
    slot === undefined
      ? { kind: 'transform', step }
      : { kind: 'transform', step, slot };
  const textStep = (parts: CombinePart[]): AdapterStep => ({
    ...createStep(combineSuggestion),
    parts,
  });
  const combineSource = (adapterInputs: Record<string, unknown>) => ({
    sourceType: 'adapter:combine',
    adapterInputs,
  });
  const pattern = (value: string) => ({ ...stringStatic, value });
  const suggestions = [...allSuggestions, fallbackSuggestion];

  it('inserts a token at the caret of a plain text', () => {
    const token = titlePill();
    expect(
      textWithToken(combineSuggestion, 'Paid for by ', null, token).parts,
    ).toEqual([text('Paid for by '), token]);
    expect(
      textWithToken(combineSuggestion, 'By  today', { start: 3, end: 3 }, token)
        .parts,
    ).toEqual([text('By '), token, text(' today')]);
    // A selection is replaced, and no empty text is kept.
    expect(
      textWithToken(combineSuggestion, 'By NAME', { start: 3, end: 7 }, token)
        .parts,
    ).toEqual([text('By '), token]);
    expect(
      textWithToken(combineSuggestion, '', { start: 0, end: 0 }, token).parts,
    ).toEqual([token]);
    // A caret beyond the text is at its end.
    expect(
      textWithToken(combineSuggestion, 'By ', { start: 9, end: 9 }, token)
        .parts,
    ).toEqual([text('By '), token]);
    const step = textWithToken(combineSuggestion, 'Paid for by ', null, token);
    expect(step.adapter.id).toBe('combine');
    expect(stepsToSource(textTokensToSteps(step))).toEqual(
      combineSource({
        pattern: pattern('Paid for by {1}'),
        text_1: titleCandidate.source,
      }),
    );
  });

  it('is a plain text without tokens', () => {
    expect(textTokensPlainText(textStep([text('By '), text('me')]))).toBe(
      'By me',
    );
    expect(textTokensPlainText(textStep([]))).toBe('');
    expect(textTokensPlainText(textStep([text('By '), titlePill()]))).toBe(
      null,
    );
    expect(
      textTokensPlainText(textStep([text('By '), pill(wrapStep('a'))])),
    ).toBe(null);
  });

  it('stores a transform pill as the step before the Compose text', () => {
    // Without a transform pill the text step is the only step.
    const fields = textStep([text('By '), titlePill()]);
    expect(textTokensToSteps(fields)).toEqual([fields]);
    expect(textTokenAnchorIndex(fields.parts!)).toBe(-1);

    // New pills: the first one is the previous step.
    const built = textStep([
      text('From '),
      pill(wrapStep('a')),
      text(' to '),
      pill(wrapStep('b')),
    ]);
    expect(textTokenAnchorIndex(built.parts!)).toBe(1);
    const steps = textTokensToSteps(built);
    expect(steps.map((step) => step.adapter.id)).toEqual(['wrap', 'combine']);
    expect(steps[0]).toEqual(wrapStep('a'));
    expect(steps[1].parts).toEqual([
      text('From '),
      { kind: 'previous' },
      text(' to '),
      pill(wrapStep('b')),
    ]);
    expect(isChainComplete(steps)).toBe(true);
    const stored = combineSource({
      pattern: pattern('From {1} to {2}'),
      text_1: wrapped('a'),
      text_2: wrapped('b'),
    });
    expect(JSON.stringify(stepsToSource(steps))).toBe(JSON.stringify(stored));

    // It opens as it was built, the pills with their numbers. The pill with
    // the lowest number is the previous step, wherever it is in the text.
    const read = textTokenStep(stored, suggestions)!;
    expect(read.parts).toEqual([
      text('From '),
      pill(wrapStep('a'), 1),
      text(' to '),
      pill(wrapStep('b'), 2),
    ]);
    const swapped = textStep([
      pill(wrapStep('b'), 2),
      text(' to '),
      pill(wrapStep('a'), 1),
    ]);
    expect(textTokenAnchorIndex(swapped.parts!)).toBe(2);
    expect(stepsToSource(textTokensToSteps(swapped))).toEqual(
      combineSource({
        pattern: pattern('{2} to {1}'),
        text_2: wrapped('b'),
        text_1: wrapped('a'),
      }),
    );
    // A new pill before a numbered one: the numbered one stays the previous
    // step, and the new one gets a higher number.
    const added = textStep([pill(wrapStep('c')), text(' · '), ...read.parts!]);
    expect(textTokenAnchorIndex(added.parts!)).toBe(3);
    expect(stepsToSource(textTokensToSteps(added))).toEqual(
      combineSource({
        pattern: pattern('{3} · From {1} to {2}'),
        text_3: wrapped('c'),
        text_1: wrapped('a'),
        text_2: wrapped('b'),
      }),
    );
  });

  it('opens a Compose text that it writes back as it is stored', () => {
    // Fields and text.
    const byline = combineSource({
      pattern: pattern('Paid for by {1}'),
      text_1: titleCandidate.source,
    });
    const step = textTokenStep(byline, suggestions)!;
    expect(step.parts).toEqual([text('Paid for by '), titlePill(1)]);
    expect(step.previousSlot).toBeUndefined();
    expect(stepsToSource(textTokensToSteps(step))).toEqual(byline);
    // Text without a field, as the panel stores it.
    const plain = combineSource({
      pattern: pattern('{1}'),
      text_1: { ...stringStatic, value: 'Staff' },
    });
    const plainStep = textTokenStep(plain, suggestions)!;
    expect(plainStep.parts).toEqual([text('Staff')]);
    expect(textTokensPlainText(plainStep)).toBe('Staff');
    expect(stepsToSource(textTokensToSteps(plainStep))).toEqual(plain);
    // A transform before the Compose text is its pill.
    const chain = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: wrapped('a'),
    });
    expect(textTokenStep(chain, suggestions)!.parts).toEqual([
      text('Posted '),
      pill(wrapStep('a'), 1),
    ]);
  });

  it('leaves every other stored value to the panel', () => {
    // Not a Compose text.
    expect(textTokenStep(serializedEquals, suggestions)).toBeNull();
    expect(textTokenStep(titleCandidate.source, suggestions)).toBeNull();
    expect(textTokenStep(undefined, suggestions)).toBeNull();
    // A Compose text after a chain of two steps.
    const wrapOfWrap = {
      sourceType: 'adapter:wrap',
      adapterInputs: { value: wrapped('a') },
    };
    const long = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: wrapOfWrap,
    });
    expect(sourceToSteps(long, suggestions)).toHaveLength(3);
    expect(textTokenStep(long, suggestions)).toBeNull();
    // A Compose text after a transform that the panel cannot show: it is
    // kept as it is stored, as a pill named "Field".
    const unknown = { sourceType: 'adapter:unknown', adapterInputs: {} };
    expect(
      textTokenStep(
        combineSource({ pattern: pattern('Posted {1}'), text_1: unknown }),
        suggestions,
      ),
    ).toBeNull();
    // The step before holds a transform itself.
    const holding = combineSource({
      pattern: pattern('Posted {1}'),
      text_1: {
        sourceType: 'adapter:wrap',
        adapterInputs: {
          value: titleCandidate.source,
          suffix: unknown,
        },
      },
    });
    expect(sourceToSteps(holding, suggestions)).toHaveLength(2);
    expect(textTokenStep(holding, suggestions)).toBeNull();
    // A Compose text that the editor would write otherwise: without a
    // pattern, with its separator.
    const separated = combineSource({
      text_1: titleCandidate.source,
      separator: { ...stringStatic, value: ' · ' },
      text_2: altCandidate.source,
    });
    expect(sourceToSteps(separated, suggestions)).toHaveLength(1);
    expect(textTokenStep(separated, suggestions)).toBeNull();
    // A separator from a field: the pill editor cannot show it.
    expect(
      textTokenStep(
        combineSource({
          text_1: titleCandidate.source,
          separator: altCandidate.source,
        }),
        suggestions,
      ),
    ).toBeNull();
  });

  it('needs a value from the pill that is stored as the previous step, for a required prop', () => {
    // `text_1` only offers fields that are never empty: the prop is
    // required.
    const requiredCombine: AdapterSuggestion = {
      ...combineSuggestion,
      adapter: catalogAdapter({
        ...combineSuggestion.adapter,
        inputs: combineSuggestion.adapter.inputs.map((slot) =>
          slot.name === 'text_1'
            ? { ...slot, requiredCandidatesOnly: true }
            : slot,
        ),
      }),
    };
    const parts = [pill(wrapStep('a')), text(' · '), pill(wrapStep('b'))];
    const required = { ...createStep(requiredCombine), parts };
    // The first pill is stored as the step before the text.
    expect(stepMustHaveValue(textTokensToSteps(required), 0)).toBe(true);
    expect(stepMustHaveValue(textTokensToSteps(textStep(parts)), 0)).toBe(
      false,
    );
    // A text of optional fields only is not complete for a required prop.
    const optional = textWithToken(requiredCombine, 'Photo: ', null, {
      kind: 'field',
      label: 'Alternative text',
      source: altCandidate.source,
      candidateId: altCandidate.id,
    });
    expect(isChainComplete(textTokensToSteps(optional))).toBe(false);
    expect(
      isChainComplete(
        textTokensToSteps(
          textWithToken(requiredCombine, 'By ', null, titlePill()),
        ),
      ),
    ).toBe(true);
  });
});
