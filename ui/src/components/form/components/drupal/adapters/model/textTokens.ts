/**
 * Field tokens in a text prop: the text with its tokens as one Compose text
 * step.
 */

import { isPatternAdapter } from './catalog';
import { sameSource, sourceToSteps, stepsToSource } from './chain';
import { combineTextCandidates, combineTransformPillSteps } from './combine';
import { isAdapterConfigurable } from './slots';
import { createStep } from './steps';
import { candidateShortLabel, isAdaptedSource } from './suggestions';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { AdapterStep, AdapterSuggestion, CombinePart } from './types';

// Whether a step holds a transform anywhere: in a branch, as a pill, or as a
// stored value that the editor keeps as it is.
const stepHoldsTransform = (step: AdapterStep): boolean =>
  Object.values(step.bindings).some(
    (binding) =>
      binding.mode === 'transform' ||
      binding.nested !== undefined ||
      isAdaptedSource(binding.source),
  ) ||
  (step.rows ?? []).some((row) => isAdaptedSource(row.source)) ||
  (step.parts ?? []).some((part) => part.kind === 'transform');

// Field tokens in a text prop
// ---------------------------
// A plain text prop takes fields and transforms as tokens in its own input:
// "Paid for by [Sponsor]". The text with its tokens is edited as one Compose
// text step, "a text step", whose parts can hold transform pills although
// it has no step before it. It is stored as the transforms that exist (see
// textTokensSource), and nothing else: a text without tokens is the plain
// text of the prop, a text that is one pill and no text is what that pill
// stands for (the field linked as it is when its value is a plain text, or
// the transform alone), a text with fields is a Compose text, and a text with a transform pill is the
// transform of one of its pills as the step before a Compose text, whose
// pill of the previous step stands where that transform pill is. The chain
// link rule reads that transform back as the previous step: it is the
// transform pill with the lowest number. A link to a field, and a transform
// that a pill can hold, are therefore a text of one pill, not a badge (ADR
// 0025 decision 47).

// The Compose text that a text prop takes its tokens with: offered for the
// prop, and configurable. Undefined for a prop that takes no tokens (not a
// text, a rich text).
export const textTokensCombineSuggestion = (
  suggestions: AdapterSuggestion[],
): AdapterSuggestion | undefined =>
  suggestions.find(
    (item) =>
      isAdapterConfigurable(item.adapter) && isPatternAdapter(item.adapter),
  );

// The one pill of a text step that holds a field or a transform and no text
// (its text runs are empty), else null.
export const textTokensSinglePill = (
  step: AdapterStep,
): Extract<CombinePart, { kind: 'field' | 'transform' }> | null => {
  const parts = step.parts ?? [];
  if (parts.some((part) => part.kind === 'text' && part.text !== '')) {
    return null;
  }
  const pills = parts.filter((part) => part.kind !== 'text');
  const [pill] = pills;
  return pills.length === 1 &&
    (pill.kind === 'field' || pill.kind === 'transform')
    ? pill
    : null;
};

// A pill that keeps a stored transform as it is (a pill named "Field"): the
// panel cannot show that transform.
const isStoredTransformPart = (part: CombinePart): boolean =>
  part.kind === 'field' && isAdaptedSource(part.source);

// The position of the transform pill of a text step that is stored as the
// step before the Compose text: the one with the lowest number, else, while
// no transform pill has a number, the first one. -1 when there is none.
export const textTokenAnchorIndex = (parts: CombinePart[]): number => {
  let anchor = -1;
  let anchorSlot: number | undefined;
  parts.forEach((part, index) => {
    if (part.kind !== 'transform') {
      return;
    }
    if (
      anchor === -1 ||
      (part.slot !== undefined &&
        (anchorSlot === undefined || part.slot < anchorSlot))
    ) {
      anchor = index;
      anchorSlot = part.slot;
    }
  });
  return anchor;
};

// The steps of a text step as a Compose text: the text step itself, or,
// when it holds transform pills, the transform of the first one by number
// (see textTokenAnchorIndex) and the text step with the pill of the previous
// step in its place. That pill keeps the number of the transform pill. A
// text of one pill was stored so before ADR 0025 decision 47, and is still
// read (see textTokenStep).
const composedTextTokensToSteps = (step: AdapterStep): AdapterStep[] => {
  const parts = step.parts ?? [];
  const anchorIndex = textTokenAnchorIndex(parts);
  const anchor = parts[anchorIndex];
  if (anchor?.kind !== 'transform') {
    return [step];
  }
  const previous: CombinePart =
    anchor.slot === undefined
      ? { kind: 'previous' }
      : { kind: 'previous', slot: anchor.slot };
  return [
    anchor.step,
    {
      ...step,
      parts: parts.map((part, index) =>
        index === anchorIndex ? previous : part,
      ),
    },
  ];
};

// The steps that a text step is stored as: the transform of a text that is
// one transform pill and no text, alone; else the steps of the text as a
// Compose text (see composedTextTokensToSteps). The steps are previewed,
// judged (see isChainComplete) and opened in the panel like the steps of the
// panel, which shows them as they are. A text that is one field pill is
// previewed as the Compose text of that field, and stored as the field when
// the prop takes it as it is (see textTokensSource).
export const textTokensToSteps = (step: AdapterStep): AdapterStep[] => {
  const pill = textTokensSinglePill(step);
  return pill?.kind === 'transform'
    ? [pill.step]
    : composedTextTokensToSteps(step);
};

// Whether the field of a field pill can be linked to the text prop as it
// is: its value is a plain text. The text inputs of Compose text also offer
// numbers and email addresses, which a text prop takes through Compose text
// only (see TEXT_INPUT_EXTRA_CANDIDATE_SCHEMAS).
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester
const fieldLinksAsIs = (
  step: AdapterStep,
  pill: Extract<CombinePart, { kind: 'field' }>,
): boolean => {
  const schema = combineTextCandidates(step.adapter.inputs).find(
    (candidate) =>
      candidate.id === pill.candidateId ||
      sameSource(candidate.source, pill.source),
  )?.schema;
  return schema?.type === 'string' && schema.format === undefined;
};

// The source that a text step with tokens is stored as: the field of a text
// that is one field pill and no text, linked as it is, as picking the field
// links it, when the prop can take that field as it is (a plain text, see
// fieldLinksAsIs); else the steps of the text (see textTokensToSteps), so a
// number or an email address stays a Compose text of one pill. Null when
// the steps cannot be written. A text without tokens is stored as the plain
// text of the prop instead (see textTokensPlainText).
export const textTokensSource = (step: AdapterStep): PropSource | null => {
  const pill = textTokensSinglePill(step);
  return pill?.kind === 'field' && fieldLinksAsIs(step, pill)
    ? pill.source
    : stepsToSource(textTokensToSteps(step));
};

// The text step that the input of a text prop shows for its stored source, or
// `null` when it cannot show it, and the badge is shown instead: it opens the
// transform in the panel. It shows, when the editor writes the text back as
// it is stored (see textTokensSource), or as it was stored before ADR 0025
// decision 47 (a Compose text of one pill, see composedTextTokensToSteps):
// - a Compose text, and a Compose text with the step before it as a pill;
// - for a prop that takes tokens (see textTokensCombineSuggestion), a field
//   linked as it is that is a plain text field of the text inputs of
//   Compose text, as one field pill, and one transform that a pill can hold, as one
//   transform pill.
// Not:
// - a chain of more steps, or a step before a Compose text that holds a
//   transform itself (in a branch, or kept as it is stored);
// - a pill that keeps a transform as it is stored;
// - a Compose text that the pill editor cannot show (a separator or a pattern
//   that is not a literal), or one that it would write otherwise (a source
//   without a pattern, an input that Compose text does not have);
// - a field that Compose text does not offer (a field of the host entity, a
//   list field by its keys), and a transform after another one that is not
//   a Compose text.
export const textTokenStep = (
  storedSource: unknown,
  suggestions: AdapterSuggestion[],
): AdapterStep | null => {
  const combine = textTokensCombineSuggestion(suggestions);
  // The text of a pill and nothing else.
  const pillText = (part: CombinePart): AdapterStep | null =>
    combine ? { ...createStep(combine), parts: [part] } : null;
  // Whether the editor writes the text step back as it is stored.
  const writesBack = (step: AdapterStep): boolean =>
    sameSource(textTokensSource(step), storedSource) ||
    sameSource(stepsToSource(composedTextTokensToSteps(step)), storedSource);
  const steps = sourceToSteps(storedSource, suggestions);
  if (!steps) {
    if (!combine || isAdaptedSource(storedSource)) {
      return null;
    }
    const candidate = combineTextCandidates(combine.adapter.inputs).find(
      (item) => sameSource(item.source, storedSource),
    );
    const step = candidate
      ? pillText({
          kind: 'field',
          label: candidateShortLabel(candidate.label),
          source: candidate.source,
          candidateId: candidate.id,
        })
      : null;
    return step && writesBack(step) ? step : null;
  }
  if (steps.length > 2) {
    return null;
  }
  // A transform that a pill holds: a single one, as in the panel.
  const canBeTokenPill = (step: AdapterStep): boolean =>
    isAdapterConfigurable(step.adapter) &&
    !stepHoldsTransform(step) &&
    !(step.parts ?? []).some(isStoredTransformPart);
  const composed = steps[steps.length - 1];
  if (!isPatternAdapter(composed.adapter)) {
    const step =
      steps.length === 1 && canBeTokenPill(composed)
        ? pillText({ kind: 'transform', step: composed })
        : null;
    return step && writesBack(step) ? step : null;
  }
  let parts = composed.parts ?? [];
  if (steps.length === 2) {
    const [first] = steps;
    if (!canBeTokenPill(first)) {
      return null;
    }
    parts = parts.map((part) =>
      part.kind !== 'previous'
        ? part
        : part.slot === undefined
          ? { kind: 'transform', step: first }
          : { kind: 'transform', step: first, slot: part.slot },
    );
  }
  if (
    parts.some(isStoredTransformPart) ||
    !combineTransformPillSteps(parts).every(canBeTokenPill)
  ) {
    return null;
  }
  // Not the number of the pill of the previous step while it is not among
  // the parts (`previousSlot`): the text step has no previous step.
  const step: AdapterStep = {
    label: composed.label,
    adapter: composed.adapter,
    bindings: composed.bindings,
    parts,
  };
  return writesBack(step) ? step : null;
};

// The source that the input with field tokens writes for a stored source
// that it shows (see textTokenStep), else that source as it is. A Compose
// text of one pill that an earlier version stored is the field linked as it
// is, or the transform alone (ADR 0025 decision 47): the transform panel
// opens it as such, and stores it so.
export const textTokensStoredSource = <T>(
  source: T,
  suggestions: AdapterSuggestion[],
): T | PropSource => {
  const step = textTokenStep(source, suggestions);
  return (step && textTokensSource(step)) ?? source;
};

// The text of a text step without tokens, which is stored as the plain text
// of the prop. `null` while it holds a token.
export const textTokensPlainText = (step: AdapterStep): string | null => {
  const parts = step.parts ?? [];
  return parts.every((part) => part.kind === 'text')
    ? parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')
    : null;
};

// Where a token is inserted into the parts of a text: in the text run at
// `index`, in place of its text from `start` to `end` (the selection, or
// the caret when they are the same).
export interface CombineCaret {
  index: number;
  start: number;
  end: number;
}

// Inserts a pill into the parts of a Compose text at a caret, which splits
// its text run in two. Without a caret, or with one that is no longer in a
// text run, the pill is added at the end. The parts end with a text run, and
// `textIndex` is the position of the text run after the pill: the caret goes
// there.
export const insertCombinePart = (
  parts: CombinePart[],
  part: CombinePart,
  caret: CombineCaret | null,
): { parts: CombinePart[]; textIndex: number } => {
  const run = caret ? parts[caret.index] : undefined;
  if (caret && run?.kind === 'text') {
    const start = Math.max(0, Math.min(caret.start, run.text.length));
    const end = Math.max(start, Math.min(caret.end, run.text.length));
    return {
      parts: [
        ...parts.slice(0, caret.index),
        { kind: 'text', text: run.text.slice(0, start) },
        part,
        { kind: 'text', text: run.text.slice(end) },
        ...parts.slice(caret.index + 1),
      ],
      textIndex: caret.index + 2,
    };
  }
  const next: CombinePart[] = [...parts, part, { kind: 'text', text: '' }];
  return { parts: next, textIndex: next.length - 1 };
};

// The text step of a plain text with a token inserted at a caret: the text
// before the caret, the token, and the text after it. A selection is
// replaced by the token.
export const textWithToken = (
  combine: AdapterSuggestion,
  text: string,
  caret: { start: number; end: number } | null,
  token: CombinePart,
): AdapterStep => {
  const at = caret ?? { start: text.length, end: text.length };
  const { parts } = insertCombinePart([{ kind: 'text', text }], token, {
    index: 0,
    ...at,
  });
  return {
    ...createStep(combine),
    parts: parts.filter((part) => part.kind !== 'text' || part.text !== ''),
  };
};
