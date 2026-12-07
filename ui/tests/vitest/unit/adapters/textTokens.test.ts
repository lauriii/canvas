import { describe, expect, it } from 'vitest';
import { catalogAdapter } from '@tests/vitest/fixtures/adapterCatalog';
import {
  allSuggestions,
  altCandidate,
  combineSuggestion,
  equalsSuggestion,
  fallbackSuggestion,
  promotedCandidate,
  serializedEquals,
  sizeCandidate,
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
  textTokensCombineSuggestion,
  textTokensPlainText,
  textTokensSinglePill,
  textTokensSource,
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

  it('opens a field linked as it is, and one transform, as a text of one pill', () => {
    // A field of the text inputs of Compose text.
    const field = textTokenStep(titleCandidate.source, suggestions)!;
    expect(field.adapter.id).toBe('combine');
    expect(field.parts).toEqual([titlePill()]);
    expect(textTokensSource(field)).toEqual(titleCandidate.source);
    // A transform that a pill holds: Wrap, Equals, Fallback.
    const wrap = textTokenStep(wrapped('a'), suggestions)!;
    expect(wrap.parts).toEqual([pill(wrapStep('a'))]);
    expect(textTokensToSteps(wrap)).toEqual([wrapStep('a')]);
    expect(textTokensSource(wrap)).toEqual(wrapped('a'));
    const equals = textTokenStep(serializedEquals, suggestions)!;
    expect(equals.parts?.map((part) => part.kind)).toEqual(['transform']);
    expect(textTokensSource(equals)).toEqual(serializedEquals);
    const fallback = {
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: titleCandidate.source,
        default: { ...stringStatic, value: 'Staff' },
      },
    };
    expect(textTokensSource(textTokenStep(fallback, suggestions)!)).toEqual(
      fallback,
    );
  });

  it('stores a text of one pill and no text as what the pill stands for', () => {
    // A field pill: the field, linked as it is, also with empty text runs.
    for (const parts of [[titlePill()], [text(''), titlePill(1), text('')]]) {
      const step = textStep(parts);
      expect(textTokensSinglePill(step)).toEqual(
        parts.find((part) => part.kind === 'field'),
      );
      expect(textTokensSource(step)).toEqual(titleCandidate.source);
      // It is previewed and judged as the Compose text of the field.
      expect(textTokensToSteps(step)).toEqual([step]);
    }
    // A transform pill: the transform alone, also one read with a number.
    for (const parts of [[pill(wrapStep('a'))], [pill(wrapStep('a'), 1)]]) {
      const step = textStep(parts);
      expect(textTokensToSteps(step)).toEqual([wrapStep('a')]);
      expect(textTokensSource(step)).toEqual(wrapped('a'));
    }
    // Text next to the pill, or a second pill: a Compose text.
    expect(textTokensSinglePill(textStep([titlePill(), text('!')]))).toBe(null);
    expect(textTokensSource(textStep([titlePill(), text('!')]))).toEqual(
      combineSource({
        pattern: pattern('{1}!'),
        text_1: titleCandidate.source,
      }),
    );
    expect(
      textTokensSinglePill(textStep([pill(wrapStep('a')), titlePill()])),
    ).toBe(null);
    expect(
      textTokensToSteps(textStep([pill(wrapStep('a')), text(' · ')])).map(
        (step) => step.adapter.id,
      ),
    ).toEqual(['wrap', 'combine']);
    // No pill: a plain text.
    expect(textTokensSinglePill(textStep([text('')]))).toBe(null);
  });

  it('opens a Compose text of one pill, as an earlier version stored it, as the same pill', () => {
    // The pattern `{1}` with a field.
    const field = combineSource({
      pattern: pattern('{1}'),
      text_1: titleCandidate.source,
    });
    const fieldStep = textTokenStep(field, suggestions)!;
    expect(fieldStep.parts).toEqual([titlePill(1)]);
    // It is written as the field: the input compares the text with what the
    // stored text is written as, so the stored value is not an edit.
    expect(textTokensSource(fieldStep)).toEqual(titleCandidate.source);
    expect(textTokensSource(fieldStep)).toEqual(
      textTokensSource(textTokenStep(titleCandidate.source, suggestions)!),
    );
    // The pattern `{1}` with the transform as the step before it.
    const transform = combineSource({
      pattern: pattern('{1}'),
      text_1: wrapped('a'),
    });
    const transformStep = textTokenStep(transform, suggestions)!;
    expect(transformStep.parts).toEqual([pill(wrapStep('a'), 1)]);
    expect(textTokensSource(transformStep)).toEqual(wrapped('a'));
  });

  it('stores one pill of a field that the prop does not take as it is as a Compose text', () => {
    // A number: the text inputs of Compose text offer it, the prop takes it
    // through Compose text only.
    const priceCandidate = {
      id: 'candidate-price',
      label: 'Price',
      source: {
        sourceType: 'entity-field',
        expression: 'ℹ︎␜entity:node:article␝field_price␞␟value',
      },
      schema: { type: 'number' },
      required: false,
    };
    const combineWithPrice: AdapterSuggestion = {
      ...combineSuggestion,
      adapter: {
        ...combineSuggestion.adapter,
        inputs: combineSuggestion.adapter.inputs.map((slot) =>
          /^text_\d+$/.test(slot.name)
            ? { ...slot, candidates: [...slot.candidates, priceCandidate] }
            : slot,
        ),
      },
    };
    const withPrice = suggestions.map((item) =>
      item === combineSuggestion ? combineWithPrice : item,
    );
    const pricePill: CombinePart = {
      kind: 'field',
      label: 'Price',
      source: priceCandidate.source,
      candidateId: priceCandidate.id,
    };
    const composedPrice = combineSource({
      pattern: pattern('{1}'),
      text_1: priceCandidate.source,
    });
    const step = { ...createStep(combineWithPrice), parts: [pricePill] };
    expect(textTokensSource(step)).toEqual(composedPrice);
    // It is read back as the same pill, which is written as it is stored.
    const stored = textTokenStep(composedPrice, withPrice)!;
    expect(stored.parts).toEqual([{ ...pricePill, slot: 1 }]);
    expect(textTokensSource(stored)).toEqual(composedPrice);
    // The field linked as it is is no text of one pill: the badge shows it.
    expect(textTokenStep(priceCandidate.source, withPrice)).toBeNull();
    // A plain text field next to it is still linked as it is.
    expect(
      textTokensSource({
        ...createStep(combineWithPrice),
        parts: [titlePill()],
      }),
    ).toEqual(titleCandidate.source);
  });

  it('leaves every other stored value to the panel', () => {
    // Not a Compose text, and not a text of one pill.
    expect(textTokenStep(undefined, suggestions)).toBeNull();
    // A field that Compose text does not offer: a checkbox, a list field by
    // its key.
    expect(textTokenStep(promotedCandidate.source, suggestions)).toBeNull();
    expect(textTokenStep(sizeCandidate.source, suggestions)).toBeNull();
    // A prop that takes no tokens: Compose text is not offered for it (not a
    // text, a rich text).
    const withoutCombine = [equalsSuggestion, wrapSuggestion];
    expect(textTokensCombineSuggestion(withoutCombine)).toBeUndefined();
    expect(textTokensCombineSuggestion(suggestions)).toBe(combineSuggestion);
    expect(textTokenStep(titleCandidate.source, withoutCombine)).toBeNull();
    expect(textTokenStep(wrapped('a'), withoutCombine)).toBeNull();
    expect(textTokenStep(serializedEquals, withoutCombine)).toBeNull();
    // A transform that holds another transform, and a chain of two
    // transforms without a Compose text.
    const unknownSource = { sourceType: 'adapter:unknown', adapterInputs: {} };
    expect(
      textTokenStep(
        {
          sourceType: 'adapter:wrap',
          adapterInputs: {
            value: titleCandidate.source,
            suffix: unknownSource,
          },
        },
        suggestions,
      ),
    ).toBeNull();
    expect(
      textTokenStep(
        {
          sourceType: 'adapter:wrap',
          adapterInputs: { value: wrapped('a') },
        },
        suggestions,
      ),
    ).toBeNull();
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
