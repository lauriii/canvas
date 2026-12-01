import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  MixerHorizontalIcon,
} from '@radix-ui/react-icons';
import { Button, Flex, Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { _linkPropToEntityValue } from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { normalizeError } from '@/utils/rtkQuery-error';

import {
  AdapterPreviewRow,
  AdapterStepsEditor,
  useAdapterPreview,
} from './AdapterConfigPanel';
import {
  expandPropSuggestions,
  humanizeInputName,
  inlineFieldInputName,
  inlineSettingsSummary,
  inlineTransformStep,
  propOutputSchema,
  sameSource,
  sourceToSteps,
  stepsToSource,
} from './adapterSource';
import { keepFocusInProp, OPEN_TRANSFORM_PANEL_EVENT } from './PropLinker';
import PropSourceSuggestionsContext from './PropSourceSuggestionsContext';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { AdapterStep, AdapterSuggestion } from './adapterSource';
import type { OpenTransformPanelDetail } from './PropLinker';

import styles from './InlineTransformSettings.module.css';

// The props whose settings are expanded, by component and prop. The form is
// rendered anew after every change of the layout (an Apply, an undo): the
// settings stay as the author left them.
const expandedSettings = new Set<string>();

// The settings that were applied last: their toggle takes the focus once
// they are rendered again. The Apply button that had it is gone by then, and
// the focus would drop to the page, where Backspace deletes the selected
// component.
let pendingFocus: { key: string; until: number } | null = null;

export interface InlineTransformSettingsProps {
  propName: string;
  // The field that the badge of the prop names, if any. The settings leave
  // out the input that holds it (see inlineFieldInputName).
  fieldLabel: string | null;
  // What the badge says is done with the field ("Is set").
  hint: string | null;
  // The stored source of the prop: a transform.
  storedSource: PropSource | undefined;
}

/**
 * The settings of the transform of a linked prop, under its badge in the
 * Settings panel.
 *
 * A prop that holds a single transform shows its settings here: the
 * operator of a condition, the cases of a Mapping, the format of a date, the
 * default of a Fallback (see inlineTransformStep). They are collapsed to one
 * line that says what they are (see inlineSettingsSummary), and expand on
 * click. Expanded, they show the inputs of the step with the controls of the
 * transform panel (see AdapterStepsEditor), and the live preview of the
 * value.
 *
 * An edit is applied like in the panel: Apply is enabled once the preview of
 * the edited settings succeeded, so an incomplete or rejected transform is
 * never stored. Reset goes back to the stored settings. Every other
 * transform (a chain, a transform in a branch, a Compose text) is edited in
 * the transform panel, which "Advanced" opens: with the settings as they are
 * edited here, so that nothing is lost on the way.
 *
 * @see ui/src/components/form/components/drupal/LinkedFieldBox.tsx
 */
const InlineTransformSettings = ({
  propName,
  fieldLabel,
  hint,
  storedSource,
}: InlineTransformSettingsProps) => {
  const propSourceSuggestions = useContext(PropSourceSuggestionsContext);
  const adapterSuggestions = useMemo(
    () =>
      expandPropSuggestions(propSourceSuggestions, propName).filter(
        (item): item is AdapterSuggestion => !!item.adapter,
      ),
    [propSourceSuggestions, propName],
  );
  const propSchema = useMemo(
    () => propOutputSchema(adapterSuggestions),
    [adapterSuggestions],
  );
  const inputUIData = useInputUIData();
  const { selectedComponent } = inputUIData;
  const dispatch = useAppDispatch();
  const settingsKey = `${selectedComponent}:${propName}`;
  const label = humanizeInputName(propName);

  // The step that the settings show, and whether the panel can edit the
  // stored transform at all.
  const storedStep = useMemo(
    () => inlineTransformStep(storedSource, adapterSuggestions),
    [storedSource, adapterSuggestions],
  );
  const editable = useMemo(
    () => sourceToSteps(storedSource, adapterSuggestions) !== null,
    [storedSource, adapterSuggestions],
  );

  const [expanded, setExpanded] = useState(() =>
    expandedSettings.has(settingsKey),
  );
  const [draft, setDraft] = useState<AdapterStep[]>(() =>
    storedStep ? [storedStep] : [],
  );
  // Remounts the editor when the draft is seeded anew: its literal editors
  // keep local state.
  const [seedKey, setSeedKey] = useState(0);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentId = useId();

  const reseed = () => {
    setDraft(storedStep ? [storedStep] : []);
    setSeedKey((previous) => previous + 1);
    setApplyError(null);
  };
  // Another stored value (an Apply from the panel, an undo) is shown as it
  // is: what was edited here and not applied is dropped. The editor is
  // rendered anew, and a control that had the focus is gone: the focus stays
  // in the prop (see keepFocusInProp).
  const storedJson = JSON.stringify(storedSource ?? null);
  const seededFrom = useRef(storedJson);
  useEffect(() => {
    if (seededFrom.current !== storedJson) {
      seededFrom.current = storedJson;
      if (rootRef.current?.contains(document.activeElement)) {
        keepFocusInProp(propName);
      }
      setDraft(storedStep ? [storedStep] : []);
      setSeedKey((previous) => previous + 1);
      setApplyError(null);
    }
  }, [storedJson, storedStep, propName]);
  // A stored value without settings under the prop (an undo to a field that
  // is linked as it is) removes them, with the control that had the focus.
  // This runs before they leave the page.
  // The element that holds them is not always the same one (see the return
  // values below): it is found by its prop.
  useLayoutEffect(
    () => () => {
      if (
        document.activeElement?.closest(
          `[data-inline-settings="${CSS.escape(propName)}"]`,
        )
      ) {
        keepFocusInProp(propName);
      }
    },
    [propName],
  );

  // See pendingFocus.
  useEffect(() => {
    if (pendingFocus?.key === settingsKey && pendingFocus.until > Date.now()) {
      pendingFocus = null;
      toggleRef.current?.focus();
    }
  }, [settingsKey, storedJson]);

  const draftSource = useMemo(
    () => (draft.length > 0 ? stepsToSource(draft) : null),
    [draft],
  );
  const dirty = storedStep !== null && !sameSource(draftSource, storedSource);
  const preview = useAdapterPreview(
    expanded && storedStep !== null,
    draft,
    propName,
  );

  const toggle = () => {
    const next = !expanded;
    if (next) {
      expandedSettings.add(settingsKey);
    } else {
      expandedSettings.delete(settingsKey);
    }
    setExpanded(next);
  };
  const openAdvanced = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.dispatchEvent(
      new CustomEvent<OpenTransformPanelDetail>(OPEN_TRANSFORM_PANEL_EVENT, {
        bubbles: true,
        detail: { propName, steps: storedStep ? draft : null },
      }),
    );
  };
  const apply = async () => {
    if (!draftSource) {
      return;
    }
    setApplying(true);
    pendingFocus = { key: settingsKey, until: Date.now() + 10000 };
    try {
      const error = await dispatch(
        _linkPropToEntityValue({
          componentToUpdateId: selectedComponent,
          propName,
          newSource: draftSource,
          inputUIData,
        }),
      );
      if (error) {
        pendingFocus = null;
        setApplyError(normalizeError(error).message);
      }
    } finally {
      setApplying(false);
    }
  };
  const reset = () => {
    reseed();
    // Reset and Apply go: the toggle takes the focus.
    window.setTimeout(() => toggleRef.current?.focus(), 0);
  };
  // The editor's global hotkeys listen on the document and only skip form
  // fields: Backspace and Delete on a button or a select here would delete
  // the selected component. Undo and redo would drop the settings that are
  // not applied yet.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (
      event.key === 'Backspace' ||
      event.key === 'Delete' ||
      (dirty &&
        (event.metaKey || event.ctrlKey) &&
        ['z', 'y'].includes(event.key.toLowerCase()))
    ) {
      event.stopPropagation();
    }
  };

  if (!storedStep) {
    // A chain, a transform in a branch, a Compose text: the panel edits it.
    return editable ? (
      <Flex
        ref={rootRef}
        className={styles.settings}
        onKeyDown={onKeyDown}
        data-inline-settings={propName}
      >
        <Button
          size="1"
          variant="ghost"
          className={styles.advanced}
          aria-label={`Edit the transform of ${label} in the transform panel`}
          onClick={openAdvanced}
          data-testid={`inline-transform-advanced-${propName}`}
        >
          <MixerHorizontalIcon aria-hidden />
          Advanced…
        </Button>
      </Flex>
    ) : null;
  }

  const summary = inlineSettingsSummary(draft[0] ?? storedStep, propSchema);
  // The line says "Settings" where the badge already says it all ("Is set"),
  // and while the settings are shown.
  const line =
    expanded || summary.toLowerCase() === hint?.toLowerCase()
      ? 'Settings'
      : summary;
  return (
    <div
      ref={rootRef}
      className={styles.settings}
      onKeyDown={onKeyDown}
      data-inline-settings={propName}
      data-testid={`inline-transform-${propName}`}
      data-expanded={expanded || undefined}
    >
      <button
        ref={toggleRef}
        type="button"
        className={styles.toggle}
        aria-expanded={expanded}
        aria-controls={expanded ? contentId : undefined}
        aria-label={`Settings of ${label}: ${summary}${dirty ? ', not applied' : ''}`}
        title={summary}
        onClick={toggle}
        data-testid={`inline-transform-toggle-${propName}`}
      >
        {expanded ? (
          <ChevronDownIcon className={styles.chevron} aria-hidden />
        ) : (
          <ChevronRightIcon className={styles.chevron} aria-hidden />
        )}
        <span className={styles.summary}>{line}</span>
        {dirty && <span className={styles.unapplied}>Not applied</span>}
      </button>
      {expanded && (
        <div
          id={contentId}
          role="group"
          aria-label={`Settings of ${label}`}
          className={styles.body}
        >
          <AdapterStepsEditor
            key={seedKey}
            steps={draft}
            setSteps={setDraft}
            adapterSuggestions={adapterSuggestions}
            variant="inline"
            hiddenInput={fieldLabel ? inlineFieldInputName(draft[0]) : null}
            fieldLabel={fieldLabel}
            fallbackFocus={() => toggleRef.current}
          />
          {preview.available && (
            <AdapterPreviewRow
              preview={preview}
              testId={`inline-transform-preview-${propName}`}
            />
          )}
          {applyError && (
            <Text
              size="1"
              color="red"
              role="alert"
              className={styles.error}
              data-testid={`inline-transform-error-${propName}`}
            >
              The transform could not be applied: {applyError}
            </Text>
          )}
          <Flex align="center" justify="between" gap="2" wrap="wrap" mt="2">
            <Button
              size="1"
              variant="ghost"
              className={styles.advanced}
              aria-label={`Edit the transform of ${label} in the transform panel`}
              onClick={openAdvanced}
              data-testid={`inline-transform-advanced-${propName}`}
            >
              <MixerHorizontalIcon aria-hidden />
              Advanced…
            </Button>
            {dirty && (
              <Flex gap="2" ml="auto">
                <Button
                  size="1"
                  variant="outline"
                  disabled={applying}
                  onClick={reset}
                  data-testid={`inline-transform-reset-${propName}`}
                >
                  Reset
                </Button>
                <Button
                  size="1"
                  // Like the panel: only a value whose preview succeeded is
                  // applied.
                  disabled={!preview.complete || !preview.settled || applying}
                  onClick={apply}
                  data-testid={`inline-transform-apply-${propName}`}
                >
                  Apply
                </Button>
              </Flex>
            )}
          </Flex>
        </div>
      )}
    </div>
  );
};

export default InlineTransformSettings;
