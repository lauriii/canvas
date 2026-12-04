import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Cross2Icon } from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import { Box, Button, Flex, Text } from '@radix-ui/themes';

import {
  AdapterPreviewRow,
  useAdapterPreview,
} from './adapters/AdapterPreview';
import { AdapterStepsEditor } from './adapters/AdapterStepsEditor';
import {
  humanizeInputName,
  isAdapterConfigurable,
  normalizeChainSteps,
  propOutputSchema,
  stepsOutcome,
  stepsToSource,
} from './adapterSource';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { AdapterStep, AdapterSuggestion } from './adapterSource';

import styles from './AdapterConfigPanel.module.css';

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
  // field menu of the prop (see PropLinker). A field picked there replaces
  // the steps, or the field of their first step, with `replaceSteps`.
  renderFieldRow?: (
    steps: AdapterStep[],
    replaceSteps: (steps: AdapterStep[]) => void,
  ) => React.ReactNode;
  // The field that the field row names for the steps being edited, if any:
  // the first step does not show a control of its own for it (see
  // AdapterStepsEditor's `fieldAbove`).
  fieldRowSource?: (steps: AdapterStep[]) => PropSource | undefined;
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
  fieldRowSource,
  field,
}: AdapterConfigPanelProps) => {
  const [steps, setSteps] = useState<AdapterStep[]>(initialSteps);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  // Incremented each time the panel is (re)seeded. Used as the key of the
  // editor so literal editor components with local state (e.g.
  // InputChoiceSelect's custom mode) remount instead of leaking state between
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
  const titleId = useId();
  const conditionContext = useMemo(
    () => ({
      suggestions: adapterSuggestions.filter((item) =>
        isAdapterConfigurable(item.adapter),
      ),
      propSchema: propOutputSchema(adapterSuggestions),
    }),
    [adapterSuggestions],
  );
  // The title says what the prop will show: "Visible: Sponsor is set". It
  // is the label of the prop until the steps read a field.
  const propLabel = humanizeInputName(propName);
  const outcome = stepsOutcome(steps, conditionContext);

  // Steps that the field row puts in place of the ones being edited: the
  // editor remounts, as for a new seed, but what the panel opened with stays
  // the same.
  const replaceSteps = (next: AdapterStep[]) => {
    setSteps(normalizeChainSteps(next));
    setSeedKey((previous) => previous + 1);
  };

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
        // The name stays the same while the steps change: the title, which
        // says what the steps do, describes the panel.
        aria-label={`Transform ${propLabel}`}
        aria-describedby={titleId}
        data-testid="adapter-config-panel"
      >
        {/* Panel header */}
        <Flex justify="between" align="center" className={styles.panelHeader}>
          <Text
            id={titleId}
            size="1"
            weight="medium"
            className={styles.panelLabel}
            data-testid="adapter-panel-title"
          >
            {outcome === null ? propLabel : `${propLabel}: ${outcome}`}
          </Text>
          <Popover.Close aria-label="Close">
            <Cross2Icon />
          </Popover.Close>
        </Flex>
        {renderFieldRow?.(steps, replaceSteps)}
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
            fieldAbove={fieldRowSource?.(steps)}
          />
        </Box>
        {/* A field without a transform has nothing to preview. */}
        {steps.length > 0 && preview.available && (
          <AdapterPreviewRow
            preview={preview}
            propName={propName}
            propSchema={conditionContext.propSchema}
          />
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
