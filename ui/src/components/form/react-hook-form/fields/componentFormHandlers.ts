import { useEffect } from 'react';

import { useAppSelector, useAppStore } from '@/app/hooks';
import {
  forgetPendingFormEdit,
  trackPendingFormEdit,
} from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import { FORM_TYPES } from '@/features/form/constants';
import {
  externalFieldUpdateComplete,
  selectIsFieldUpdatedExternally,
} from '@/features/form/formStateSlice';
import {
  isEvaluatedComponentModel,
  syncPropSourcesToResolvedValues,
} from '@/features/layout/layoutModelSlice';
import { notePreviewEdit } from '@/features/layout/preview/previewEdits';
import { setPreviewBackgroundUpdate } from '@/features/pagePreview/previewSlice';

import { getPropsValues } from './componentFormData';
import { ComponentPreviewUpdateEvent } from './componentPreviewEvents';

import type { UseFormReturn } from 'react-hook-form';
import type { PropsValues } from '@drupal-canvas/types';
import type { Dispatch } from '@reduxjs/toolkit';
import type { PendingFormEdit } from '@/components/form/react-hook-form/hooks/useDebouncedFormState';
import type { InputUIData } from '@/types/Form';

export const POLLED_BACKGROUND_TIMEOUT = 1000;

/**
 * A backend update that waits for POLLED_BACKGROUND_TIMEOUT after a real-time
 * preview update. Undo and redo flush it with flushPendingFormEdits().
 */
export interface PolledBackgroundUpdate extends PendingFormEdit {
  timer: number;
}

/**
 * Drops a field's backend update that waits for POLLED_BACKGROUND_TIMEOUT.
 */
export const cancelPolledBackgroundUpdate = (
  polledBackgroundUpdate: React.MutableRefObject<PolledBackgroundUpdate | null>,
) => {
  const update = polledBackgroundUpdate.current;
  if (update) {
    clearTimeout(update.timer);
    forgetPendingFormEdit(update);
    polledBackgroundUpdate.current = null;
  }
};

/**
 * Dependencies needed for component form state handling.
 * Provided by useComponentFormInputInfo and the component instance form.
 */
interface ComponentFormHandlerDependencies {
  dispatch: Dispatch;
  transforms: any;
  selectedComponentType: string;
  selectedComponent: string;
  propName: string;
  isScalarProp: boolean;
  polledBackgroundUpdate: React.MutableRefObject<PolledBackgroundUpdate | null>;
  component: any;
  patchComponent: (inputUiData: InputUIData, params: any) => void;
  editorFrameContext: string;
  version: string;
}

/**
 * Creates a form state handler for component instance forms.
 *
 * The returned function is called on every form state change and is responsible
 * for the full update pipeline:
 *   1. Convert form state → resolved prop values (via getPropsValues)
 *   2. Fire a client-side preview update event for scalar props
 *   3. Sync prop sources and PATCH the component to the backend
 */
export const createComponentFormStateHandler = (
  deps: ComponentFormHandlerDependencies,
) => {
  return (
    newFormState: PropsValues,
    newInputAndUiData: InputUIData,
    currFormState: PropsValues,
  ) => {
    // Apply (client-side) transforms for form state.
    const { propsValues: values, selectedModel } = getPropsValues(
      { ...currFormState, ...newFormState },
      newInputAndUiData,
      // If transforms are not available (typically because TransformsContext is
      // not available to the input), fall back to the transforms stored in the
      // global window object.
      Object.keys(deps.transforms || {}).length > 0
        ? deps.transforms
        : (window as any)._canvasTransforms[deps.selectedComponentType],
    );

    const resolved = { ...selectedModel.resolved, ...values };

    let backgroundPreviewUpdate = false;
    if (deps.isScalarProp) {
      // Fire an event to allow listeners to attempt real-time updates.
      const PreviewUpdateEvent = new ComponentPreviewUpdateEvent(
        deps.selectedComponent,
        deps.propName,
        resolved[deps.propName],
      );
      document.dispatchEvent(PreviewUpdateEvent);
      deps.dispatch(
        // Flag if any listeners were able to perform a real-time update.
        setPreviewBackgroundUpdate(
          PreviewUpdateEvent.getPreviewBackgroundUpdate(),
        ),
      );
      backgroundPreviewUpdate = PreviewUpdateEvent.getPreviewBackgroundUpdate();
      if (backgroundPreviewUpdate) {
        notePreviewEdit();
      }
    }

    if (isEvaluatedComponentModel(selectedModel) && deps.component) {
      // And then send data to backend - this will:
      // a) Trigger server-side validation/transformation (massaging of widget values)
      // b) Update both the preview and the model - see the pessimistic update
      //    in onQueryStarted in preview.ts
      // @see \Drupal\Core\Field\WidgetInterface::massageFormValues()
      const updateBackend = () => {
        deps.patchComponent(newInputAndUiData, {
          source: syncPropSourcesToResolvedValues(
            selectedModel.source,
            deps.component,
            resolved,
          ),
          resolved,
        });
      };
      if (backgroundPreviewUpdate) {
        cancelPolledBackgroundUpdate(deps.polledBackgroundUpdate);
        // If we're doing a background update, debounce that so we don't make
        // multiple requests for a single update. If we're not doing a
        // background preview update, we should schedule this immediately -
        // debouncing in withRHF will handle preventing this firing too
        // many times in succession.
        const polledUpdate: PolledBackgroundUpdate = {
          timer: setTimeout(
            () => polledUpdate.flush(),
            POLLED_BACKGROUND_TIMEOUT,
          ) as any as number,
          flush: () => {
            clearTimeout(polledUpdate.timer);
            forgetPendingFormEdit(polledUpdate);
            updateBackend();
          },
        };
        deps.polledBackgroundUpdate.current = polledUpdate;
        trackPendingFormEdit(polledUpdate);
        return;
      }
      updateBackend();
      return;
    }
    deps.patchComponent(newInputAndUiData, {
      ...selectedModel,
      resolved,
    });
  };
};

/**
 * Shows a value that an external update set in the form state in this field.
 *
 * updateExistingComponentValues() writes the value with
 * updateFieldValuesExternally(), so the form does not have to be rebuilt and
 * other fields keep their focus and unsent typing. This hook sets the value in
 * react-hook-form and clears the field's flag.
 *
 * The external value wins over the field's own pending write: pass
 * cancelPendingWrite to drop a write that waits for its debounce timeout, its
 * background update or Drupal AJAX to stop.
 *
 * @see propValuesToFormValues
 */
export const useRespondToComponentFormUpdates = (
  fieldName: string,
  rhfContext: UseFormReturn | null,
  dispatch: Dispatch,
  cancelPendingWrite: () => void,
) => {
  const formId = FORM_TYPES.COMPONENT_INSTANCE_FORM;
  const store = useAppStore();
  const isUpdated = useAppSelector((state) =>
    selectIsFieldUpdatedExternally(state, { formId, fieldName }),
  );
  useEffect(() => {
    if (!isUpdated || !rhfContext) {
      return;
    }
    cancelPendingWrite();
    rhfContext.setValue(
      fieldName,
      store.getState().formState[formId].values[fieldName],
      {
        shouldValidate: false,
        shouldDirty: false,
        shouldTouch: false,
      },
    );
    dispatch(externalFieldUpdateComplete({ formId, fieldName }));
  }, [
    isUpdated,
    fieldName,
    formId,
    rhfContext,
    dispatch,
    store,
    cancelPendingWrite,
  ]);
};
