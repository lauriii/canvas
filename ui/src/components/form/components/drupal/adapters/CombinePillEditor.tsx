import { useEffect, useImperativeHandle, useRef } from 'react';
import { Cross2Icon, PlusIcon } from '@radix-ui/react-icons';
import { Box, Button, DropdownMenu, Flex, Text } from '@radix-ui/themes';

import CandidateTreeMenuItems from '../CandidateTreeMenu';
import {
  combineInputCount,
  mergeAdjacentText,
  previousPillName,
  transformPillName,
} from './model/combine';
import { candidateShortLabel } from './model/suggestions';
import { insertCombinePart } from './model/textTokens';

import type { TransformMenuItem } from './model/steps';
import type { CombineCaret } from './model/textTokens';
import type { CombinePart, SlotCandidate } from './model/types';

import styles from '../AdapterConfigPanel.module.css';

// A letter of a right-to-left script (Hebrew, Arabic, their presentation
// forms and the scripts between them), and a letter of any other script.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

const LTR_LETTER = /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])\p{L}/u;

// Ensures the parts end with a text run so there is always an input to type
// into after the last pill.
export const ensureTrailingText = (parts: CombinePart[]): CombinePart[] =>
  parts.length === 0 || parts[parts.length - 1].kind !== 'text'
    ? [...parts, { kind: 'text', text: '' }]
    : parts;

/**
 * What a control outside the pill editor reaches of it: the field menu of a
 * text prop inserts its tokens through it (see TokenTextField).
 */
export interface CombineInsertHandle {
  // Inserts a pill where the caret was last in the text, else at the end,
  // as the insert buttons of the editor do.
  insert: (part: CombinePart) => void;
  // Why no pill can be inserted, or null: the value holds as many fields and
  // transforms as it can.
  capMessage: () => string | null;
}

// Why no pill can be inserted into a value of `maxParts` pills.
const combineCapMessage = (maxParts: number): string =>
  `A combined value can hold at most ${maxParts} fields and transforms`;

/**
 * Token/pill editor for the combine adapter: the author writes free text and
 * inserts field references as inline pills. The ordered parts serialize to
 * combine's `pattern` input, which holds the text with a placeholder for
 * every pill, and to one of the inputs text_1…text_N per pill (see
 * combinePartsToInputs). In a later chain step, the previous step's output is
 * a movable pill too — remove it and re-insert it to place it anywhere among
 * the text and fields. Such a step can also hold transform pills: each holds
 * a transform of its own, which the panel shows in a box under this editor
 * (see renderTransformPill).
 *
 * A pill is inserted where the caret was last in the text (see
 * insertCombinePart), else at the end, and the caret then goes after it.
 * The same editor is the input of a text prop that holds fields (see
 * TokenTextField). There it shows no insert buttons (`insertButtons`): the
 * field menu of the prop inserts through `handleRef`, and a pill of a field
 * leads to the transform panel (`onShowField`), as a transform pill does.
 */
export const CombinePillEditor = ({
  parts,
  maxParts,
  candidates,
  previousLabel,
  transformItems = [],
  needsNeverEmptyPart,
  textLabel = 'Combined text',
  insertButtons = true,
  handleRef,
  onChange,
  onShowTransform,
  onShowField,
}: {
  parts: CombinePart[];
  // The number of pills the adapter can store (see combineMaxParts).
  maxParts: number;
  candidates: SlotCandidate[];
  // The transforms that can be inserted as a pill (see transformMenuItems).
  // Empty when the step can hold no transform pill (see
  // combineCanHoldTransformPills).
  transformItems?: TransformMenuItem[];
  // Moves to the box that holds the transform of a pill.
  onShowTransform?: (partIndex: number) => void;
  // Set when a pill of a field leads somewhere too: its label is a button.
  onShowField?: () => void;
  // Whether the editor shows "Insert field" and "Insert transform". Without
  // them, pills are inserted through `handleRef`.
  insertButtons?: boolean;
  // Receives the handle that inserts a pill from outside the editor.
  handleRef?: React.Ref<CombineInsertHandle>;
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
  const atCap = inputCount >= maxParts;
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
  // keeps its selection when it loses the focus to "Insert field" or to the
  // field menu of the prop.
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
  // Inserts a pill from outside the editor: the caret moves after it, or a
  // transform pill leads to its transform, as for an insert button. The menu
  // that inserted it is not one of the editor's (see `inserted`): it keeps
  // the focus from going back to its trigger itself.
  useImperativeHandle(handleRef, () => ({
    insert: (part: CombinePart) => {
      insertPart(part);
      inserted.current = false;
    },
    capMessage: () => (atCap ? combineCapMessage(maxParts) : null),
  }));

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
              {part.kind === 'transform' ||
              (part.kind === 'field' && onShowField) ? (
                // The transform of the pill is edited in a box under the
                // editor: the pill leads there. In the input of a text prop,
                // every pill leads to the transform panel.
                <button
                  type="button"
                  className={styles.combinePillLink}
                  aria-label={`Show the settings of ${label}`}
                  onClick={() =>
                    part.kind === 'transform'
                      ? onShowTransform?.(index)
                      : onShowField?.()
                  }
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
      {(insertButtons ||
        atCap ||
        (previousLabel !== undefined && !hasPrevious) ||
        needsNeverEmptyPart) && (
        <Flex align="center" gap="4" mt="2" wrap="wrap">
          {insertButtons && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button
                  size="1"
                  variant="ghost"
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
          )}
          {insertButtons && transformItems.length > 0 && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button
                  size="1"
                  variant="ghost"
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
            <Text size="1" color={inputCount > maxParts ? 'red' : 'gray'}>
              {combineCapMessage(maxParts)}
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
      )}
    </Box>
  );
};
