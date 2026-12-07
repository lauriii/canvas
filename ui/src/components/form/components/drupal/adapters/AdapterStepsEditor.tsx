import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Cross2Icon,
  PlusIcon,
} from '@radix-ui/react-icons';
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

import CandidateTreeMenuItems from '../CandidateTreeMenu';
import { CombinePillEditor, ensureTrailingText } from './CombinePillEditor';
import { InputChoiceSelect } from './InputChoiceSelect';
import { choicesKey, MappingRowsEditor } from './MappingRowsEditor';
import { enumValueLabel, inputLabel, isPatternAdapter } from './model/catalog';
import {
  canHoldNestedTransform,
  canHoldPreviousStep,
  chainInputBlockedBy,
  chainInputNames,
  getPrimaryInputName,
  nestedTransformMustHaveValue,
  sameSource,
  stepChainInputName,
} from './model/chain';
import {
  combineCanHoldTransformPills,
  combineHasContent,
  combineInputCount,
  combineMaxParts,
  combineTextCandidates,
  combineTransformPillSteps,
  transformPillName,
  withCombineParts,
} from './model/combine';
import {
  conditionFieldCandidates,
  conditionInputLabel,
  conditionOperatorChoices,
  conditionOperatorLabel,
  conditionOperatorOf,
  conditionRowOwnInputs,
  convertConditionStep,
  pickConditionField,
  stepDisplayLabel,
  withFirstStepField,
} from './model/condition';
import {
  choiceHostSlot,
  convertChoiceStep,
  inputChoiceKey,
  offeredInputChoices,
  propOutputSchema,
} from './model/fieldMenu';
import {
  isMappingPairSlot,
  mappingMaxRows,
  mappingPairSlots,
} from './model/mapping';
import {
  joinPluralForms,
  pluralFormLabel,
  splitPluralForms,
} from './model/pluralForms';
import {
  getMirroredOutputType,
  isAdapterConfigurable,
  isSlotApplicable,
  isSlotBindable,
  isSlotRequired,
  offeredCandidates,
  slotDefaultValue,
  slotOnlyListsFieldsThatCanBeEmpty,
  supportsLiteralBinding,
} from './model/slots';
import {
  defaultBindingForSlot,
  normalizeChainSteps,
  slotHoldsFieldThatCanBeEmpty,
  stepMustHaveValue,
  transformMenuItems,
} from './model/steps';
import { candidateShortLabel } from './model/suggestions';
import {
  bindSlotToCandidate,
  comparedValueChoices,
  isComparedValueSlot,
  isValueAmongChoices,
} from './model/values';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { CombineInsertHandle } from './CombinePillEditor';
import type { ConditionContext, ConditionOperator } from './model/condition';
import type { TransformMenuItem } from './model/steps';
import type {
  AdapterInputSlot,
  AdapterStep,
  AdapterSuggestion,
  CombinePart,
  InputChoice,
  SlotBinding,
  SlotCandidate,
  SlotMode,
} from './model/types';

import styles from '../AdapterConfigPanel.module.css';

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
// focusTargets in AdapterStepsEditor): its kind, the location of its step,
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
  // Text: opens the transform panel, where the transform of a pill is
  // edited. A pill that is clicked (a field or a transform) or a transform
  // that is inserted leads there: no settings are shown under the input
  // (ADR 0025 decisions 22 and 46).
  onOpenPanel?: () => void;
  // Text: receives the handle through which the field menu of the prop
  // inserts tokens into the text, at its caret. The input shows no insert
  // buttons of its own (ADR 0025 decision 46).
  textHandleRef?: React.Ref<CombineInsertHandle>;
  // The element that takes the focus when the control that should take it
  // is gone.
  fallbackFocus: () => HTMLElement | null;
  // Panel: the field that the prop is linked to as it is. A transform added
  // to no step reads it.
  field?: PropSource;
  // Panel: the field that the field row above the steps names. The input of
  // the first step that reads it shows its name, not a control of its own:
  // the field row is the one control of that field.
  fieldAbove?: PropSource;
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
 * renderTransformPill(). In the `text` variant there are no such boxes: a
 * pill opens the panel (see `onOpenPanel`), and tokens are inserted from the
 * field menu of the prop (see `textHandleRef`).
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
  onOpenPanel,
  textHandleRef,
  fallbackFocus,
  field,
  fieldAbove,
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

  // A transform added to no step reads the field that the prop is linked
  // to: a condition tests it with the operator for its kind ("is on" for a
  // checkbox, see withFirstStepField).
  const addStep = (item: TransformMenuItem) => {
    setSteps((prev) =>
      normalizeChainSteps([
        ...prev,
        prev.length === 0 && field
          ? withFirstStepField(item.create(), field, conditionContext)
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
  // The operator of a step that the condition row shows, else `null`.
  const conditionOf = (view: StepView): ConditionOperator | null =>
    conditionOperatorOf(view.step, view.chainIndex, propSchema);
  // The label of an input: the condition row names the field "If" and what
  // it is compared with "Value".
  const slotLabel = (view: StepView, slot: AdapterInputSlot): string =>
    (conditionOf(view) !== null && conditionInputLabel(view.step, slot.name)) ||
    inputLabel(slot);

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
    // The field of the first step that the field row names is changed
    // there: the step names it. It takes the focus when it was picked here.
    const isFirstField =
      !isNestedLocation(view.at) &&
      view.at.stepIndex === 0 &&
      slot.name === getPrimaryInputName(view.step.adapter);
    if (
      isFirstField &&
      selectedCandidate &&
      fieldAbove &&
      sameSource(binding.source, fieldAbove)
    ) {
      return (
        <Text
          ref={(element: HTMLSpanElement | null) => {
            focusTargets.current.set(focusKey('field', view.at), element);
          }}
          tabIndex={-1}
          size="1"
          weight="medium"
          className={styles.fieldAbove}
          title={`${selectedCandidate.label}: change it in the Field row`}
          data-testid={viewTestId(view, 'field-above')}
        >
          {candidateShortLabel(selectedCandidate.label)}
        </Text>
      );
    }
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
      // The field of the first step can go to the field row, with the
      // control that picked it.
      if (isFirstField) {
        moveFocusAfterRender(focusKey('field', view.at));
      }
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
            ref={(element: HTMLButtonElement | null) => {
              if (isFirstField) {
                focusTargets.current.set(focusKey('field', view.at), element);
              }
            }}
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
    // An input that lists choices (the date formats of the site), and the
    // transforms that the step can become in their place.
    if (slot.choices) {
      return (
        <InputChoiceSelect
          label={label}
          value={binding.value}
          choices={offeredInputChoices(slot, configurableSuggestions)}
          onChange={(choice) => {
            if ('adapter' in choice) {
              changeChoice(view, choice, slot.name);
              return;
            }
            updateBinding(at, slot.name, { value: choice.value });
          }}
        />
      );
    }
    // A text in each plural form of the language: a text field per form.
    if (slot.pluralForms) {
      const forms = splitPluralForms(slot, binding.value);
      return (
        <Flex
          direction="column"
          gap="1"
          role="group"
          aria-label={label}
          data-testid="adapter-plural-forms"
        >
          {forms.map((form, index) => (
            <TextField.Root
              key={index}
              size="1"
              placeholder={pluralFormLabel(slot, index)}
              aria-label={pluralFormLabel(slot, index)}
              value={form}
              onChange={(event) => {
                const next = [...forms];
                next[index] = event.target.value;
                updateBinding(at, slot.name, {
                  value: joinPluralForms(next),
                });
              }}
            />
          ))}
        </Flex>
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
                {enumValueLabel(slot, option)}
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

  // Picks a choice of an input that makes the step another transform:
  // Relative date for the format of a Date conversion, a date format for a
  // Relative date (see convertChoiceStep). The focus stays on the input.
  const changeChoice = (
    view: StepView,
    choice: InputChoice,
    slotName: string,
  ) => {
    updateStep(
      view.at,
      (step) =>
        convertChoiceStep(step, choice, configurableSuggestions) ?? step,
    );
    moveFocusAfterRender(focusKey('row', view.at, slotName));
  };

  // The input of another transform that the transform of a step is a choice
  // of (the format of Date conversion, in a Relative date step), with that
  // transform picked: the other choices make the step the other transform.
  const renderChoiceHost = (view: StepView, host: AdapterInputSlot) => (
    <Flex
      key={host.name}
      direction="column"
      gap="1"
      ref={(element: HTMLDivElement | null) => {
        focusTargets.current.set(focusKey('row', view.at, host.name), element);
      }}
      className={styles.slotRow}
      data-testid={viewTestId(view, `input-${host.name}`)}
    >
      <Text size="1" weight="medium">
        {inputLabel(host)}
      </Text>
      <InputChoiceSelect
        label={inputLabel(host)}
        value={inputChoiceKey({ adapter: view.step.adapter.id, label: '' })}
        choices={offeredInputChoices(host, configurableSuggestions)}
        allowCustom={false}
        onChange={(choice) => {
          if (!('adapter' in choice)) {
            changeChoice(view, choice, host.name);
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
            {conditionOperatorLabel(choice, conditionContext, view.step)}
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
                  aria-label={`Where ${label} comes from`}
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
        {slot.description && conditionOperator === undefined && (
          <Text size="1" color="gray">
            {slot.description}
          </Text>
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
          maxRows={mappingMaxRows(step.adapter)}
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
      mustHaveValue: false,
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
          maxParts={combineMaxParts(step.adapter.inputs)}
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
            variant === 'text'
              ? onOpenPanel?.()
              : focusTargets.current
                  .get(focusKey('pill', view.at, `${partIndex}`))
                  ?.focus()
          }
          onShowField={variant === 'text' ? onOpenPanel : undefined}
          insertButtons={variant === 'panel'}
          handleRef={
            variant === 'text' && !isNestedLocation(view.at)
              ? textHandleRef
              : undefined
          }
        />
        {variant === 'panel' &&
          parts.map((part, partIndex) =>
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
    if (isPatternAdapter(step.adapter)) {
      return renderCombineEditor(view);
    }
    // The rows editor takes the place of the first slot of a pair.
    const firstPairSlotName = step.adapter.inputs.find((slot) =>
      isMappingPairSlot(step.adapter, slot.name),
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
      if (isMappingPairSlot(step.adapter, slot.name)) {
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
              {inputLabel(slot)}
            </Button>
          </Box>
        );
      }
      return renderSlotRow(view, slot, isChainInput);
    });
    // The input whose choice the transform is follows the primary input, as
    // in the other transform: the format follows the date.
    const host = choiceHostSlot(step, configurableSuggestions);
    if (host) {
      const afterPrimary =
        step.adapter.inputs.findIndex(
          (slot) => slot.name === getPrimaryInputName(step.adapter),
        ) + 1;
      return [
        ...inputRows.slice(0, afterPrimary),
        renderChoiceHost(view, host),
        ...inputRows.slice(afterPrimary),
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
          !isPatternAdapter(step.adapter) &&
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
