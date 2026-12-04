/**
 * Compose text: its pills, its pattern, and the inputs it is stored in.
 */

import { numberedInputCount, storedInputNumbers } from './catalog';
import { stepFromSource, stepsToSource, suggestionForSource } from './chain';
import {
  candidateCanBeEmpty,
  candidateShortLabel,
  isAdaptedSource,
} from './suggestions';
import { comparedCandidate } from './values';

import type {
  AdaptedPropSource,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
  SlotCandidate,
  StaticSlotTemplate,
} from './types';

// The number of different pills a combined value can hold: each is stored in
// one of the inputs `text_1` … `text_N` that the adapter declares (Compose
// text declares 10). Text runs are not counted: they are all stored in the
// pattern.
export const combineMaxParts = (slots: AdapterInputSlot[]): number =>
  numberedInputCount(slots, 'text');

export const COMBINE_TEXT_SLOT_PATTERN = /^text_\d+$/;

// Changes the parts of a Compose text step. The pill of the previous step
// keeps its number while it is not among the parts: a removed pill leaves
// its number on the step (`previousSlot`), and a pill inserted again gets it
// back. A transform pill read from a stored source then keeps its number too
// (see combinePartsToInputs).
export const withCombineParts = (
  step: AdapterStep,
  parts: CombinePart[],
): AdapterStep => {
  const { previousSlot, ...rest } = step;
  const before = step.parts?.find((part) => part.kind === 'previous');
  const after = parts.find((part) => part.kind === 'previous');
  if (!after) {
    const slot = before?.slot ?? previousSlot;
    return slot === undefined
      ? { ...rest, parts }
      : { ...rest, parts, previousSlot: slot };
  }
  if (after.slot === undefined && previousSlot !== undefined) {
    return {
      ...rest,
      parts: parts.map((part) =>
        part === after ? { kind: 'previous', slot: previousSlot } : part,
      ),
    };
  }
  return { ...rest, parts };
};

// The static template shared by combine's text_1…text_N inputs, used to write
// literal text runs.
const combineTextStatic = (
  slots: AdapterInputSlot[],
): StaticSlotTemplate | null =>
  slots.find((slot) => COMBINE_TEXT_SLOT_PATTERN.test(slot.name))?.static ??
  null;

// The static template of combine's `pattern` input. It is the same plain text
// template as that of the text inputs.
const combinePatternStatic = (
  slots: AdapterInputSlot[],
): StaticSlotTemplate | null =>
  slots.find((slot) => slot.name === 'pattern')?.static ??
  combineTextStatic(slots);

const isStaticSource = (source: PropSource | undefined): boolean =>
  typeof source?.sourceType === 'string' &&
  source.sourceType.startsWith('static:');

// Merges consecutive text parts, so a removed pill does not leave two adjacent
// editable runs.
export const mergeAdjacentText = (parts: CombinePart[]): CombinePart[] =>
  parts.reduce<CombinePart[]>((acc, part) => {
    const last = acc[acc.length - 1];
    if (part.kind === 'text' && last && last.kind === 'text') {
      acc[acc.length - 1] = { kind: 'text', text: last.text + part.text };
    } else {
      acc.push(part);
    }
    return acc;
  }, []);

// Writes literal text into a combine pattern: a brace is doubled, because a
// single one starts or ends a placeholder.
// @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::parsePattern()
export const escapeCombinePatternText = (text: string): string =>
  text.replace(/[{}]/g, '$&$&');

// Splits a combine pattern into its literal text (strings) and the numbers of
// its placeholders `{1}`…`{10}`, in the order of the pattern. `{{` and `}}`
// are literal braces. The pattern is read from left to right, exactly like
// the server does. The server rejects a single brace that is not part of a
// placeholder, so a stored pattern has none; here it is kept as text.
// @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::parsePattern()
export const parseCombinePattern = (
  pattern: string,
): Array<string | number> => {
  const segments: Array<string | number> = [];
  let text = '';
  (pattern.match(/\{\{|\}\}|\{(?:10|[1-9])\}|[{}]|[^{}]+/g) ?? []).forEach(
    (token) => {
      if (token.length > 2 && token.startsWith('{') && token.endsWith('}')) {
        if (text !== '') {
          segments.push(text);
          text = '';
        }
        segments.push(Number(token.slice(1, -1)));
        return;
      }
      text += token === '{{' ? '{' : token === '}}' ? '}' : token;
    },
  );
  if (text !== '') {
    segments.push(text);
  }
  return segments;
};

// The ids of the field candidates whose value can be empty while the composed
// value must not be: the server says of every candidate whether it is never
// empty, and marks `text_1` as an input that only offers such candidates
// when the targeted prop is required. For an optional prop there are none:
// its value may be empty.
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
const combineOptionalCandidateIds = (
  slots: AdapterInputSlot[],
): Set<string> => {
  if (!slots.find((slot) => slot.name === 'text_1')?.requiredCandidatesOnly) {
    return new Set();
  }
  return new Set(
    combineTextCandidates(slots)
      .filter(candidateCanBeEmpty)
      .map((candidate) => candidate.id),
  );
};

// Whether a pill always has a value. The pill of the previous step counts as
// never empty (a later chain step always holds the previous step's output),
// and so does a field, except one whose value can be empty (see
// combineOptionalCandidateIds). A transform pill does not: the fields that
// its transform reads can be empty (see isStepComplete), and its output is
// then empty too.
const isNeverEmptyPill = (
  part: CombinePart,
  optionalIds: Set<string>,
): boolean =>
  part.kind === 'previous' ||
  (part.kind === 'field' &&
    (part.candidateId === undefined || !optionalIds.has(part.candidateId)));

// Whether a Compose text step can hold transform pills: a step of the list
// that has a previous step. The chain link rule reads the nested transform in
// the text input with the lowest number as the previous step (see the file
// header), so a transform pill needs the pill of the previous step, which is
// written with a lower number (see combinePartsToInputs). In a first step a
// transform pill would reopen as a step of the list. The same text is built
// the other way round: with that transform as the step before. A Compose text
// that is the transform of a branch or of a pill holds none: it is one level
// deep.
export const combineCanHoldTransformPills = (
  stepIndex: number,
  isNested: boolean = false,
): boolean => stepIndex > 0 && !isNested;

// The transforms of the transform pills of a Compose text step, in the order
// of the parts.
export const combineTransformPillSteps = (
  parts: CombinePart[],
): AdapterStep[] =>
  parts.flatMap((part) => (part.kind === 'transform' ? [part.step] : []));

// The label of a transform pill: the label of its transform and, once its
// primary input is bound to a field, the name of that field. Two pills of the
// same transform can then be told apart: "Format number: Salary to".
export const transformPillLabel = (step: AdapterStep): string => {
  const candidate = comparedCandidate(step, 0);
  return candidate
    ? `${step.label}: ${candidateShortLabel(candidate.label)}`
    : step.label;
};

// The name of the transform pill at a position of the parts: its label (see
// transformPillLabel) and, when another transform pill of the same parts has
// that label too, its number among the pills with that label, in the order
// of the text: "Format number (2)". Until their fields are picked, and
// always for Compose text, two pills of the same transform have the same
// label. The pill, its buttons and its box are named by it.
export const transformPillName = (
  parts: CombinePart[],
  partIndex: number,
): string => {
  const part = parts[partIndex];
  if (part?.kind !== 'transform') {
    return '';
  }
  const label = transformPillLabel(part.step);
  const same = parts.flatMap((item, index) =>
    item.kind === 'transform' && transformPillLabel(item.step) === label
      ? [index]
      : [],
  );
  return same.length < 2 ? label : `${label} (${same.indexOf(partIndex) + 1})`;
};

// The name of the pill of the previous step, after the label of that step.
// A transform pill can have the same label: the previous step is said.
export const previousPillName = (previousLabel: string): string =>
  `${previousLabel} (previous step)`;

// The text that the parts compose, with each pill as its name in brackets:
// "Paid for by [Sponsor]". It reads the whole value at once, which the text
// runs and the pills of the editor split up (see TokenTextField).
export const combinePartsText = (
  parts: CombinePart[],
  previousLabel?: string,
): string =>
  parts
    .map((part, index) => {
      switch (part.kind) {
        case 'text':
          return part.text;
        case 'field':
          return `[${part.label}]`;
        case 'transform':
          return `[${transformPillName(parts, index)}]`;
        default:
          return `[${previousLabel === undefined ? 'Previous step' : previousPillName(previousLabel)}]`;
      }
    })
    .join('');

// One pill source of a combine step, as it is written to a `text_N` input.
// Pills that hold the same source share one input.
interface CombinePillInput {
  source: PropSource;
  neverEmpty: boolean;
  // The number N of the input: first the number the pill was read from.
  slot?: number;
}

// Maps the ordered pill-editor parts to combine's inputs: one `pattern` that
// holds the text runs (braces doubled) with a placeholder `{N}` at the
// position of every pill, and the pill sources as `text_N`. The inputs are
// written in the order in which the pills first appear, after the pattern.
//
// The number of a pill is not its position:
// - A pill read from a stored source keeps its number (`CombinePart.slot`).
// - `text_1` is the required input, which the server evaluates as required
//   when the targeted prop is required. So when the pill of `text_1` is
//   missing or is an optional field, the first pill that is never empty
//   (else the first pill) takes number 1, and trades its own number for it.
// - Every other pill gets the lowest free number, in order of appearance.
//   A new pill that holds a transform gets the lowest free number above that
//   of the pill of the previous step, so that no pill trades its number.
// - The pill of the previous step gets a lower number than every other pill
//   that holds a nested transform (a transform pill, or one kept as it is
//   stored): the chain link rule reads the nested transform with the lowest
//   number as the previous step (see the file header). It trades numbers
//   with that pill only if needed: when no number above its own is free, or
//   when it has no number (see withCombineParts).
// - A transform pill is written as the source of its transform. Whether that
//   transform is complete is not judged here: see isStepComplete.
//
// When `previousSource` is provided (combine used as a later step in a
// chain), it is the source of the `previous` part — the author decides where
// the previous step's output lands. A missing `previous` part falls back to
// the leading position so the chain link is never dropped. Pills beyond the
// declared inputs are not written (see combineMaxParts, isStepComplete).
//
// Text without any pill has no input to refer to, while `text_1` is required:
// it is written as the literal value of `text_1`, with the pattern `{1}`.
export const combinePartsToInputs = (
  parts: CombinePart[],
  slots: AdapterInputSlot[],
  previousSource?: PropSource,
): Record<string, PropSource> => {
  const textStatic = combineTextStatic(slots);
  const patternStatic = combinePatternStatic(slots);
  if (patternStatic === null) {
    return {};
  }
  const optionalIds = combineOptionalCandidateIds(slots);
  const maxParts = combineMaxParts(slots);
  const pills = new Map<string, CombinePillInput>();
  // The pattern in the making: text, and the pills by the key of their source.
  const sequence: Array<{ text: string } | { pill: string }> = [];
  const addPill = (part: CombinePart, source: PropSource) => {
    const key = JSON.stringify(source);
    const slot = 'slot' in part ? part.slot : undefined;
    const pill = pills.get(key);
    if (!pill) {
      pills.set(key, {
        source,
        neverEmpty: isNeverEmptyPill(part, optionalIds),
        slot,
      });
    } else {
      pill.slot ??= slot;
    }
    sequence.push({ pill: key });
  };
  if (previousSource && !parts.some((part) => part.kind === 'previous')) {
    addPill({ kind: 'previous' }, previousSource);
  }
  parts.forEach((part) => {
    if (part.kind === 'text') {
      sequence.push({ text: part.text });
    } else if (part.kind === 'field') {
      addPill(part, part.source);
    } else if (part.kind === 'transform') {
      const source = stepsToSource([part.step]);
      if (source) {
        addPill(part, source);
      }
    } else if (previousSource) {
      addPill(part, previousSource);
    }
  });

  const text = sequence
    .map((item) => ('text' in item ? item.text : ''))
    .join('');
  if (pills.size === 0) {
    if (text === '' || textStatic === null) {
      return {};
    }
    return {
      pattern: { ...patternStatic, value: '{1}' },
      text_1: { ...textStatic, value: text },
    };
  }

  // Number the pills.
  const ordered = [...pills.values()].slice(0, maxParts);
  const taken = new Map<number, CombinePillInput>();
  ordered.forEach((pill) => {
    if (
      pill.slot !== undefined &&
      Number.isInteger(pill.slot) &&
      pill.slot >= 1 &&
      pill.slot <= maxParts &&
      !taken.has(pill.slot)
    ) {
      taken.set(pill.slot, pill);
    } else {
      pill.slot = undefined;
    }
  });
  const first = taken.get(1);
  if (!first?.neverEmpty) {
    const anchor =
      ordered.find((pill) => pill.neverEmpty) ??
      (first ? undefined : ordered[0]);
    if (anchor && anchor !== first) {
      const freed = anchor.slot;
      if (freed !== undefined) {
        taken.delete(freed);
      }
      anchor.slot = 1;
      taken.set(1, anchor);
      if (first) {
        first.slot = freed;
        if (freed !== undefined) {
          taken.set(freed, first);
        }
      }
    }
  }
  const lowestFree = (from: number): number => {
    let free = from;
    while (taken.has(free)) {
      free++;
    }
    return free;
  };
  const assign = (pill: CombinePillInput, slot: number) => {
    pill.slot = slot;
    taken.set(slot, pill);
  };
  const previousPill = previousSource
    ? pills.get(JSON.stringify(previousSource))
    : undefined;
  const linked = previousPill !== undefined && ordered.includes(previousPill);
  // A new pill that holds a transform is numbered after the pill of the
  // previous step has its number.
  const afterPrevious = (pill: CombinePillInput): boolean =>
    linked && pill !== previousPill && isAdaptedSource(pill.source);
  ordered.forEach((pill) => {
    if (pill.slot === undefined && !afterPrevious(pill)) {
      assign(pill, lowestFree(1));
    }
  });
  ordered.forEach((pill) => {
    if (pill.slot === undefined) {
      const above = lowestFree((previousPill?.slot ?? 0) + 1);
      assign(pill, above <= maxParts ? above : lowestFree(1));
    }
  });
  // The chain link rule: the previous step is the nested transform with the
  // lowest number.
  if (previousPill && linked) {
    const lowest = ordered
      .filter((pill) => isAdaptedSource(pill.source))
      .reduce((a, b) => ((a.slot ?? 0) <= (b.slot ?? 0) ? a : b), previousPill);
    if (lowest !== previousPill) {
      [previousPill.slot, lowest.slot] = [lowest.slot, previousPill.slot];
    }
  }

  const written = new Set(ordered);
  const pattern = sequence
    .map((item) => {
      if ('text' in item) {
        return escapeCombinePatternText(item.text);
      }
      const pill = pills.get(item.pill);
      return pill && written.has(pill) ? `{${pill.slot}}` : '';
    })
    .join('');
  const inputs: Record<string, PropSource> = {
    pattern: { ...patternStatic, value: pattern },
  };
  ordered.forEach((pill) => {
    inputs[`text_${pill.slot}`] = pill.source;
  });
  return inputs;
};

// The union of field candidates across all text slots, deduplicated by id.
// The pill editor offers, and resolves labels against, all of them: also the
// fields that can be empty, which `text_1` does not offer when the targeted
// prop is required. Which pill is stored as `text_1` is decided when the
// parts are written (see combinePartsToInputs).
export const combineTextCandidates = (
  slots: AdapterInputSlot[],
): SlotCandidate[] => {
  const byId = new Map<string, SlotCandidate>();
  slots
    .filter((slot) => COMBINE_TEXT_SLOT_PATTERN.test(slot.name))
    .flatMap((slot) => slot.candidates)
    .forEach((candidate) => {
      if (!byId.has(candidate.id)) {
        byId.set(candidate.id, candidate);
      }
    });
  return [...byId.values()];
};

// The name of the text input holding the previous step's output in a stored
// combine source: the one with the lowest number that holds a nested adapter
// source (the chain link rule, see the file header). NULL when none does
// (combine as the first step of a chain).
export const combineChainInputName = (
  source: AdaptedPropSource,
): string | null => {
  for (const index of storedInputNumbers(source.adapterInputs, 'text')) {
    if (isAdaptedSource(source.adapterInputs?.[`text_${index}`])) {
      return `text_${index}`;
    }
  }
  return null;
};

// Whether the pill editor can show a stored combine source. It cannot when
// the pattern or the separator is not a literal (the server rejects such a
// pattern; a separator from a field can only be written outside the editor):
// the text between the parts is then not known.
export const isCombineSourceEditable = (source: AdaptedPropSource): boolean =>
  (['pattern', 'separator'] as const).every((name) => {
    const input = source.adapterInputs?.[name];
    return input === undefined || isStaticSource(input);
  });

// Reconstructs the ordered pill-editor parts from a stored combine source.
//
// With a pattern: the text of the pattern becomes text runs, and each
// placeholder `{N}` the pill of `text_N`, which keeps its number N. A literal
// in `text_N` is text too: it joins the text runs around it.
//
// Without a pattern (a source written outside the editor): the stored text_N
// inputs are read in the order of their numbers, the same way, and the separator (a single space when the
// source has none) becomes literal text between them. Empty literals are left
// out, as the server skips them along with their separator. The pills get no
// number: writing the parts stores them as a pattern, numbered anew. That
// pattern cannot leave out the separator next to an empty field, which the
// stored source did.
//
// The label of a field pill is resolved from the text slots' combined
// candidates, falling back to a generic label while preserving the source.
// When `chainInputName` is given (combine used as a later chain step), that
// input holds the previous step's output and becomes the movable `previous`
// part.
//
// When `nestedSuggestions` is given too (the step is a step of the list),
// every other text input that holds a transform which the panel can show
// becomes a transform pill: it is read like the transform in a branch (see
// stepFromSource). The chain link is the text input with the lowest number
// that holds a transform, so such an input has a higher number. Without a
// chain link, and when the panel cannot show the transform, it stays a field
// pill that keeps its source as it is stored.
export const combineSourceToParts = (
  source: AdaptedPropSource,
  slots: AdapterInputSlot[],
  chainInputName: string | null = null,
  nestedSuggestions: AdapterSuggestion[] | null = null,
): CombinePart[] => {
  const candidates = combineTextCandidates(slots);
  const partOfInput = (
    index: number,
    slot: number | undefined,
  ): CombinePart | null => {
    const inputName = `text_${index}`;
    const input = source.adapterInputs?.[inputName];
    if (input === undefined) {
      return null;
    }
    if (inputName === chainInputName) {
      return { kind: 'previous', slot };
    }
    if (isStaticSource(input)) {
      return { kind: 'text', text: String(input.value ?? '') };
    }
    if (
      chainInputName !== null &&
      nestedSuggestions !== null &&
      isAdaptedSource(input)
    ) {
      const suggestion = suggestionForSource(input, nestedSuggestions);
      if (suggestion) {
        return {
          kind: 'transform',
          step: stepFromSource(suggestion, input, null, null),
          slot,
        };
      }
    }
    const inputJson = JSON.stringify(input);
    const candidate = candidates.find(
      (item) => JSON.stringify(item.source) === inputJson,
    );
    return {
      kind: 'field',
      label: candidate ? candidateShortLabel(candidate.label) : 'Field',
      source: input,
      candidateId: candidate?.id,
      slot,
    };
  };
  const withoutEmptyText = (parts: CombinePart[]): CombinePart[] =>
    mergeAdjacentText(parts).filter(
      (part) => part.kind !== 'text' || part.text !== '',
    );

  const pattern = source.adapterInputs?.pattern;
  if (pattern !== undefined) {
    const parts: CombinePart[] = [];
    parseCombinePattern(String(pattern.value ?? '')).forEach((segment) => {
      const part =
        typeof segment === 'string'
          ? ({ kind: 'text', text: segment } as const)
          : partOfInput(segment, segment);
      if (part !== null) {
        parts.push(part);
      }
    });
    return withoutEmptyText(parts);
  }

  const separator = source.adapterInputs?.separator;
  const separatorText =
    separator === undefined ? ' ' : String(separator.value ?? '');
  const parts: CombinePart[] = [];
  for (const index of storedInputNumbers(source.adapterInputs, 'text')) {
    const part = partOfInput(index, undefined);
    if (part === null || (part.kind === 'text' && part.text === '')) {
      continue;
    }
    if (parts.length > 0) {
      parts.push({ kind: 'text', text: separatorText });
    }
    parts.push(part);
  }
  return withoutEmptyText(parts);
};

// Whether a combine step has content: its composed value is never empty.
// Literal text only decorates the pills: when every pill is empty the value
// is empty too, whatever text surrounds them. So with pills, at least one
// must be never empty; without pills, a non-empty text run is the content.
// A pill counts as never empty, except a field whose value can be empty
// (see combineOptionalCandidateIds) and a transform pill (see
// isNeverEmptyPill).
// @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
export const combineHasContent = (
  parts: CombinePart[],
  slots: AdapterInputSlot[] = [],
): boolean => {
  const optionalIds = combineOptionalCandidateIds(slots);
  const pills = parts.filter((part) => part.kind !== 'text');
  if (pills.length === 0) {
    return parts.some((part) => part.kind === 'text' && part.text !== '');
  }
  return pills.some((part) => isNeverEmptyPill(part, optionalIds));
};

// The number of `text_N` inputs the parts are written to: one for each
// different pill (a field used twice is stored once, and so are two
// transform pills that are configured alike), or one for text without any
// pill. Text runs next to pills are stored in the pattern and do not count
// toward the cap.
export const combineInputCount = (parts: CombinePart[]): number => {
  const pills = new Set(
    parts
      .filter((part) => part.kind !== 'text')
      .map((part) =>
        part.kind === 'field'
          ? JSON.stringify(part.source)
          : part.kind === 'transform'
            ? JSON.stringify(stepsToSource([part.step]))
            : 'previous',
      ),
  );
  if (pills.size > 0) {
    return pills.size;
  }
  return parts.some((part) => part.kind === 'text' && part.text !== '') ? 1 : 0;
};

// The pattern of a Compose text source, and its other inputs, or null for any
// other source.
const combinePatternOf = (
  source: unknown,
): { pattern: string; others: string } | null => {
  const { sourceType, adapterInputs } = (source ?? {}) as Partial<
    Pick<AdaptedPropSource, 'sourceType' | 'adapterInputs'>
  >;
  const { pattern, ...others } = adapterInputs ?? {};
  const value = (pattern as { value?: unknown } | undefined)?.value;
  return sourceType === 'adapter:combine' && typeof value === 'string'
    ? { pattern: value, others: JSON.stringify(others) }
    : null;
};

// The value that the server will evaluate for `next`, a Compose text that
// differs from `previous` only in its literal text, from the value it
// evaluated for `previous`: the value of each pill is what the literal text
// of the previous pattern leaves around it. Undefined when that is not
// certain: other pills, no value, or a value that the literal text splits in
// more than one way ("{1} · {2}" with "a · b · c").
// @see \Drupal\canvas\Plugin\Adapter\CombineAdapter::applyPattern()
export const optimisticCombineValue = (
  previous: unknown,
  previousValue: unknown,
  next: unknown,
): string | null | undefined => {
  const before = combinePatternOf(previous);
  const after = combinePatternOf(next);
  if (!before || !after || before.others !== after.others) {
    return undefined;
  }
  if (typeof previousValue !== 'string') {
    return undefined;
  }
  const segments = parseCombinePattern(before.pattern);
  const pills = [...new Set(segments.filter((s) => typeof s === 'number'))];
  // A pill that repeats has the same value: a backreference.
  const regExp = (lazy: boolean) =>
    new RegExp(
      `^${segments
        .map((s, i) =>
          typeof s === 'string'
            ? s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            : segments.indexOf(s) < i
              ? `\\${pills.indexOf(s) + 1}`
              : lazy
                ? '([\\s\\S]*?)'
                : '([\\s\\S]*)',
        )
        .join('')}$`,
    );
  const lazy = previousValue.match(regExp(true));
  const greedy = previousValue.match(regExp(false));
  if (!lazy || !greedy || lazy.join('\0') !== greedy.join('\0')) {
    return undefined;
  }
  const values = new Map(pills.map((pill, i) => [pill, lazy[i + 1]]));
  let text = '';
  let hasValue = false;
  for (const segment of parseCombinePattern(after.pattern)) {
    if (typeof segment === 'string') {
      text += segment;
      continue;
    }
    const value = values.get(segment);
    if (value === undefined) {
      return undefined;
    }
    text += value;
    hasValue ||= value !== '';
  }
  return hasValue ? text : null;
};
