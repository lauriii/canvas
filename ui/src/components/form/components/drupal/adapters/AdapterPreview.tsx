import { useEffect, useMemo, useRef } from 'react';
import { useParams } from 'react-router';
import { Box, Flex, Text } from '@radix-ui/themes';

import useInputUIData from '@/hooks/useInputUIData';
import { usePreviewPropSourceMutation } from '@/services/componentAndLayout';

import { stepsToSource } from './model/chain';
import { optimisticCombineValue } from './model/combine';
import { previewErrorText } from './model/previewErrors';
import { isChainComplete } from './model/steps';
import { propValueText } from './model/values';

import type { PropSourcePreviewErrorResponse } from '@/services/componentAndLayout';
import type { AdapterStep, SlotSchema } from './model/types';

import styles from '../AdapterConfigPanel.module.css';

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
  // Whether the preview of the current configuration is debounced or in
  // flight.
  pending: boolean;
  // Whether the error, value or `hasValue` below belong to an earlier
  // configuration, while the current one is pending. They stay shown until
  // the new result replaces them, so the row does not jump at every pause in
  // typing. A Compose text whose literal text changed is not stale: its
  // value is known before the server confirms it (optimisticCombineValue).
  stale: boolean;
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
  const available = !!entityType && !!previewEntityId;
  const current =
    !available ||
    (!previewState.isLoading &&
      JSON.stringify(previewState.originalArgs?.source) === serializedJson);
  const previewSettled = current && (!available || previewState.isSuccess);

  // The last result, of this configuration or an earlier one.
  const last = useRef<
    Pick<AdapterPreview, 'error' | 'value' | 'hasValue'> & { source?: unknown }
  >({ error: null, value: undefined, hasValue: false });
  if (previewState.isSuccess || previewState.isError) {
    last.current = {
      error: previewError,
      value: previewState.data?.value,
      hasValue: !!previewState.data,
      source: previewState.originalArgs?.source,
    };
  }
  const pending = complete && !current;
  const { source: lastSource, ...shown } = last.current;
  const optimistic =
    pending && shown.hasValue && serializedJson
      ? optimisticCombineValue(
          lastSource,
          shown.value,
          JSON.parse(serializedJson),
        )
      : undefined;

  return {
    available,
    complete,
    settled: previewSettled,
    pending,
    stale: pending && optimistic === undefined,
    ...shown,
    ...(optimistic !== undefined && { value: optimistic }),
  };
};

// The value of the preview as the author reads it (see propValueText), with
// the value as it is stored in a tooltip and for assistive technology.
const PreviewValue = ({
  value,
  propName,
  propSchema,
}: {
  value: unknown;
  propName: string;
  propSchema?: SlotSchema;
}) => {
  const { text, raw } = propValueText(value, propSchema, propName);
  return (
    <Text
      size="1"
      className={styles.previewValue}
      title={raw ?? undefined}
      data-testid="adapter-preview-value"
    >
      {text}
      {raw !== null && <span className="visually-hidden"> ({raw})</span>}
    </Text>
  );
};

// The row that shows the live preview of a value. `propName` and
// `propSchema` say what a value means for the prop.
//
// While the preview of the current configuration is pending, the last result
// stays, dimmed, or the value it is known to have (see AdapterPreview::stale);
// "Evaluating…" shows only while there is no result yet.
//
// With `announce`, the message of the row (the value, the error, or why there
// is none) is a live region that a screen reader reads out as it changes.
// The label of the row and "Evaluating…" are outside of it: each change of
// the value is read once, without them. The input with field tokens does not
// announce: its preview runs anew at every pause in typing.
export const AdapterPreviewRow = ({
  preview,
  testId = 'adapter-preview',
  propName = '',
  propSchema,
  announce = false,
}: {
  preview: AdapterPreview;
  testId?: string;
  propName?: string;
  propSchema?: SlotSchema;
  announce?: boolean;
}) => {
  const hasResult = preview.hasValue || !!preview.error;
  const evaluating = preview.pending && !hasResult;
  return (
    <Flex
      direction="column"
      gap="1"
      className={styles.previewRow}
      data-testid={testId}
    >
      <Text size="1" weight="bold">
        Preview
      </Text>
      {evaluating && (
        <Text size="1" color="gray">
          Evaluating…
        </Text>
      )}
      <Box
        role={announce ? 'status' : undefined}
        aria-live={announce ? 'polite' : undefined}
        aria-busy={preview.pending || undefined}
        className={preview.stale ? styles.previewStale : undefined}
      >
        {evaluating ? null : !preview.complete ? (
          <Text size="1" color="gray">
            Configure all required inputs to see a preview.
          </Text>
        ) : preview.error ? (
          <Text size="1" color="red" className={styles.previewValue}>
            {preview.error}
          </Text>
        ) : preview.hasValue ? (
          <PreviewValue
            value={preview.value}
            propName={propName}
            propSchema={propSchema}
          />
        ) : null}
      </Box>
    </Flex>
  );
};
