/**
 * The text of a preview error, and the step, pill or branch it is about.
 */

import { inputLabel } from './catalog';
import { stepsToSource } from './chain';
import { transformPillName } from './combine';

import type { AdapterStep } from './types';

// Names the part of the steps that a preview error is about, from the path
// that the server reports with it: the adapter IDs and input names on the way
// to the transform that failed, outermost first, then the input that failed
// (e.g. `['fallback', 'value', 'combine', 'text_2', 'format_number',
// 'number']`). The outermost transform is the last step, and the input of a
// step that holds the previous step leads to that step.
//
// Returns, e.g., "Step 1 (Compose text), pill “Format number”", "Step 2
// (Equals), the transform of Else (Format date)", "Step 3 (Fallback)"; or
// null when the error is about the value as a whole (an empty path), about
// the only step and not about a pill or branch of it, or when the path does
// not match the steps (they changed since the preview was requested). A
// deeper tree than the panel edits is named by the nearest step, pill or
// branch.
export const previewErrorLocation = (
  steps: AdapterStep[],
  path: string[],
): string | null => {
  if (path.length === 0 || steps.length === 0) {
    return null;
  }
  // Each step's serialized source, the whole chain up to it.
  const sources = steps.map((step, index) =>
    stepsToSource(steps.slice(0, index + 1)),
  );
  let stepIndex = steps.length - 1;
  let position = 0;
  while (path[position] === steps[stepIndex].adapter.id) {
    const step = steps[stepIndex];
    const stepName =
      steps.length > 1 ? `Step ${stepIndex + 1} (${step.label})` : step.label;
    const inputName = path[position + 1];
    // The error is about this step itself, or about one of its own inputs:
    // the message says which input.
    const isNested = path.length > position + 2;
    if (!isNested) {
      return steps.length > 1 ? stepName : null;
    }
    const inputSource = JSON.stringify(
      sources[stepIndex]?.adapterInputs[inputName],
    );
    // The input that holds the previous step: the error is in that step.
    if (
      stepIndex > 0 &&
      inputSource === JSON.stringify(sources[stepIndex - 1])
    ) {
      stepIndex -= 1;
      position += 2;
      continue;
    }
    // A transform pill of a Compose text.
    const parts = step.parts ?? [];
    const pillIndex = parts.findIndex(
      (part) =>
        part.kind === 'transform' &&
        JSON.stringify(stepsToSource([part.step])) === inputSource,
    );
    if (pillIndex !== -1) {
      return `${stepName}, pill “${transformPillName(parts, pillIndex)}”`;
    }
    // The transform in a branch.
    const nested = step.bindings[inputName]?.nested;
    if (step.bindings[inputName]?.mode === 'transform' && nested) {
      const slot = step.adapter.inputs.find((item) => item.name === inputName);
      const branchLabel = inputLabel(slot ?? { name: inputName });
      return `${stepName}, the transform of ${branchLabel} (${nested.label})`;
    }
    // A transform that the panel keeps as it is stored, without editing it:
    // the step that holds it.
    return steps.length > 1 ? stepName : null;
  }
  return null;
};

// The text of the errors of a preview response, each with the part of the
// steps it is about. The endpoint's own 422 has `{message, path}` errors. The
// API's exception handler answers other errors (e.g. a 403 when the author may
// not view a field that a step reads, a 400 for a malformed request) with
// strings.
// @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
export const previewErrorText = (
  steps: AdapterStep[],
  errors: ReadonlyArray<string | { message: string; path?: string[] }>,
): string =>
  errors
    .map((error) => {
      if (typeof error === 'string') {
        return error;
      }
      const location = Array.isArray(error.path)
        ? previewErrorLocation(steps, error.path)
        : null;
      return location ? `${location}: ${error.message}` : error.message;
    })
    .join(' ');
