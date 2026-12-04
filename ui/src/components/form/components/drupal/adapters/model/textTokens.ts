/**
 * Field tokens in a text prop: the text with its tokens as one Compose text
 * step.
 */

import { isPatternAdapter } from './catalog';
import { sameSource, sourceToSteps, stepsToSource } from './chain';
import { combineTransformPillSteps } from './combine';
import { isAdapterConfigurable } from './slots';
import { createStep, stepMustHaveValue } from './steps';
import { isAdaptedSource } from './suggestions';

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
// textTokensToSteps), and nothing else: a text without tokens is the plain
// text of the prop, a text with fields is a Compose text, and a text with a
// transform pill is the transform of one of its pills as the step before a
// Compose text, whose pill of the previous step stands where that transform
// pill is. The chain link rule reads that transform back as the previous step:
// it is the transform pill with the lowest number.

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

// The steps that a text step is stored as: the text step itself, or, when it
// holds transform pills, the transform of the first one by number (see
// textTokenAnchorIndex) and the text step with the pill of the previous step
// in its place. That pill keeps the number of the transform pill. The steps
// are previewed, judged (see isChainComplete) and written (see stepsToSource)
// like the steps of the panel, which shows them as they are.
export const textTokensToSteps = (step: AdapterStep): AdapterStep[] => {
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

// Whether the transform pill at a position of a text step must have a value:
// the pill that is stored as the previous step does, for a required prop (see
// stepMustHaveValue). The other ones may be empty, as in the panel.
export const textTokenMustHaveValue = (
  step: AdapterStep,
  partIndex: number,
): boolean =>
  partIndex === textTokenAnchorIndex(step.parts ?? []) &&
  stepMustHaveValue(textTokensToSteps(step), 0);

// The text step that the input of a text prop shows for its stored source, or
// `null` when it cannot show it, and the badge is shown instead: it opens the
// transform in the panel. It shows a Compose text, and a Compose text with the step before it
// as a pill, when the editor writes the text back exactly as it is stored.
// Not:
// - a chain of more steps, or a step before a Compose text that holds a
//   transform itself (in a branch, or kept as it is stored);
// - a pill that keeps a transform as it is stored;
// - a Compose text that the pill editor cannot show (a separator or a pattern
//   that is not a literal), or one that it would write otherwise (a source
//   without a pattern, an input that Compose text does not have).
export const textTokenStep = (
  storedSource: unknown,
  suggestions: AdapterSuggestion[],
): AdapterStep | null => {
  const steps = sourceToSteps(storedSource, suggestions);
  if (!steps || steps.length > 2) {
    return null;
  }
  const composed = steps[steps.length - 1];
  if (!isPatternAdapter(composed.adapter)) {
    return null;
  }
  // A transform that a pill holds: a single one, as in the panel.
  const canBeTokenPill = (step: AdapterStep): boolean =>
    isAdapterConfigurable(step.adapter) &&
    !stepHoldsTransform(step) &&
    !(step.parts ?? []).some(isStoredTransformPart);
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
  return sameSource(stepsToSource(textTokensToSteps(step)), storedSource)
    ? step
    : null;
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
