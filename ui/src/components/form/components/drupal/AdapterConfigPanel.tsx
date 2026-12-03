import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useParams } from 'react-router';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Cross2Icon,
  PlusIcon,
} from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  Badge,
  Box,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  SegmentedControl,
  Select,
  Switch,
  Text,
  TextField,
} from '@radix-ui/themes';

import useInputUIData from '@/hooks/useInputUIData';
import { usePreviewPropSourceMutation } from '@/services/componentAndLayout';

import {
  bindSlotToCandidate,
  candidateShortLabel,
  canHoldNestedTransform,
  canHoldPreviousStep,
  chainInputBlockedBy,
  chainInputNames,
  COMBINE_MAX_PARTS,
  combineCanHoldTransformPills,
  combineHasContent,
  combineInputCount,
  combineTextCandidates,
  combineTransformPillSteps,
  comparedValueChoices,
  conditionFieldCandidates,
  conditionInputLabel,
  conditionOperatorChoices,
  conditionOperatorLabel,
  conditionOperatorOf,
  conditionRowOwnInputs,
  convertConditionStep,
  convertDateFormatStep,
  defaultBindingForSlot,
  getMirroredOutputType,
  humanizeEnumValue,
  humanizeInputName,
  insertCombinePart,
  isAdapterConfigurable,
  isChainComplete,
  isComparedValueSlot,
  isMappingPairSlot,
  isSlotApplicable,
  isSlotBindable,
  isSlotRequired,
  isValueAmongChoices,
  MAPPING_MAX_ROWS,
  mappingDuplicateRowSlots,
  mappingPairSlots,
  mappingRowSlotsWithoutCase,
  mergeAdjacentText,
  nestedTransformMustHaveValue,
  nextMappingRowSlot,
  normalizeChainSteps,
  offeredCandidates,
  offersRelativeDate,
  pickConditionField,
  previewErrorText,
  previousPillName,
  propOutputSchema,
  RELATIVE_DATE_FORMAT,
  showsDateFormatOfRelativeDate,
  slotDefaultValue,
  slotHoldsFieldThatCanBeEmpty,
  slotOnlyListsFieldsThatCanBeEmpty,
  stepChainInputName,
  stepDisplayLabel,
  stepMustHaveValue,
  stepsToSource,
  supportsLiteralBinding,
  textTokenMustHaveValue,
  transformMenuItems,
  transformPillName,
  withCombineParts,
  withPrimaryField,
} from './adapterSource';
import CandidateTreeMenuItems from './CandidateTreeMenu';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { PropSourcePreviewErrorResponse } from '@/services/componentAndLayout';
import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombineCaret,
  CombinePart,
  ConditionContext,
  ConditionOperator,
  MappingRow,
  SlotBinding,
  SlotCandidate,
  SlotMode,
  TransformMenuItem,
  ValueChoice,
} from './adapterSource';

import styles from './AdapterConfigPanel.module.css';

// The date formats of Drupal core, which exist on every site.
const DATE_FORMAT_OPTIONS = [
  { value: 'short', label: 'Short' },
  { value: 'medium', label: 'Medium' },
  { value: 'long', label: 'Long' },
];
// Relative date, which the format select offers when the server suggests it
// (see convertDateFormatStep).
const RELATIVE_DATE_OPTION = {
  value: RELATIVE_DATE_FORMAT,
  label: 'Relative ("2 days ago")',
};
const DATE_FORMAT_CUSTOM = '__custom__';

// A source of an input next to the slot modes `field` and `literal`: the
// output of the previous step.
const PREVIOUS_STEP = 'previous';

// Where a step that the panel shows is: a step of the list, the transform in
// a branch of one, or the transform of a pill of one.
interface StepLocation {
  // The position of the step in the list.
  stepIndex: number;
  // For the transform in a branch: the input of that step which holds it.
  nestedIn?: string;
  // For the transform of a pill of a Compose text step: the position of that
  // pill among the parts of the step.
  nestedPart?: number;
}

// Whether a location is that of a transform inside a step of the list: it
// holds no transform of its own.
const isNestedLocation = (at: StepLocation): boolean =>
  at.nestedIn !== undefined || at.nestedPart !== undefined;

// A step as the panel shows it.
interface StepView {
  at: StepLocation;
  step: AdapterStep;
  // The position at which the step is read: its position in the list, and 0
  // for the transform in a branch or of a pill, which has no previous step.
  chainIndex: number;
  // Whether the output of the step must never be empty (see
  // stepMustHaveValue, nestedTransformMustHaveValue).
  mustHaveValue: boolean;
}

// The test ID of an element of a step. The elements of the transform in a
// branch or of a pill have IDs of their own: the same inputs can repeat in
// the step that holds it.
const viewTestId = (view: StepView, name: string): string =>
  isNestedLocation(view.at) ? `adapter-nested-${name}` : `adapter-${name}`;

// A key for an element of the panel that receives the focus (see
// focusTargets in AdapterConfigPanel): its kind, the location of its step,
// and its input.
const focusKey = (kind: string, at: StepLocation, name: string = ''): string =>
  [kind, at.stepIndex, at.nestedIn ?? '', at.nestedPart ?? '', name].join(':');

// The controls that the keyboard reaches. A control of a roving group (the
// items of a segmented control) that is not its current item is not one.
const TABBABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), [tabindex="0"]';

// Moves the focus into an element: to the element itself when it takes the
// focus (`tabIndex={-1}`), else to its first control that is not marked
// `data-skip-focus` (a button that clears or removes what holds it).
const focusInto = (element: HTMLElement) => {
  if (element.hasAttribute('tabindex') || element.tabIndex >= 0) {
    element.focus();
    return;
  }
  const control = [...element.querySelectorAll<HTMLElement>(TABBABLE)].find(
    (item) => !item.hasAttribute('data-skip-focus'),
  );
  (control ?? element).focus();
};

const formatPreviewValue = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

// Literal select for format_date's `format` slot: the known Drupal date
// format ids, Relative date where it is offered, and a free-text fallback for
// any other date format config entity id. A Relative date step shows it too,
// without that fallback: it has no date format.
const DateFormatSelect = ({
  label,
  value,
  options,
  allowCustom = true,
  onChange,
}: {
  // The slot label: the accessible name of the controls.
  label: string;
  value: SlotBinding['value'];
  options: { value: string; label: string }[];
  allowCustom?: boolean;
  onChange: (value: string) => void;
}) => {
  const stringValue = typeof value === 'string' ? value : '';
  const isKnown = options.some((option) => option.value === stringValue);
  const [custom, setCustom] = useState(() => stringValue !== '' && !isKnown);
  return (
    <Flex direction="column" gap="1">
      <Select.Root
        size="1"
        value={custom ? DATE_FORMAT_CUSTOM : isKnown ? stringValue : ''}
        onValueChange={(next) => {
          if (next === DATE_FORMAT_CUSTOM) {
            setCustom(true);
            onChange('');
          } else {
            setCustom(false);
            onChange(next);
          }
        }}
      >
        <Select.Trigger placeholder="Select a format" aria-label={label} />
        <Select.Content>
          {options.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              {option.label}
            </Select.Item>
          ))}
          {allowCustom && (
            <Select.Item value={DATE_FORMAT_CUSTOM}>Custom…</Select.Item>
          )}
        </Select.Content>
      </Select.Root>
      {custom && (
        <TextField.Root
          size="1"
          placeholder="Date format ID"
          aria-label={`${label}: date format ID`}
          value={stringValue}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Flex>
  );
};

// Identifies a list of choices: a select is tied to the choices it was
// mounted with.
const choicesKey = (choices: ValueChoice[]): string =>
  JSON.stringify(choices.map((choice) => choice.value));

// Case/output rows editor for the mapping adapter. Each row is stored as the
// pair of inputs `case_N` and `output_N`, where N is the row's own number: a
// row keeps it when another row is removed (see MappingRow.slot).
const MappingRowsEditor = ({
  rows,
  caseChoices,
  outputOptions,
  numericOutputs,
  onChange,
}: {
  rows: MappingRow[];
  // The values of the mapped field, when they are known (a checkbox or a
  // list field): a case is then picked from them. A stored case that is none
  // of them stays a text field (see isValueAmongChoices).
  caseChoices?: ValueChoice[] | null;
  // Whether the targeted prop is an integer or a number: text outputs would
  // make the component invalid.
  numericOutputs?: boolean;
  // The allowed outputs, when the targeted prop is an enum or a boolean: any
  // other output would make the component invalid.
  outputOptions?: Array<string | number>;
  onChange: (rows: MappingRow[]) => void;
}) => {
  const updateRow = (slot: number, patch: Partial<MappingRow>) => {
    onChange(
      rows.map((row) => (row.slot === slot ? { ...row, ...patch } : row)),
    );
  };
  const duplicates = mappingDuplicateRowSlots(rows);
  // An output without a case: the case was none of the values of the field
  // that was picked to compare, or it was not filled in yet.
  const withoutCase = mappingRowSlotsWithoutCase(rows);
  const invalidCase = (row: MappingRow) =>
    duplicates.has(row.slot) || withoutCase.has(row.slot);
  const nextSlot = nextMappingRowSlot(rows);
  return (
    <Flex direction="column" gap="1">
      {rows.map((row, index) => (
        <Flex
          // The pair number, not the position: a row keeps its state when a
          // row before it is removed.
          key={row.slot}
          gap="1"
          align="center"
          data-testid="mapping-row"
          data-mapping-row-slot={row.slot}
        >
          {caseChoices && isValueAmongChoices(caseChoices, row.key) ? (
            <Select.Root
              // Another compared field brings other choices, and a case
              // that was carried over to them: a new select. One that gets
              // a new value together with new items reports an empty value.
              key={choicesKey(caseChoices)}
              size="1"
              value={row.key}
              onValueChange={(key) =>
                key !== '' && updateRow(row.slot, { key })
              }
            >
              <Select.Trigger
                placeholder="Case"
                aria-label={`Case ${index + 1}`}
                aria-invalid={invalidCase(row) || undefined}
                color={invalidCase(row) ? 'red' : undefined}
              />
              <Select.Content>
                {caseChoices.map((choice) => (
                  <Select.Item
                    key={choice.value}
                    value={choice.value}
                    // A case can be listed only once.
                    disabled={rows.some(
                      (other) =>
                        other.slot !== row.slot && other.key === choice.value,
                    )}
                  >
                    {choice.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          ) : (
            <TextField.Root
              size="1"
              placeholder="Case"
              aria-label={`Case ${index + 1}`}
              aria-invalid={invalidCase(row) || undefined}
              color={invalidCase(row) ? 'red' : undefined}
              value={row.key}
              onChange={(event) =>
                updateRow(row.slot, { key: event.target.value })
              }
            />
          )}
          <Text size="1" color="gray" aria-hidden>
            →
          </Text>
          {row.source !== undefined ? (
            // An output the editor has no text for (e.g. a field, written
            // outside the editor) is kept as it is. To replace it, remove
            // the row.
            <Badge color="gray" aria-label={`Output ${index + 1}`}>
              Currently bound value
            </Badge>
          ) : outputOptions ? (
            <Select.Root
              size="1"
              value={row.value}
              onValueChange={(value) => updateRow(row.slot, { value })}
            >
              <Select.Trigger
                placeholder="Output"
                aria-label={`Output ${index + 1}`}
              />
              <Select.Content>
                {outputOptions.map((option) => (
                  <Select.Item key={String(option)} value={String(option)}>
                    {humanizeEnumValue(String(option))}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          ) : (
            <TextField.Root
              size="1"
              placeholder="Output"
              type={numericOutputs ? 'number' : 'text'}
              aria-label={`Output ${index + 1}`}
              value={row.value}
              onChange={(event) =>
                updateRow(row.slot, { value: event.target.value })
              }
            />
          )}
          <IconButton
            variant="ghost"
            size="1"
            aria-label={`Remove case ${index + 1}`}
            disabled={rows.length === 1}
            onClick={() =>
              onChange(rows.filter((item) => item.slot !== row.slot))
            }
          >
            <Cross2Icon />
          </IconButton>
        </Flex>
      ))}
      {duplicates.size > 0 && (
        <Text size="1" color="red">
          A case can be listed only once
        </Text>
      )}
      {withoutCase.size > 0 && (
        <Text size="1" color="red" data-testid="mapping-output-without-case">
          {caseChoices
            ? 'Pick a case for every output, or remove its row'
            : 'Enter a case for every output, or remove its row'}
        </Text>
      )}
      <Flex align="center" gap="2">
        <Button
          size="1"
          variant="ghost"
          disabled={nextSlot === null}
          onClick={() =>
            nextSlot !== null &&
            onChange([...rows, { slot: nextSlot, key: '', value: '' }])
          }
        >
          <PlusIcon />
          Add case
        </Button>
        {nextSlot === null && (
          <Text size="1" color="gray">
            A mapping can hold at most {MAPPING_MAX_ROWS} cases
          </Text>
        )}
      </Flex>
    </Flex>
  );
};

// A letter of a right-to-left script (Hebrew, Arabic, their presentation
// forms and the scripts between them), and a letter of any other script.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_LETTER = /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])\p{L}/u;

// Ensures the parts end with a text run so there is always an input to type
// into after the last pill.
const ensureTrailingText = (parts: CombinePart[]): CombinePart[] =>
  parts.length === 0 || parts[parts.length - 1].kind !== 'text'
    ? [...parts, { kind: 'text', text: '' }]
    : parts;

/**
 * Token/pill editor for the combine adapter: the author writes free text and
 * inserts field references as inline pills. The ordered parts serialize to
 * combine's `pattern` input, which holds the text with a placeholder for
 * every pill, and to one of the text_1…text_10 inputs per pill (see
 * combinePartsToInputs). In a later chain step, the previous step's output is
 * a movable pill too — remove it and re-insert it to place it anywhere among
 * the text and fields. Such a step can also hold transform pills: each holds
 * a transform of its own, which the panel shows in a box under this editor
 * (see renderTransformPill).
 *
 * A pill is inserted where the caret was last in the text (see
 * insertCombinePart), else at the end, and the caret then goes after it.
 * The same editor is the input of a text prop that holds fields (see
 * TokenTextField).
 */
const CombinePillEditor = ({
  parts,
  candidates,
  previousLabel,
  transformItems = [],
  needsNeverEmptyPart,
  textLabel = 'Combined text',
  onChange,
  onShowTransform,
}: {
  parts: CombinePart[];
  candidates: SlotCandidate[];
  // The transforms that can be inserted as a pill (see transformMenuItems).
  // Empty when the step can hold no transform pill (see
  // combineCanHoldTransformPills).
  transformItems?: TransformMenuItem[];
  // Moves to the box that holds the transform of a pill.
  onShowTransform?: (partIndex: number) => void;
  // Set when the value holds optional fields only: for a required prop it
  // needs a part that is never empty (see combineHasContent).
  needsNeverEmptyPart?: boolean;
  // Set when this step follows another: the label of the previous step,
  // shown on its pill (which can be removed and inserted again to move it).
  previousLabel?: string;
  // The accessible name of the text runs, numbered: "Combined text 1".
  textLabel?: string;
  onChange: (parts: CombinePart[]) => void;
}) => {
  const inputCount = combineInputCount(parts);
  const atCap = inputCount >= COMBINE_MAX_PARTS;
  const hasPrevious = parts.some((part) => part.kind === 'previous');
  const inputRefs = useRef(new Map<number, HTMLInputElement | null>());

  const updateText = (index: number, text: string) => {
    onChange(
      parts.map((part, i) => (i === index ? { kind: 'text', text } : part)),
    );
  };
  // Arrow keys walk across pills: pressing ArrowLeft at the start (or
  // ArrowRight at the end) of a text run moves the caret to the text run on
  // the other side of the adjacent pill, so the row edits like one
  // continuous field. The two keys swap in a right-to-left layout.
  const focusTextPart = (index: number, caret: 'start' | 'end' | number) => {
    const input = inputRefs.current.get(index);
    if (!input) {
      return;
    }
    input.focus();
    const position =
      caret === 'end' ? input.value.length : caret === 'start' ? 0 : caret;
    input.setSelectionRange(position, position);
    if (position === 0) {
      input.scrollLeft = 0;
    }
  };
  // The text run that takes the focus once the parts have rendered: a
  // removed pill takes its remove button with it, and the caret follows an
  // inserted pill. `deferred` waits for the menu that inserted it to close.
  const pendingCaret = useRef<{
    index: number;
    caret: number;
    deferred?: boolean;
  } | null>(null);
  // The transform pill whose box takes the focus once it has rendered.
  const pendingTransform = useRef<number | null>(null);
  // Set while a menu that inserted a pill closes: the focus goes to the
  // text after the pill or to the box of the transform pill, not back to
  // the menu's trigger.
  const inserted = useRef(false);
  const onMenuCloseAutoFocus = (event: Event) => {
    if (inserted.current) {
      inserted.current = false;
      event.preventDefault();
    }
  };
  useEffect(() => {
    const pending = pendingCaret.current;
    if (pending) {
      pendingCaret.current = null;
      if (pending.deferred) {
        setTimeout(() => focusTextPart(pending.index, pending.caret));
      } else {
        focusTextPart(pending.index, pending.caret);
      }
    }
    const transformIndex = pendingTransform.current;
    if (transformIndex !== null) {
      pendingTransform.current = null;
      setTimeout(() => onShowTransform?.(transformIndex));
    }
  });
  // Where the caret was last in the text: a pill is inserted there. A text run
  // keeps its selection when it loses the focus to "Insert field".
  const lastCaret = useRef<CombineCaret | null>(null);
  const keepCaret = (index: number, input: HTMLInputElement) => {
    lastCaret.current = {
      index,
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  };
  const onTextKeyDown = (
    index: number,
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    const input = event.currentTarget;
    if (
      input.selectionStart !== input.selectionEnd ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    // The arrow keys move the caret visually, while the start and end of a
    // run are logical offsets: they only match when the text runs in the
    // input's own direction. Text of the other direction keeps the native
    // caret movement.
    const rtl = getComputedStyle(input).direction === 'rtl';
    if ((rtl ? LTR_LETTER : RTL_LETTER).test(input.value)) {
      return;
    }
    const [backwardKey, forwardKey] = rtl
      ? ['ArrowRight', 'ArrowLeft']
      : ['ArrowLeft', 'ArrowRight'];
    if (event.key === backwardKey && input.selectionStart === 0) {
      for (let i = index - 1; i >= 0; i--) {
        if (parts[i].kind === 'text') {
          event.preventDefault();
          focusTextPart(i, 'end');
          return;
        }
      }
    }
    if (
      event.key === forwardKey &&
      input.selectionStart === input.value.length
    ) {
      for (let i = index + 1; i < parts.length; i++) {
        if (parts[i].kind === 'text') {
          event.preventDefault();
          focusTextPart(i, 'start');
          return;
        }
      }
    }
  };
  const removePill = (index: number) => {
    const next = ensureTrailingText(
      mergeAdjacentText(parts.filter((_, i) => i !== index)),
    );
    // The caret goes where the pill was: at the end of the text run before
    // it, which the text run after it joins, else at the start of the next
    // text run.
    const before = parts[index - 1];
    if (before?.kind === 'text') {
      pendingCaret.current = { index: index - 1, caret: before.text.length };
    } else {
      const after = next.findIndex(
        (part, i) => i >= index && part.kind === 'text',
      );
      pendingCaret.current = { index: after, caret: 0 };
    }
    // The text runs after the pill moved.
    lastCaret.current = null;
    onChange(next);
  };
  // Inserts a pill where the caret was last (see insertCombinePart). The
  // caret goes after a field, and a transform pill leads to its box.
  const insertPart = (part: CombinePart) => {
    const result = insertCombinePart(parts, part, lastCaret.current);
    const next = ensureTrailingText(result.parts);
    lastCaret.current = { index: result.textIndex, start: 0, end: 0 };
    inserted.current = true;
    if (part.kind === 'transform') {
      pendingTransform.current = result.textIndex - 1;
    } else {
      pendingCaret.current = {
        index: result.textIndex,
        caret: 0,
        deferred: true,
      };
    }
    onChange(next);
  };
  const insertField = (candidate: SlotCandidate) => {
    insertPart({
      kind: 'field',
      label: candidateShortLabel(candidate.label),
      source: candidate.source,
      candidateId: candidate.id,
    });
  };
  const insertPrevious = () => {
    insertPart({ kind: 'previous' });
  };
  const insertTransform = (item: TransformMenuItem) => {
    insertPart({ kind: 'transform', step: item.create() });
  };

  const onlyEmpty =
    parts.length === 1 && parts[0].kind === 'text' && parts[0].text === '';

  return (
    <Box data-testid="combine-editor" className={styles.combineEditor}>
      {/* No flex gap: the composed value concatenates the parts directly,
          so spacing around pills comes only from the typed text. */}
      <Flex wrap="wrap" align="center" className={styles.combineParts}>
        {parts.map((part, index) => {
          if (part.kind === 'text') {
            // Numbered so each text run has a distinct accessible name.
            const textNumber = parts
              .slice(0, index + 1)
              .filter((item) => item.kind === 'text').length;
            return (
              <input
                key={index}
                ref={(element) => {
                  inputRefs.current.set(index, element);
                }}
                className={styles.combineTextInput}
                value={part.text}
                size={Math.max(part.text.length, 2)}
                placeholder={
                  onlyEmpty ? 'Type text or insert a field…' : undefined
                }
                aria-label={`${textLabel} ${textNumber}`}
                data-combine-text={textNumber}
                onChange={(event) => updateText(index, event.target.value)}
                onKeyDown={(event) => onTextKeyDown(index, event)}
                onBlur={(event) => keepCaret(index, event.currentTarget)}
              />
            );
          }
          // The pill of the previous step says so: a transform pill can
          // have the label of the previous step.
          const label =
            part.kind === 'previous'
              ? previousLabel !== undefined
                ? previousPillName(previousLabel)
                : 'Previous step'
              : part.kind === 'transform'
                ? transformPillName(parts, index)
                : part.label;
          return (
            <span
              key={index}
              className={styles.combinePill}
              data-testid={
                part.kind === 'previous'
                  ? 'combine-previous-pill'
                  : part.kind === 'transform'
                    ? 'combine-transform-pill'
                    : undefined
              }
            >
              {part.kind === 'transform' ? (
                // The transform of the pill is edited in a box under the
                // editor: the pill leads there.
                <button
                  type="button"
                  className={styles.combinePillLink}
                  aria-label={`Show the settings of ${label}`}
                  onClick={() => onShowTransform?.(index)}
                >
                  {label}
                </button>
              ) : (
                <span className={styles.combinePillLabel}>{label}</span>
              )}
              <button
                type="button"
                className={styles.combinePillRemove}
                aria-label={
                  part.kind === 'previous' && previousLabel !== undefined
                    ? `Remove the previous step (${previousLabel})`
                    : `Remove ${label}`
                }
                onClick={() => removePill(index)}
              >
                <Cross2Icon />
              </button>
            </span>
          );
        })}
      </Flex>
      {/* The buttons wrap in a narrow Settings panel. */}
      <Flex align="center" gap="2" mt="1" wrap="wrap">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button
              size="1"
              variant="soft"
              disabled={atCap || candidates.length === 0}
              data-testid="combine-insert-field"
            >
              <PlusIcon />
              Insert field
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content onCloseAutoFocus={onMenuCloseAutoFocus}>
            {previousLabel !== undefined && !hasPrevious && (
              <DropdownMenu.Item
                data-testid="combine-insert-previous"
                onClick={insertPrevious}
              >
                {previousPillName(previousLabel)}
              </DropdownMenu.Item>
            )}
            <CandidateTreeMenuItems
              candidates={candidates}
              onSelect={insertField}
            />
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        {transformItems.length > 0 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button
                size="1"
                variant="soft"
                disabled={atCap}
                data-testid="combine-insert-transform"
              >
                <PlusIcon />
                Insert transform
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content onCloseAutoFocus={onMenuCloseAutoFocus}>
              {transformItems.map((item) => (
                <DropdownMenu.Item
                  key={item.id}
                  data-transform-option={item.id}
                  onClick={() => insertTransform(item)}
                >
                  {item.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
        {atCap && (
          // A step that became a later chain step gains the pill of the
          // previous step, which can exceed the cap: Apply is disabled until
          // a field is removed (see isStepComplete).
          <Text
            size="1"
            color={inputCount > COMBINE_MAX_PARTS ? 'red' : 'gray'}
          >
            A combined value can hold at most {COMBINE_MAX_PARTS} fields and
            transforms
          </Text>
        )}
        {previousLabel !== undefined && !hasPrevious && (
          <Text size="1" color="gray">
            Insert the previous step&#8217;s value to complete this step
          </Text>
        )}
        {needsNeverEmptyPart && (
          <Text size="1" color="gray">
            Add a required field: the text is not shown when every field is
            empty
          </Text>
        )}
      </Flex>
    </Box>
  );
};

// The live preview of the value of a step list: the value that the server
// evaluates for the preview entity of the editor, or why it cannot.
export interface AdapterPreview {
  // Whether the editor has a preview entity to evaluate the value for.
  available: boolean;
  // Whether every step is complete (see isChainComplete).
  complete: boolean;
  // Whether the preview of the current configuration succeeded: not an
  // earlier one (while an edit is debounced) and not one that is still in
  // flight. It is what checks that the targeted prop accepts the value, so a
  // value is only applied once it holds.
  settled: boolean;
  loading: boolean;
  error: string | null;
  value: unknown;
  hasValue: boolean;
}

// Evaluates the configured steps against the preview entity of the editor,
// debounced while the author edits, as long as `active` holds.
export const useAdapterPreview = (
  active: boolean,
  steps: AdapterStep[],
  propName: string,
): AdapterPreview => {
  const { entityType, previewEntityId } = useParams();
  const [previewPropSource, previewState] = usePreviewPropSourceMutation();
  const { selectedComponentType, version } = useInputUIData();

  const complete = isChainComplete(steps);
  // Serialize to JSON so the debounced preview effect below only re-fires on
  // actual configuration changes, not on unrelated re-renders.
  const serializedJson = useMemo(() => {
    if (!isChainComplete(steps)) {
      return null;
    }
    const source = stepsToSource(steps);
    return source ? JSON.stringify(source) : null;
  }, [steps]);

  // Live preview: evaluate the configured chain against the host preview
  // entity, debounced while the user edits.
  useEffect(() => {
    if (!active || !entityType || !previewEntityId || !serializedJson) {
      return;
    }
    const timer = setTimeout(() => {
      previewPropSource({
        entityTypeId: entityType,
        entityId: previewEntityId,
        source: JSON.parse(serializedJson),
        // Lets the server validate the evaluated value against the prop.
        target: {
          component_id: selectedComponentType,
          component_version: version,
          prop_name: propName,
        },
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [
    active,
    entityType,
    previewEntityId,
    serializedJson,
    previewPropSource,
    selectedComponentType,
    version,
    propName,
  ]);

  const previewError = useMemo(() => {
    const { error } = previewState;
    if (!error) {
      return null;
    }
    const data =
      'data' in error
        ? (error.data as PropSourcePreviewErrorResponse | undefined)
        : undefined;
    if (data?.errors?.length) {
      // Each error says which step, pill or transform of a branch failed.
      // While an edit is debounced the steps can differ from the previewed
      // ones: a path that no longer matches them names nothing.
      return previewErrorText(steps, data.errors);
    }
    return 'The preview could not be evaluated.';
  }, [previewState, steps]);
  // The preview is what checks that the targeted prop accepts the value, so
  // Apply needs the preview of the current configuration: not an earlier one
  // (while an edit is debounced) and not one that is still in flight.
  const previewSettled =
    !entityType ||
    !previewEntityId ||
    (previewState.isSuccess &&
      JSON.stringify(previewState.originalArgs?.source) === serializedJson);

  return {
    available: !!entityType && !!previewEntityId,
    complete,
    settled: previewSettled,
    loading: previewState.isLoading,
    error: previewError,
    value: previewState.data?.value,
    hasValue: !!previewState.data,
  };
};

// The row that shows the live preview of a value.
export const AdapterPreviewRow = ({
  preview,
  testId = 'adapter-preview',
}: {
  preview: AdapterPreview;
  testId?: string;
}) => (
  <Flex
    direction="column"
    gap="1"
    className={styles.previewRow}
    data-testid={testId}
  >
    <Text size="1" weight="bold">
      Preview
    </Text>
    {!preview.complete ? (
      <Text size="1" color="gray">
        Configure all required inputs to see a preview.
      </Text>
    ) : preview.loading ? (
      <Text size="1" color="gray">
        Evaluating…
      </Text>
    ) : preview.error ? (
      <Text size="1" color="red" className={styles.previewValue}>
        {preview.error}
      </Text>
    ) : preview.hasValue ? (
      <Text size="1" className={styles.previewValue}>
        {formatPreviewValue(preview.value)}
      </Text>
    ) : null}
  </Flex>
);

export interface AdapterStepsEditorProps {
  steps: AdapterStep[];
  setSteps: React.Dispatch<React.SetStateAction<AdapterStep[]>>;
  adapterSuggestions: AdapterSuggestion[];
  // `panel`: the list of steps, each with its header, and "Add step".
  // `text`: the pill editor of the one text step of a text prop, which holds
  // transform pills without a step before it (see TokenTextField and
  // textTokensToSteps).
  variant: 'panel' | 'text';
  // Text: the accessible name of the text runs of the pill editor.
  textLabel?: string;
  // The element that takes the focus when the control that should take it
  // is gone.
  fallbackFocus: () => HTMLElement | null;
  // Panel: the field that the prop is linked to as it is. A transform added
  // to no step reads it.
  field?: PropSource;
}

/**
 * The steps of a transform, as the transform panel and the field tokens of a
 * text prop edit them.
 *
 * Each step renders one row per adapter input slot; slots are bound to a
 * field candidate or a literal value. In every step after the first, one
 * input holds the previous step's output: the primary input by default, or
 * an input that mirrors the output (`then`, `else`, `default`) when the
 * author picks "Previous step" there. The primary input is then bound like
 * any other input. Which nested transform of a stored source is the previous
 * step is decided by the chain link rule (see adapterSource.ts).
 *
 * A branch (`then`, `else`, `default`) that comes after the input with the
 * previous step can hold a transform of its own. It is edited in place, in a
 * box inside the row of its input, with the same controls as a step: see
 * renderNestedTransform(). It is one transform, one level deep. A Compose
 * text step that has a previous step can hold transform pills, each with a
 * transform of the same kind in a box under the pill editor: see
 * renderTransformPill().
 *
 * The caller holds the steps, and remounts the editor (with a `key`) when it
 * seeds them anew: the literal editors keep local state.
 */
export const AdapterStepsEditor = ({
  steps,
  setSteps,
  adapterSuggestions,
  variant,
  textLabel,
  fallbackFocus,
  field,
}: AdapterStepsEditorProps) => {
  // Incremented each time a transform pill is removed: the boxes of the
  // pills after it take its place, and must not inherit the local state of
  // its literal editors.
  const [pillKey, setPillKey] = useState(0);
  // The elements that receive the focus, by focusKey(): the box of a
  // transform pill (a pill moves the focus there), the box of the transform
  // in a branch, the row of an input, the button that reveals an optional
  // input, and the panel itself.
  const focusTargets = useRef(new Map<string, HTMLElement | null>());
  // The key of the element that receives the focus once the panel has
  // rendered a change. A control that removes itself (a remove button, a
  // menu whose trigger goes) would leave the focus on the document body,
  // where Backspace and Delete delete the selected component.
  const pendingFocus = useRef<string | null>(null);
  const moveFocusAfterRender = (key: string) => {
    pendingFocus.current = key;
  };
  useEffect(() => {
    const key = pendingFocus.current;
    if (key === null) {
      return;
    }
    pendingFocus.current = null;
    // A menu that closed gives the focus back to its trigger in a timeout
    // of its own, which runs before this one.
    setTimeout(() => {
      const target = focusTargets.current.get(key) ?? fallbackFocus();
      if (target?.isConnected) {
        focusInto(target);
      }
    });
  });
  // Changes a step that the panel shows: a step of the list, the transform in
  // a branch of one, or the transform of a pill of one.
  const updateStep = (
    at: StepLocation,
    update: (step: AdapterStep) => AdapterStep,
  ) => {
    setSteps((prev) =>
      prev.map((step, index) => {
        if (index !== at.stepIndex) {
          return step;
        }
        if (at.nestedPart !== undefined) {
          const { nestedPart } = at;
          const part = step.parts?.[nestedPart];
          return part?.kind === 'transform'
            ? {
                ...step,
                parts: step.parts?.map((item, partIndex) =>
                  partIndex === nestedPart
                    ? { ...part, step: update(part.step) }
                    : item,
                ),
              }
            : step;
        }
        if (at.nestedIn === undefined) {
          return update(step);
        }
        const binding = step.bindings[at.nestedIn];
        return binding?.nested
          ? {
              ...step,
              bindings: {
                ...step.bindings,
                [at.nestedIn]: { ...binding, nested: update(binding.nested) },
              },
            }
          : step;
      }),
    );
  };

  const updateBinding = (
    at: StepLocation,
    slotName: string,
    patch: Partial<SlotBinding>,
  ) => {
    updateStep(at, (step) => ({
      ...step,
      bindings: {
        ...step.bindings,
        [slotName]: { ...step.bindings[slotName], ...patch },
      },
    }));
  };

  const removeStep = (index: number) => {
    setSteps((prev) => normalizeChainSteps(prev.filter((_, i) => i !== index)));
    // The step goes with its remove button.
    moveFocusAfterRender(focusKey('add-step', { stepIndex: 0 }));
  };

  const moveStep = (index: number, delta: number) => {
    setSteps((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) {
        return prev;
      }
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return normalizeChainSteps(next);
    });
  };

  const addStep = (item: TransformMenuItem) => {
    setSteps((prev) =>
      normalizeChainSteps([
        ...prev,
        prev.length === 0 && field
          ? withPrimaryField(item.create(), field)
          : item.create(),
      ]),
    );
  };

  // Puts the previous step's output into an input of a later step, or takes
  // it out of the input that holds it (`null`): the step is then incomplete
  // until another input is picked.
  const setChainInput = (at: StepLocation, chainInput: string | null) => {
    updateStep(at, (step) => ({ ...step, chainInput }));
  };

  const changeMode = (
    view: StepView,
    slot: AdapterInputSlot,
    mode: SlotMode,
  ) => {
    const binding = view.step.bindings[slot.name];
    const patch: Partial<SlotBinding> = { mode };
    if (
      mode === 'literal' &&
      slot.schema?.type === 'boolean' &&
      binding.value === undefined
    ) {
      patch.value = false;
    }
    updateBinding(view.at, slot.name, patch);
  };

  // The transforms that can be added: as a step, as the transform in a
  // branch, which has the shape of the prop, and as a transform pill of a
  // Compose text, which is only offered for a text prop.
  const configurableSuggestions = adapterSuggestions.filter((item) =>
    isAdapterConfigurable(item.adapter),
  );
  // The transforms that test a value are shown as one condition row, and
  // listed as one "Condition" entry (see transformMenuItems).
  const propSchema = propOutputSchema(adapterSuggestions);
  const conditionContext: ConditionContext = {
    suggestions: configurableSuggestions,
    propSchema,
  };
  const menuItems = transformMenuItems(conditionContext);
  // The formats of a date: Relative date only where the server suggests it.
  const dateFormatOptions = offersRelativeDate(configurableSuggestions)
    ? [RELATIVE_DATE_OPTION, ...DATE_FORMAT_OPTIONS]
    : DATE_FORMAT_OPTIONS;
  // The operator of a step that the condition row shows, else `null`.
  const conditionOf = (view: StepView): ConditionOperator | null =>
    conditionOperatorOf(view.step, view.chainIndex, propSchema);
  // The label of an input: the condition row names the field "If" and what
  // it is compared with "Value".
  const slotLabel = (view: StepView, slot: AdapterInputSlot): string =>
    (conditionOf(view) !== null && conditionInputLabel(view.step, slot.name)) ||
    humanizeInputName(slot.name);

  const renderFieldControl = (
    view: StepView,
    slot: AdapterInputSlot,
    binding: SlotBinding,
    // Whether this is the field of a condition row: it lists every field
    // that a condition can test, and picking one that the transform of the
    // step does not offer changes the transform (see pickConditionField).
    asCondition: boolean = false,
  ) => {
    // A slot that only offers fields that are never empty also offers the
    // other ones when a later step handles an empty value.
    const { mustHaveValue } = view;
    const candidates = asCondition
      ? conditionFieldCandidates(conditionContext, !mustHaveValue)
      : offeredCandidates(slot, !mustHaveValue);
    if (candidates.length === 0 && !binding.source) {
      const noFields = (
        <Button
          size="1"
          variant="surface"
          color="gray"
          disabled
          aria-label={`${slotLabel(view, slot)}: No matching fields available`}
          className={styles.fieldTrigger}
        >
          <span className={styles.fieldTriggerText}>
            No matching fields available
          </span>
        </Button>
      );
      if (!slotOnlyListsFieldsThatCanBeEmpty(slot, !mustHaveValue)) {
        return noFields;
      }
      // There are matching fields, but each of them can be empty: they are
      // offered once a later step handles an empty value.
      return (
        <Flex direction="column" gap="1">
          {noFields}
          <Text
            size="1"
            color="gray"
            data-testid={viewTestId(view, 'fields-can-be-empty')}
          >
            Every matching field can be empty, and the value must not be. Add a
            step that handles an empty value, such as Fallback, to pick one of
            them.
          </Text>
        </Flex>
      );
    }

    const selectedCandidate = binding.candidateId
      ? slot.candidates.find((item) => item.id === binding.candidateId)
      : undefined;
    // A bound source that matches no candidate (e.g. the candidate list
    // changed since it was written) is kept selectable so the configuration
    // survives an edit without rebinding.
    const hasPreservedSource = !selectedCandidate && !!binding.source;
    const triggerText = selectedCandidate
      ? candidateShortLabel(selectedCandidate.label)
      : hasPreservedSource
        ? 'Currently bound value'
        : 'Select a field';

    const label = slotLabel(view, slot);

    const selectCandidate = (candidate: SlotCandidate) => {
      updateStep(view.at, (step) =>
        asCondition
          ? pickConditionField(
              step,
              view.chainIndex,
              candidate,
              conditionContext,
            )
          : bindSlotToCandidate(step, view.chainIndex, slot.name, candidate),
      );
    };

    const picker = (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <Button
            size="1"
            variant="surface"
            color="gray"
            className={clsx(styles.fieldTrigger, {
              [styles.fieldTriggerPlaceholder]:
                !selectedCandidate && !hasPreservedSource,
            })}
            // The compact last segment is shown as the button text; the full
            // path is the tooltip (the LinkedFieldBox convention).
            title={selectedCandidate ? selectedCandidate.label : undefined}
            aria-label={`${label}: ${triggerText}`}
            data-testid={viewTestId(view, 'field-trigger')}
          >
            <span className={styles.fieldTriggerText}>{triggerText}</span>
            <ChevronDownIcon className={styles.fieldTriggerIcon} />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content>
          {hasPreservedSource && (
            <DropdownMenu.Item>Currently bound value</DropdownMenu.Item>
          )}
          <CandidateTreeMenuItems
            candidates={candidates}
            onSelect={selectCandidate}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    );
    if (!slotHoldsFieldThatCanBeEmpty(slot, binding, mustHaveValue)) {
      return picker;
    }
    // The step that handled an empty value was removed or moved: Apply is
    // disabled (see isStepComplete).
    return (
      <Flex direction="column" gap="1">
        {picker}
        <Text
          size="1"
          color="red"
          data-testid={viewTestId(view, 'field-can-be-empty')}
        >
          This field can be empty, and the value must not be. Pick a field that
          always has a value, or add a step that handles an empty value, such as
          Fallback.
        </Text>
      </Flex>
    );
  };

  const renderLiteralControl = (
    view: StepView,
    slot: AdapterInputSlot,
    binding: SlotBinding,
  ) => {
    const { step, at } = view;
    const label = slotLabel(view, slot);
    if (step.adapter.id === 'format_date' && slot.name === 'format') {
      return (
        <DateFormatSelect
          label={label}
          value={binding.value}
          options={dateFormatOptions}
          onChange={(value) => {
            if (value === RELATIVE_DATE_FORMAT) {
              changeDateFormat(view, value);
              return;
            }
            updateBinding(at, slot.name, { value });
          }}
        />
      );
    }
    // What a checkbox or a list field is compared with is picked from the
    // values of that field.
    const choices = isComparedValueSlot(step.adapter, slot)
      ? comparedValueChoices(step, view.chainIndex)
      : null;
    if (choices && isValueAmongChoices(choices, binding.value)) {
      return (
        <Select.Root
          // See the case select of MappingRowsEditor.
          key={choicesKey(choices)}
          size="1"
          value={typeof binding.value === 'string' ? binding.value : ''}
          onValueChange={(value) =>
            value !== '' && updateBinding(at, slot.name, { value })
          }
        >
          <Select.Trigger placeholder="Select a value" aria-label={label} />
          <Select.Content>
            {choices.map((choice) => (
              <Select.Item key={choice.value} value={choice.value}>
                {choice.label}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      );
    }
    if (slot.schema?.type === 'boolean') {
      return (
        <Switch
          size="1"
          checked={binding.value === true}
          onCheckedChange={(checked) =>
            updateBinding(at, slot.name, { value: checked })
          }
          aria-label={label}
        />
      );
    }
    if (slot.schema?.enum) {
      // An optional input whose default the panel knows shows that default
      // while it is not stored (see slotDefaultValue).
      const defaultValue = slotDefaultValue(step, slot);
      const isStored =
        binding.value !== undefined &&
        binding.value !== null &&
        (binding.enabled || defaultValue === undefined);
      const stringValue = isStored
        ? String(binding.value)
        : (defaultValue ?? '');
      return (
        <Select.Root
          size="1"
          value={stringValue}
          onValueChange={(value) => {
            // Picking the default again stores nothing: the adapter applies
            // it.
            if (value === defaultValue) {
              updateBinding(at, slot.name, {
                enabled: false,
                value: undefined,
              });
              return;
            }
            // Radix Select yields strings: match back to the typed enum
            // entry so integer/number enums do not serialize as strings.
            const typed = slot.schema?.enum?.find(
              (option) => String(option) === value,
            );
            updateBinding(at, slot.name, {
              enabled: binding.enabled || defaultValue !== undefined,
              value: typed ?? value,
            });
          }}
        >
          <Select.Trigger placeholder="Select a value" aria-label={label} />
          <Select.Content>
            {slot.schema.enum.map((option) => (
              <Select.Item key={String(option)} value={String(option)}>
                {humanizeEnumValue(String(option))}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      );
    }
    if (slot.schema?.type === 'integer' || slot.schema?.type === 'number') {
      return (
        <TextField.Root
          size="1"
          type="number"
          aria-label={label}
          value={typeof binding.value === 'number' ? String(binding.value) : ''}
          onChange={(event) => {
            const raw = event.target.value;
            const parsed =
              slot.schema?.type === 'integer'
                ? parseInt(raw, 10)
                : parseFloat(raw);
            updateBinding(at, slot.name, {
              value: raw === '' || Number.isNaN(parsed) ? null : parsed,
            });
          }}
        />
      );
    }
    const textField = (
      <TextField.Root
        size="1"
        placeholder="Enter a value"
        aria-label={label}
        value={typeof binding.value === 'string' ? binding.value : ''}
        onChange={(event) =>
          updateBinding(at, slot.name, { value: event.target.value })
        }
      />
    );
    if (!choices) {
      return textField;
    }
    // A stored text that is none of the values of the compared field is kept
    // as it is typed.
    return (
      <Flex direction="column" gap="1">
        {textField}
        <Text size="1" color="gray">
          Clear this text to pick one of the values of the field.
        </Text>
      </Flex>
    );
  };

  // The transform in a branch of a step, edited in place: a box with the
  // inputs of that one transform. It is not a list: it has no previous step
  // and no steps of its own, and none of its inputs holds a transform that
  // the panel edits.
  const renderNestedTransform = (
    view: StepView,
    slot: AdapterInputSlot,
    binding: SlotBinding,
  ) => {
    const label = slotLabel(view, slot);
    const nested = binding.nested;
    if (!nested) {
      return null;
    }
    const nestedLabel = stepDisplayLabel(nested, 0, propSchema);
    const nestedView: StepView = {
      at: { stepIndex: view.at.stepIndex, nestedIn: slot.name },
      step: nested,
      chainIndex: 0,
      mustHaveValue: nestedTransformMustHaveValue(slot, view.mustHaveValue),
    };
    const defaults = defaultBindingForSlot(view.step.adapter, slot);
    return (
      <>
        <Box
          ref={(element: HTMLDivElement | null) => {
            focusTargets.current.set(
              focusKey('nested', view.at, slot.name),
              element,
            );
          }}
          // "Use a transform" moves the focus here.
          tabIndex={-1}
          className={styles.nestedTransform}
          role="group"
          aria-label={`${label}: ${nestedLabel}`}
          data-testid={`adapter-nested-${slot.name}`}
        >
          <Flex align="center" justify="between" className={styles.stepHeader}>
            <Text size="1" weight="bold">
              {nestedLabel}
            </Text>
            <IconButton
              variant="ghost"
              size="1"
              aria-label={`Remove the transform of ${label}`}
              onClick={() => {
                // The slot goes back to the field or the value it held
                // before, and the focus to its row.
                updateBinding(view.at, slot.name, {
                  nested: undefined,
                  mode:
                    binding.source !== undefined
                      ? 'field'
                      : binding.value !== undefined && binding.value !== null
                        ? 'literal'
                        : defaults.mode,
                });
                moveFocusAfterRender(focusKey('row', view.at, slot.name));
              }}
            >
              <Cross2Icon />
            </IconButton>
          </Flex>
          {renderStepInputs(nestedView)}
        </Box>
        {!canHoldNestedTransform(view.step, view.chainIndex, slot.name) && (
          // The step was moved, or the previous step was taken out of the
          // input above: this transform would be read as the previous step.
          // Apply is disabled (see isStepComplete).
          <Text size="1" color="red" data-testid="adapter-nested-misplaced">
            {view.chainIndex === 0
              ? 'The first step cannot hold a transform here. Add it as a step before this one and pick “Previous step” here, or remove it.'
              : 'A transform here needs the previous step in an input above it. Pick “Previous step” there, or remove this transform.'}
          </Text>
        )}
      </>
    );
  };

  // Picks the format of a step that displays a date, where that makes it the
  // other transform: Relative date, or back to Date conversion (see
  // convertDateFormatStep). The focus stays on the format.
  const changeDateFormat = (view: StepView, format: string) => {
    updateStep(
      view.at,
      (step) =>
        convertDateFormatStep(step, format, configurableSuggestions) ?? step,
    );
    moveFocusAfterRender(focusKey('row', view.at, 'format'));
  };

  // The format of a Relative date step, in place of the format input that
  // Date conversion has.
  const renderRelativeDateFormat = (view: StepView) => (
    <Flex
      key="format"
      direction="column"
      gap="1"
      ref={(element: HTMLDivElement | null) => {
        focusTargets.current.set(focusKey('row', view.at, 'format'), element);
      }}
      className={styles.slotRow}
      data-testid={viewTestId(view, 'input-format')}
    >
      <Text size="1" weight="medium">
        Format
      </Text>
      <DateFormatSelect
        label="Format"
        value={RELATIVE_DATE_FORMAT}
        options={dateFormatOptions}
        allowCustom={false}
        onChange={(format) => {
          if (format !== RELATIVE_DATE_FORMAT) {
            changeDateFormat(view, format);
          }
        }}
      />
    </Flex>
  );

  // The operator of a condition row: picking another one stores the
  // condition as the transform that has it (see convertConditionStep).
  const renderConditionOperator = (
    view: StepView,
    operator: ConditionOperator,
  ) => (
    <Select.Root
      size="1"
      value={operator}
      onValueChange={(next) => {
        if (next === operator || next === '') {
          return;
        }
        updateStep(
          view.at,
          (step) =>
            convertConditionStep(
              step,
              view.chainIndex,
              next as ConditionOperator,
              conditionContext,
            ) ?? step,
        );
        // Another transform has other inputs: the focus stays on the
        // operator.
        moveFocusAfterRender(focusKey('operator', view.at));
      }}
    >
      <Select.Trigger
        ref={(element: HTMLButtonElement | null) => {
          focusTargets.current.set(focusKey('operator', view.at), element);
        }}
        aria-label="Operator"
        data-testid={viewTestId(view, 'condition-operator')}
      />
      <Select.Content>
        {conditionOperatorChoices(
          view.step,
          view.chainIndex,
          conditionContext,
        ).map((choice) => (
          <Select.Item key={choice} value={choice}>
            {conditionOperatorLabel(choice)}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
  );

  const renderSlotRow = (
    view: StepView,
    slot: AdapterInputSlot,
    // Whether this input holds the previous step's output.
    isChainInput: boolean,
    // For the field of a condition row: its operator, which the row shows
    // next to the field (or the previous step).
    conditionOperator?: ConditionOperator,
  ) => {
    const { step, at } = view;
    const binding = step.bindings[slot.name];
    const label = slotLabel(view, slot);
    const required = isSlotRequired(step, slot);
    // Whether a transform of its own populates the input (see
    // renderNestedTransform). The choice of another source comes back when
    // that transform is removed.
    const holdsTransform =
      !isChainInput &&
      binding.mode === 'transform' &&
      binding.nested !== undefined;
    // What the slot can be populated with. Object- and array-shaped slots
    // (and slots without a static template) cannot take a literal. A field
    // is only a choice when the slot offers one at this place in the chain:
    // a setting, which offers none, only shows its literal editor. A slot
    // that is on the field picker keeps that choice, so that a bound source
    // that is no longer offered can be replaced. In a later step, the
    // primary input and the inputs that mirror the output can hold the
    // previous step (see canHoldPreviousStep). Not while an input that the
    // chain link rule reads before this one holds a nested transform: that
    // one would be read as the previous step (see chainInputBlockedBy).
    // The field of a condition row is a field or the previous step: a value
    // that is typed would always test the same.
    const offersLiteral =
      conditionOperator === undefined && supportsLiteralBinding(slot);
    const offersField =
      !offersLiteral ||
      binding.mode === 'field' ||
      offeredCandidates(slot, !view.mustHaveValue).length > 0;
    const offersPrevious =
      isChainInput ||
      (canHoldPreviousStep(step, view.chainIndex, slot.name) &&
        chainInputBlockedBy(step, slot.name) === undefined);
    // An adapter with a single input for the previous step (Is set, Date
    // conversion) has nowhere else to put it: no choice is shown.
    const isLockedChainInput =
      isChainInput && chainInputNames(step.adapter).length === 1;
    const hasSourceSwitch =
      !isLockedChainInput &&
      !holdsTransform &&
      [offersField, offersLiteral, offersPrevious].filter(Boolean).length > 1;
    // A branch that comes after the previous step can hold a transform of
    // its own (see canHoldNestedTransform). Not the transform in a branch or
    // of a pill itself: it is one level deep.
    const offersTransform =
      !isNestedLocation(at) &&
      !isChainInput &&
      !holdsTransform &&
      menuItems.length > 0 &&
      canHoldNestedTransform(step, view.chainIndex, slot.name);
    return (
      <Flex
        // The field of a condition row keeps its place when another operator
        // changes the transform, and with it the name of the input.
        key={conditionOperator === undefined ? slot.name : 'condition'}
        direction="column"
        gap="1"
        ref={(element: HTMLDivElement | null) => {
          focusTargets.current.set(focusKey('row', at, slot.name), element);
        }}
        className={styles.slotRow}
        data-testid={viewTestId(view, `input-${slot.name}`)}
        data-chain-input={isChainInput || undefined}
        data-condition-row={conditionOperator !== undefined || undefined}
      >
        <Flex align="center" justify="between" gap="2">
          <Text size="1" weight="medium">
            {label}
            {required && (
              <span className={styles.requiredIndicator} aria-hidden>
                {' '}
                *
              </span>
            )}
          </Text>
          <Flex align="center" gap="2">
            {isLockedChainInput ? (
              <Badge color="gray">Previous step</Badge>
            ) : (
              hasSourceSwitch && (
                <SegmentedControl.Root
                  size="1"
                  aria-label={`${label} source`}
                  value={isChainInput ? PREVIOUS_STEP : binding.mode}
                  onValueChange={(source) => {
                    if (source === PREVIOUS_STEP) {
                      setChainInput(at, slot.name);
                      return;
                    }
                    if (isChainInput) {
                      // The input stays shown, also an optional one that
                      // was not revealed before it held the previous step.
                      setChainInput(at, null);
                      updateBinding(at, slot.name, { enabled: true });
                    }
                    changeMode(view, slot, source as SlotMode);
                  }}
                >
                  {offersField && (
                    <SegmentedControl.Item value="field">
                      Field
                    </SegmentedControl.Item>
                  )}
                  {offersLiteral && (
                    <SegmentedControl.Item value="literal">
                      Value
                    </SegmentedControl.Item>
                  )}
                  {offersPrevious && (
                    <SegmentedControl.Item value={PREVIOUS_STEP}>
                      Previous step
                    </SegmentedControl.Item>
                  )}
                </SegmentedControl.Root>
              )
            )}
            {/* An input that is always shown has nothing to clear: one the
                panel requires, and one that shows its default. Nor has the
                input that holds the previous step: another source is picked
                for it instead. */}
            {!required &&
              !isChainInput &&
              slotDefaultValue(step, slot) === undefined && (
                <IconButton
                  variant="ghost"
                  size="1"
                  aria-label={`Clear ${label}`}
                  // The focus does not move to it from another control.
                  data-skip-focus
                  onClick={() => {
                    // The row goes, and the button that reveals the input
                    // again takes the focus.
                    moveFocusAfterRender(focusKey('reveal', at, slot.name));
                    updateBinding(at, slot.name, {
                      enabled: false,
                      candidateId: undefined,
                      source: undefined,
                      value: undefined,
                      originalValue: undefined,
                      nested: undefined,
                      // A cleared transform leaves no mode behind: the input
                      // opens like a new one when it is revealed again.
                      mode: holdsTransform
                        ? defaultBindingForSlot(step.adapter, slot).mode
                        : binding.mode,
                    });
                  }}
                >
                  <Cross2Icon />
                </IconButton>
              )}
          </Flex>
        </Flex>
        {conditionOperator !== undefined ? (
          <Flex wrap="wrap" gap="1">
            {!isChainInput && (
              <Box className={styles.conditionField}>
                {renderFieldControl(view, slot, binding, true)}
              </Box>
            )}
            <Box className={styles.conditionOperator}>
              {renderConditionOperator(view, conditionOperator)}
            </Box>
          </Flex>
        ) : (
          !isChainInput &&
          (holdsTransform
            ? renderNestedTransform(view, slot, binding)
            : binding.mode === 'field'
              ? renderFieldControl(view, slot, binding)
              : renderLiteralControl(view, slot, binding))
        )}
        {offersTransform && (
          <Box>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button
                  size="1"
                  variant="ghost"
                  aria-label={`${label}: use a transform`}
                  data-testid="adapter-use-transform"
                >
                  <PlusIcon />
                  Use a transform
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content>
                {menuItems.map((item) => (
                  <DropdownMenu.Item
                    key={item.id}
                    data-transform-option={item.id}
                    onClick={() => {
                      updateBinding(at, slot.name, {
                        mode: 'transform',
                        enabled: true,
                        nested: item.create(),
                      });
                      // The menu goes with its trigger: the focus moves to
                      // the box of the transform.
                      moveFocusAfterRender(focusKey('nested', at, slot.name));
                    }}
                  >
                    {item.label}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Box>
        )}
      </Flex>
    );
  };

  // The case/output rows of a Mapping step, in place of its `case_N` and
  // `output_N` slots.
  const renderMappingRows = (view: StepView) => {
    const { step } = view;
    const outputSchema = mappingPairSlots(step.adapter).outputSlot?.schema;
    const outputType = getMirroredOutputType(step.adapter);
    return (
      <Flex
        key="cases"
        direction="column"
        gap="1"
        className={styles.slotRow}
        data-testid={viewTestId(view, 'input-cases')}
      >
        <Text size="1" weight="medium">
          Cases
          <span className={styles.requiredIndicator} aria-hidden>
            {' '}
            *
          </span>
        </Text>
        <MappingRowsEditor
          rows={step.rows ?? [{ slot: 1, key: '', value: '' }]}
          caseChoices={comparedValueChoices(step, view.chainIndex)}
          outputOptions={
            outputSchema?.enum ??
            (outputType === 'boolean' ? ['true', 'false'] : undefined)
          }
          numericOutputs={['integer', 'number'].includes(outputType)}
          onChange={(rows) =>
            updateStep(view.at, (current) => ({ ...current, rows }))
          }
        />
      </Flex>
    );
  };

  // The transform of a pill of a Compose text step, edited in place: a box
  // under the pill editor with the inputs of that one transform. Like the
  // transform in a branch it has no previous step and no steps of its own,
  // and none of its inputs holds a transform that the panel edits. Its
  // output may be empty: it is never stored as `text_1`, and the server
  // evaluates every other text input as one that tolerates an empty value.
  const renderTransformPill = (
    view: StepView,
    parts: CombinePart[],
    part: Extract<CombinePart, { kind: 'transform' }>,
    partIndex: number,
    // The position of the pill among the transform pills of the step.
    pillIndex: number,
  ) => {
    const nestedView: StepView = {
      at: { stepIndex: view.at.stepIndex, nestedPart: partIndex },
      step: part.step,
      chainIndex: 0,
      // In a text step, the pill that is stored as the previous step must
      // have a value like that step (see textTokenMustHaveValue).
      mustHaveValue:
        variant === 'text' && textTokenMustHaveValue(view.step, partIndex),
    };
    return (
      <Box
        // The pill key remounts the boxes when a pill before them was
        // removed (see pillKey).
        key={`${pillKey}-${pillIndex}`}
        ref={(element: HTMLDivElement | null) => {
          focusTargets.current.set(
            focusKey('pill', view.at, `${partIndex}`),
            element,
          );
        }}
        // The pill moves the focus here.
        tabIndex={-1}
        className={clsx(styles.nestedTransform, styles.transformPillBox)}
        role="group"
        aria-label={`Transform pill: ${transformPillName(parts, partIndex)}`}
        data-testid="combine-transform"
      >
        <Box className={styles.stepHeader}>
          <Text size="1" weight="bold">
            {transformPillName(parts, partIndex)}
          </Text>
        </Box>
        {renderStepInputs(nestedView)}
      </Box>
    );
  };

  const renderCombineEditor = (view: StepView) => {
    const { step, chainIndex } = view;
    // A later chain step holds the previous step's output as a movable pill
    // among the parts (see normalizeChainSteps).
    const parts = ensureTrailingText(
      step.parts ?? [{ kind: 'text', text: '' }],
    );
    // A step of the list that has a previous step can hold transform pills
    // (see combineCanHoldTransformPills), and so can the text step of a text
    // prop: it is stored with one of them as the step before it.
    const holdsTransformPills =
      variant === 'text'
        ? !isNestedLocation(view.at)
        : combineCanHoldTransformPills(chainIndex, isNestedLocation(view.at));
    const pillCount = combineTransformPillSteps(parts).length;
    let pillIndex = 0;
    return (
      <>
        <CombinePillEditor
          parts={parts}
          candidates={combineTextCandidates(step.adapter.inputs)}
          previousLabel={
            chainIndex > 0
              ? stepDisplayLabel(
                  steps[chainIndex - 1],
                  chainIndex - 1,
                  propSchema,
                )
              : undefined
          }
          transformItems={holdsTransformPills ? menuItems : []}
          textLabel={isNestedLocation(view.at) ? undefined : textLabel}
          needsNeverEmptyPart={
            chainIndex === 0 &&
            view.mustHaveValue &&
            combineInputCount(parts) > 0 &&
            !combineHasContent(parts, step.adapter.inputs) &&
            // A transform pill of a text step is stored as the previous
            // step, which has a value of its own.
            !(variant === 'text' && holdsTransformPills && pillCount > 0)
          }
          onChange={(next) => {
            if (combineTransformPillSteps(next).length < pillCount) {
              setPillKey((previous) => previous + 1);
            }
            updateStep(view.at, (current) => withCombineParts(current, next));
          }}
          onShowTransform={(partIndex) =>
            focusTargets.current
              .get(focusKey('pill', view.at, `${partIndex}`))
              ?.focus()
          }
        />
        {parts.map((part, partIndex) =>
          part.kind === 'transform'
            ? renderTransformPill(view, parts, part, partIndex, pillIndex++)
            : null,
        )}
        {pillCount > 0 && !holdsTransformPills && (
          // The step was moved to the first place: its transform pill would
          // be read as the previous step. Apply is disabled (see
          // isStepComplete).
          <Text
            as="p"
            size="1"
            color="red"
            mt="1"
            data-testid="combine-transform-misplaced"
          >
            The first step cannot hold a transform pill. Add its transform as a
            step before this one, or remove the pill.
          </Text>
        )}
      </>
    );
  };

  // The inputs of a step: of a step of the list, and of the transform in a
  // branch.
  const renderStepInputs = (view: StepView) => {
    const { step, at } = view;
    // The input that holds the previous step's output, if any.
    const chainInput = stepChainInputName(step, view.chainIndex);
    if (step.adapter.id === 'combine') {
      return renderCombineEditor(view);
    }
    // The rows editor takes the place of the first slot of a pair.
    const firstPairSlotName = step.adapter.inputs.find((slot) =>
      isMappingPairSlot(step.adapter.id, slot.name),
    )?.name;
    // A condition shows its field and its operator in one row, in place of
    // the field and the settings that the operator decides. What the field
    // is compared with, `then` and `else` follow as rows of their own.
    const operator = conditionOf(view);
    const conditionOwnInputs =
      operator === null ? [] : conditionRowOwnInputs(step, operator);
    const conditionField =
      operator === null
        ? undefined
        : step.adapter.inputs.find(
            (slot) => slot.name === conditionOwnInputs[0],
          );
    const inputRows = step.adapter.inputs.map((slot) => {
      if (conditionOwnInputs.includes(slot.name)) {
        return null;
      }
      if (isMappingPairSlot(step.adapter.id, slot.name)) {
        return slot.name === firstPairSlotName ? renderMappingRows(view) : null;
      }
      const isChainInput = slot.name === chainInput;
      const binding = step.bindings[slot.name];
      // An input that does not apply to the step as it is configured (the
      // days of a date condition that counts none) is not shown.
      if (!isChainInput && !isSlotApplicable(step, slot)) {
        return null;
      }
      if (
        !isSlotRequired(step, slot) &&
        slotDefaultValue(step, slot) === undefined &&
        !binding.enabled &&
        !isChainInput
      ) {
        // An optional input that neither a field nor a literal can populate
        // (e.g. Apply image style's `imageStyle`) has nothing to reveal.
        if (!isSlotBindable(slot)) {
          return null;
        }
        return (
          <Box key={slot.name} className={styles.slotRow}>
            <Button
              ref={(element: HTMLButtonElement | null) => {
                focusTargets.current.set(
                  focusKey('reveal', at, slot.name),
                  element,
                );
              }}
              size="1"
              variant="ghost"
              onClick={() => {
                updateBinding(at, slot.name, { enabled: true });
                // The button goes: the row of the input takes the focus.
                moveFocusAfterRender(focusKey('row', at, slot.name));
              }}
            >
              <PlusIcon />
              {humanizeInputName(slot.name)}
            </Button>
          </Box>
        );
      }
      return renderSlotRow(view, slot, isChainInput);
    });
    // The format follows the date, as in Date conversion.
    if (showsDateFormatOfRelativeDate(step, configurableSuggestions)) {
      const afterDate =
        step.adapter.inputs.findIndex((slot) => slot.name === 'date') + 1;
      return [
        ...inputRows.slice(0, afterDate),
        renderRelativeDateFormat(view),
        ...inputRows.slice(afterDate),
      ];
    }
    return conditionField && operator !== null
      ? [
          renderSlotRow(
            view,
            conditionField,
            conditionField.name === chainInput,
            operator,
          ),
          ...inputRows,
        ]
      : inputRows;
  };

  const renderStep = (step: AdapterStep, stepIndex: number) => {
    const view: StepView = {
      at: { stepIndex },
      step,
      chainIndex: stepIndex,
      mustHaveValue: stepMustHaveValue(steps, stepIndex),
    };
    const label = stepDisplayLabel(step, stepIndex, propSchema);
    return (
      <Box
        key={stepIndex}
        className={styles.step}
        // Names the step for assistive technology: the same input names
        // repeat across the steps of a chain.
        role="group"
        aria-label={`Step ${stepIndex + 1}: ${label}`}
        data-testid={`adapter-step-${stepIndex}`}
      >
        <Flex align="center" justify="between" className={styles.stepHeader}>
          <Text size="1" weight="bold">
            {steps.length > 1 ? `Step ${stepIndex + 1}: ` : ''}
            {label}
          </Text>
          <Flex align="center" gap="2">
            <IconButton
              variant="ghost"
              size="1"
              aria-label={`Move step ${stepIndex + 1} up`}
              disabled={stepIndex === 0}
              onClick={() => moveStep(stepIndex, -1)}
            >
              <ChevronUpIcon />
            </IconButton>
            <IconButton
              variant="ghost"
              size="1"
              aria-label={`Move step ${stepIndex + 1} down`}
              disabled={stepIndex === steps.length - 1}
              onClick={() => moveStep(stepIndex, 1)}
            >
              <ChevronDownIcon />
            </IconButton>
            <IconButton
              variant="ghost"
              size="1"
              aria-label={`Remove step ${stepIndex + 1}`}
              onClick={() => removeStep(stepIndex)}
            >
              <Cross2Icon />
            </IconButton>
          </Flex>
        </Flex>
        {renderStepInputs(view)}
        {stepIndex > 0 &&
          step.adapter.id !== 'combine' &&
          stepChainInputName(step, stepIndex) === null && (
            // The author took the previous step out of its input: Apply is
            // disabled until an input holds it again (see isStepComplete).
            <Text size="1" color="gray" data-testid="adapter-chain-unplaced">
              Pick &#8220;Previous step&#8221; for one of the inputs to complete
              this step
            </Text>
          )}
      </Box>
    );
  };

  if (variant === 'text') {
    const [step] = steps;
    if (!step) {
      return null;
    }
    return (
      <Box className={styles.inlineInputs}>
        {renderCombineEditor({
          at: { stepIndex: 0 },
          step,
          chainIndex: 0,
          mustHaveValue: true,
        })}
      </Box>
    );
  }

  return (
    <>
      {steps.map((step, index) => renderStep(step, index))}
      <Box mt="2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button
              ref={(element: HTMLButtonElement | null) => {
                focusTargets.current.set(
                  focusKey('add-step', { stepIndex: 0 }),
                  element,
                );
              }}
              size="1"
              variant="soft"
              data-testid="adapter-add-step"
            >
              <PlusIcon />
              {steps.length === 0 ? 'Add transform' : 'Add step'}
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content>
            {menuItems.map((item) => (
              <DropdownMenu.Item
                key={item.id}
                data-transform-option={item.id}
                onClick={() => addStep(item)}
              >
                {item.label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Box>
    </>
  );
};

export interface AdapterConfigPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propName: string;
  // The step chain the panel opens with: a single fresh step when starting a
  // new transform, or the unwrapped chain when editing an existing one.
  initialSteps: AdapterStep[];
  adapterSuggestions: AdapterSuggestion[];
  // Resolves to null when the source was applied (the caller then closes the
  // panel), or to the error message when the layout update was rejected.
  onApply: (source: PropSource) => Promise<string | null>;
  // The element that opened the panel: it receives focus when the panel
  // closes.
  returnFocusRef: React.RefObject<HTMLElement>;
  // The field row at the top of the panel, for the steps being edited: the
  // field menu of the prop (see PropLinker).
  renderFieldRow?: (steps: AdapterStep[]) => React.ReactNode;
  // The field that the prop is linked to as it is (see AdapterStepsEditor).
  field?: PropSource;
}

/**
 * Floating panel for configuring component prop adapters (no-code value
 * transforms).
 *
 * Uses the same anchored popover pattern as the multivalue prop forms
 * (see DrupalInputMultivalueForm): the panel floats next to the prop being
 * edited so the canvas preview stays visible while configuring, instead of a
 * centered blocking modal.
 *
 * Presents the transform chain as an ordered list of steps (see
 * AdapterStepsEditor).
 */
const AdapterConfigPanel = ({
  open,
  onOpenChange,
  propName,
  initialSteps,
  adapterSuggestions,
  onApply,
  returnFocusRef,
  renderFieldRow,
  field,
}: AdapterConfigPanelProps) => {
  const [steps, setSteps] = useState<AdapterStep[]>(initialSteps);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  // Incremented each time the panel is (re)seeded. Used as the key of the
  // editor so literal editor components with local state (e.g.
  // DateFormatSelect's custom mode) remount instead of leaking state between
  // transforms.
  const [seedKey, setSeedKey] = useState(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef({
    getBoundingClientRect: () => {
      const linker = returnFocusRef.current;
      return (
        (
          linker?.closest('.canvas-linked-prop-label-wrapper') ?? linker
        )?.getBoundingClientRect() ?? new DOMRect()
      );
    },
  });

  // Re-seed the editing state each time the panel opens.
  useEffect(() => {
    if (open) {
      setSteps(normalizeChainSteps(initialSteps));
      setSeedKey((previous) => previous + 1);
    }
  }, [open, initialSteps]);

  // The message of a rejected Apply is stale once the configuration changes
  // or the panel reopens.
  useEffect(() => {
    setApplyError(null);
  }, [open, steps]);

  const preview = useAdapterPreview(open, steps, propName);

  const handleApply = async () => {
    const source = stepsToSource(steps);
    if (!source) {
      return;
    }
    // The panel stays open until the layout update succeeds, so a rejected
    // update does not discard the configuration.
    setApplying(true);
    try {
      setApplyError(await onApply(source));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Popover.Root
      open={open}
      // The outcome of an Apply in flight belongs to this opening of the
      // panel: it stays open until the layout update settles.
      onOpenChange={(next) => !applying && onOpenChange(next)}
    >
      {/* The panel floats to the side of the form, next to the prop being
          edited, like the multivalue prop popovers: it is placed at the
          start of the label row of the prop, not at its link icon, which
          would put it over the form. */}
      <Popover.Anchor virtualRef={anchorRef} />
      <Popover.Content
        ref={panelRef}
        side="left"
        align="start"
        sideOffset={36}
        collisionPadding={12}
        className={styles.panel}
        // A multi-field configuration must not be discarded by a stray click
        // on the canvas (or by interacting with portaled child widgets such
        // as selects): the panel only closes via Apply, Cancel, the close
        // button, or Escape.
        onInteractOutside={(event) => event.preventDefault()}
        // There is no Popover.Trigger to return focus to: without this, focus
        // falls back to the document body when the panel closes.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
        // The panel holds an edit that is not applied: undo and redo would
        // change the layout under it, or render the prop anew and close the
        // panel with it. Backspace and Delete do not delete the selected
        // component in a dialog either.
        // @see ui/src/utils/editorShortcuts.ts
        data-canvas-unapplied-draft
        aria-label={`Transform ${humanizeInputName(propName)}`}
        data-testid="adapter-config-panel"
      >
        {/* Panel header */}
        <Flex justify="between" align="center" className={styles.panelHeader}>
          <Text size="1" weight="medium" className={styles.panelLabel}>
            Transform {humanizeInputName(propName)}
          </Text>
          <Popover.Close aria-label="Close">
            <Cross2Icon />
          </Popover.Close>
        </Flex>
        {renderFieldRow?.(steps)}
        {/* Long chains scroll inside the panel; the preview row and the
            Apply/Cancel footer below stay visible. */}
        <Box className={styles.scrollArea}>
          <AdapterStepsEditor
            key={seedKey}
            steps={steps}
            setSteps={setSteps}
            adapterSuggestions={adapterSuggestions}
            variant="panel"
            fallbackFocus={() => panelRef.current}
            field={field}
          />
        </Box>
        {/* A field without a transform has nothing to preview. */}
        {steps.length > 0 && preview.available && (
          <AdapterPreviewRow preview={preview} />
        )}
        {applyError && (
          <Text
            size="1"
            color="red"
            role="alert"
            className={styles.previewValue}
            data-testid="adapter-apply-error"
          >
            The transform could not be applied: {applyError}
          </Text>
        )}
        <Flex gap="2" justify="end" mt="3">
          <Button
            variant="outline"
            size="1"
            disabled={applying}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="1"
            // A source the server cannot evaluate must not be applied: it
            // would fail the layout update or break the rendered component.
            disabled={!preview.complete || !preview.settled || applying}
            onClick={handleApply}
            data-testid="adapter-apply"
          >
            Apply
          </Button>
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
};

export default AdapterConfigPanel;
