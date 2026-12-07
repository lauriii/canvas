import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { useSafeRHFContext } from '@/components/form/contexts/FormContext';
import { DEBOUNCE_TIMEOUT } from '@/components/form/react-hook-form/fields/componentFormData';
import { _linkPropToEntityValue } from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { usePatchProp } from '@/services/preview';
import { normalizeError } from '@/utils/rtkQuery-error';

import { AdapterStepsEditor } from './adapters/AdapterStepsEditor';
import {
  combinePartsText,
  expandPropSuggestions,
  humanizeInputName,
  sameSource,
  textTokensPlainText,
  textTokensSinglePill,
  textTokensSource,
  textTokensToSteps,
} from './adapterSource';
import {
  isFocusLost,
  storedPanelSteps,
  usePropLinkController,
} from './PropLinkController';
import PropSourceSuggestionsContext from './PropSourceSuggestionsContext';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { PropSourceComponent } from '@/types/Component';
import type { CombineInsertHandle } from './adapters/CombinePillEditor';
import type { AdapterStep, AdapterSuggestion } from './adapterSource';

import styles from './TokenTextField.module.css';

export interface TokenTextFieldProps {
  propName: string;
  // The stored source of the prop that the input shows (see textTokenStep):
  // a Compose text, a field linked as it is, or a transform alone.
  storedSource: PropSource | undefined;
  // The text step that the input shows for it.
  storedStep: AdapterStep;
}

/**
 * The input of a text prop that holds field tokens: "Paid for by [Sponsor]".
 *
 * The author types text and edits pills in the pill editor of the transform
 * panel (see AdapterStepsEditor, variant `text`). Fields and transforms are
 * inserted from the one field menu of the prop, "Add field" in its label
 * row, at the caret of this input: it registers itself with the prop link
 * controller for that (see TokenInputHandle and PropLinker). The input
 * shows no insert buttons of its own. The text is stored as the transforms
 * that exist (see textTokensSource): a Compose text, with the transform of
 * a pill as the step before it. A text that is one pill and no text is
 * stored as that field linked as it is, or that transform alone: a text prop
 * that is linked to a field shows it as a pill here, not as a badge (ADR
 * 0025 decision 47). A field whose value is no plain text (a number) stays
 * a Compose text of one pill: the prop takes it through Compose text only.
 * A text without tokens is stored as the plain text of the prop, which then
 * shows its own input again. The first token is inserted there, from the
 * same menu.
 *
 * An edit is stored like the edit of any other input: once the text has
 * not changed for DEBOUNCE_TIMEOUT, or once the focus leaves the input. The
 * component preview shows the result: there is no preview, Apply or Reset
 * of its own. The text counts as edited once it would be stored otherwise
 * than the stored text would be: a stored value that an earlier version
 * wrote (a Compose text of one pill) is no edit, and is only written anew by
 * an edit. A pill, of a field or of a transform, opens the transform panel
 * with the text as it is edited. The pill of a stored text of one pill and
 * no text opens it as the badge does, with the transform that the text is
 * written as, or the field row of its field. A text left empty stores the
 * default value, as the unlink button of the badge does. A stored value that
 * this input cannot show is edited in the panel only (see LinkedFieldBox).
 *
 * The group is described by the text that its runs and pills compose, as it
 * is edited: "Paid for by [Sponsor]" (see combinePartsText).
 *
 * @see ui/src/components/form/components/drupal/LinkedFieldBox.tsx
 */
const TokenTextField = ({
  propName,
  storedSource,
  storedStep,
}: TokenTextFieldProps) => {
  const propSourceSuggestions = useContext(PropSourceSuggestionsContext);
  const adapterSuggestions = useMemo(
    () =>
      expandPropSuggestions(propSourceSuggestions, propName).filter(
        (item): item is AdapterSuggestion => !!item.adapter,
      ),
    [propSourceSuggestions, propName],
  );
  const inputUIData = useInputUIData();
  const { selectedComponent, selectedComponentType, components } = inputUIData;
  const dispatch = useAppDispatch();
  const patchProp = usePatchProp();
  const rhfContext = useSafeRHFContext();
  const label = humanizeInputName(propName);
  const descriptionId = useId();

  const [draft, setDraft] = useState<AdapterStep[]>(() => [storedStep]);
  // Remounts the editor when the draft is seeded anew: its literal editors
  // keep local state.
  const [seedKey, setSeedKey] = useState(0);
  const [applyError, setApplyError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const insertRef = useRef<CombineInsertHandle>(null);
  const {
    openTransformWith,
    openStoredLink,
    requestFocus,
    cancelFocusRequest,
    takeFocusRequest,
    keepFocus,
    restoreKeptFocus,
    registerTokenInput,
  } = usePropLinkController(selectedComponent, propName);
  // The field menu of the prop inserts its tokens into the text as it is
  // edited, through the pill editor, which is mounted anew when the text is
  // seeded anew.
  useEffect(
    () =>
      registerTokenInput({
        insert: (part) => insertRef.current?.insert(part),
        capMessage: () => insertRef.current?.capMessage() ?? null,
      }),
    [registerTokenInput],
  );

  // Another stored value (an Apply from the panel, an undo) is shown as it
  // is: what was edited here and not stored is dropped. The editor is
  // rendered anew, and a text run that had the focus is gone: the focus stays
  // in the prop (see PropLinkState::keepFocus). The value that this input
  // stored itself is not shown anew: the author may be typing on.
  const storedJson = JSON.stringify(storedSource ?? null);
  const seededFrom = useRef(storedJson);
  const lastStored = useRef<unknown>(undefined);
  useEffect(() => {
    if (seededFrom.current !== storedJson) {
      seededFrom.current = storedJson;
      if (
        lastStored.current !== undefined &&
        sameSource(textTokensSource(storedStep), lastStored.current)
      ) {
        return;
      }
      if (containerRef.current?.contains(document.activeElement)) {
        keepFocus();
      }
      setDraft([storedStep]);
      setSeedKey((previous) => previous + 1);
      setApplyError(null);
    }
  }, [storedJson, storedStep, keepFocus]);
  // The editor that is seeded anew, and the input that is rendered anew with
  // the form of the component.
  useEffect(() => {
    restoreKeptFocus();
  }, [restoreKeptFocus, seedKey]);
  // A stored value that this input does not show (an undo to the plain text
  // or to a chain) removes it, with the element that had the focus. This
  // runs before the input leaves the page.
  useLayoutEffect(() => {
    const container = containerRef.current;
    return () => {
      if (container?.contains(document.activeElement)) {
        keepFocus();
      }
    };
  }, [keepFocus]);

  // The text run that takes the focus: after the first token was inserted
  // into the plain text, and after another stored value. The focus
  // must not drop to the page, where Backspace deletes the selected
  // component.
  const focusTextRun = (textRun: number | 'last', caret: 'start' | 'end') => {
    const runs = [
      ...(containerRef.current?.querySelectorAll<HTMLInputElement>(
        'input[data-combine-text]',
      ) ?? []),
    ].filter(
      // Not the text runs of a Compose text in a transform pill.
      (input) => !input.closest('[data-testid="combine-transform"]'),
    );
    const input =
      textRun === 'last' ? runs[runs.length - 1] : runs[textRun - 1];
    if (!input) {
      return;
    }
    input.focus();
    const position = caret === 'start' ? 0 : input.value.length;
    input.setSelectionRange(position, position);
    input.scrollLeft = caret === 'start' ? 0 : input.scrollWidth;
  };
  // See PropLinkController: the request is taken by the input that is
  // rendered (anew) with the stored value.
  useEffect(() => {
    const request = takeFocusRequest('text');
    if (request) {
      // After the menu or the button that had the focus has given it back.
      setTimeout(() => {
        if (isFocusLost()) {
          const { textRun } = request;
          focusTextRun(textRun, textRun === 'last' ? 'end' : 'start');
        }
      });
    }
  }, [takeFocusRequest, storedJson]);

  const [step] = draft;
  const plainText = textTokensPlainText(step);
  // The editor splits the value into text runs and pills: the group is
  // described by the whole text, as it is edited.
  const composedText = combinePartsText(step.parts ?? []);
  const steps = useMemo(() => textTokensToSteps(step), [step]);
  const draftSource = useMemo(() => textTokensSource(step), [step]);
  // Compared with what the stored text is written as, not with the stored
  // source: a stored value that an earlier version wrote otherwise (a
  // Compose text of one pill) is not an edit.
  const storedDraftSource = useMemo(
    () => textTokensSource(storedStep),
    [storedStep],
  );
  const dirty = !sameSource(draftSource, storedDraftSource);

  // Stores the text without tokens as the plain text of the prop, with the
  // static source of the prop. An empty text stores the default value of
  // the prop, as unlinking it does.
  const applyPlainText = async (text: string) => {
    const propData = (
      components?.[selectedComponentType] as PropSourceComponent | undefined
    )?.propSources?.[propName];
    if (!propData) {
      return 'The prop has no plain text value.';
    }
    requestFocus({ kind: 'linker' });
    // The form keeps the value that the plain input of the prop had before
    // the prop held tokens. The input that is rendered anew must show the
    // text that is stored: it takes it from the form element once the form
    // has no value for the prop.
    // @see toPropName()
    rhfContext?.unregister(
      `canvas_component_props[${selectedComponent}][${propName}]`,
    );
    const result = await patchProp(
      inputUIData,
      propName,
      {
        expression: propData.expression,
        sourceType: propData.sourceType,
        sourceTypeSettings: propData.sourceTypeSettings,
      },
      text === '' ? propData.default_values?.resolved : text,
    );
    return result && 'error' in result && result.error
      ? normalizeError(result.error).message
      : null;
  };
  const apply = async () => {
    let error: string | null = null;
    setApplyError(null);
    if (plainText !== null) {
      error = await applyPlainText(plainText);
    } else if (draftSource) {
      lastStored.current = draftSource;
      const result = await dispatch(
        _linkPropToEntityValue({
          componentToUpdateId: selectedComponent,
          propName,
          newSource: draftSource,
          inputUIData,
        }),
      );
      error = result ? normalizeError(result).message : null;
    }
    if (error) {
      cancelFocusRequest();
      setApplyError(error);
    }
  };
  // Like the other inputs of the form: an edit is stored once the text has
  // not changed for a moment, or at once when the focus leaves the input.
  const storeTimer = useRef<ReturnType<typeof setTimeout>>();
  const store = () => {
    clearTimeout(storeTimer.current);
    storeTimer.current = undefined;
    void apply();
  };
  useEffect(() => {
    if (dirty) {
      storeTimer.current = setTimeout(store, DEBOUNCE_TIMEOUT);
    }
    return () => clearTimeout(storeTimer.current);
    // The store of this render stores the text of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, dirty]);
  // The panel of the prop, rendered with its "Add field" button (see
  // PropLinker), opens with the text as it is edited: a pill leads there.
  // A stored text of one pill and no text opens it as the badge does: with
  // the stored transform, or the Field row of the stored field. That is the
  // source that the text is written as, also for a Compose text of one pill
  // that an earlier version stored. An edited text of one field pill opens
  // as its Compose text: the panel stores it as the field (see PropLinker).
  const openPanel = () => {
    if (!dirty && textTokensSinglePill(step)) {
      openStoredLink(
        storedPanelSteps(
          storedDraftSource ?? storedSource,
          adapterSuggestions,
          true,
        ),
      );
      return;
    }
    openTransformWith(steps);
  };
  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={`Text of ${label}`}
      aria-describedby={composedText ? descriptionId : undefined}
      className={styles.field}
      // Undo and redo would drop the text that is not stored yet.
      // @see ui/src/utils/editorShortcuts.ts
      data-canvas-unapplied-draft={dirty || undefined}
      data-testid={`token-text-${propName}`}
      onBlur={(event) => {
        if (
          storeTimer.current &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          store();
        }
      }}
    >
      {/* Hidden, so that it is not read twice in the page: a description
          reads hidden text that it refers to. */}
      <span id={descriptionId} hidden>
        {composedText}
      </span>
      <AdapterStepsEditor
        key={seedKey}
        steps={draft}
        setSteps={setDraft}
        adapterSuggestions={adapterSuggestions}
        variant="text"
        textLabel={`${label}: text`}
        onOpenPanel={openPanel}
        textHandleRef={insertRef}
        fallbackFocus={() => containerRef.current}
      />
      {applyError && (
        <Text
          size="1"
          color="red"
          role="alert"
          className={styles.error}
          data-testid={`token-text-error-${propName}`}
        >
          The text could not be applied: {applyError}
        </Text>
      )}
    </div>
  );
};

export default TokenTextField;
