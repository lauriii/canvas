import { createSelector, createSlice } from '@reduxjs/toolkit';

import { FORM_TYPES } from '@/features/form/constants';

import type { PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '@/app/store';
import type { InputMessage } from '@/types/Form';

export interface FormState {
  values: Record<string, any>;
  errors: Record<string, InputMessage>;
  // Names of fields whose value an external update, such as from the AI
  // assistant, set in `values` and that react-hook-form does not show yet.
  // @see useRespondToComponentFormUpdates
  externalUpdates?: string[];
}

export interface FormStateSliceFormsState {
  [FORM_TYPES.COMPONENT_INSTANCE_FORM]: FormState;
  [FORM_TYPES.ENTITY_FORM]: FormState;
}

export interface FormStateSliceState extends FormStateSliceFormsState {
  currentComponent: string | undefined;
}

const emptyFormState = {
  values: {},
  errors: {},
};

export const initialState: FormStateSliceState = {
  currentComponent: undefined,
  [FORM_TYPES.COMPONENT_INSTANCE_FORM]: emptyFormState,
  [FORM_TYPES.ENTITY_FORM]: emptyFormState,
};

type ComponentId = string;

export type FormId = keyof FormStateSliceFormsState;

type SetFieldErrorPayload = {
  formId: FormId;
  fieldName: string;
  type: 'error' | 'warning' | 'info';
  message: string;
};

type ClearFieldErrorPayload = {
  formId: FormId;
  fieldName: string;
};

type RemoveFieldValuePayload = {
  formId: FormId;
  fieldName: string | string[];
};

type UpdateFieldValuesExternallyPayload = {
  formId: FormId;
  values: Record<string, any>;
};

type ExternalFieldUpdateCompletePayload = {
  formId: FormId;
  fieldName: string;
};

type SetFieldValuePayload = {
  formId: FormId;
  fieldName: string;
  value: any;
  updateSource?: boolean;
};

export const formStateSlice = createSlice({
  name: 'formState',
  initialState,
  reducers: (create) => ({
    setCurrentComponent: create.reducer(
      (state, action: PayloadAction<ComponentId>) => ({
        ...state,
        currentComponent: action.payload,
        [FORM_TYPES.COMPONENT_INSTANCE_FORM]: { errors: {}, values: {} },
      }),
    ),
    clearFieldValues: create.reducer(
      (state, action: PayloadAction<FormId>) => ({
        ...state,
        [action.payload]: { errors: {}, values: {} },
      }),
    ),
    setFieldError: create.reducer(
      (state, action: PayloadAction<SetFieldErrorPayload>) => ({
        ...state,
        [action.payload.formId]: {
          ...state[action.payload.formId],
          errors: {
            ...state[action.payload.formId].errors,
            [action.payload.fieldName]: {
              message: action.payload.message,
              type: action.payload.type,
            },
          },
        },
      }),
    ),
    clearFieldError: create.reducer(
      (state, action: PayloadAction<ClearFieldErrorPayload>) => {
        delete state[action.payload.formId].errors[action.payload.fieldName];
        return state;
      },
    ),
    setFieldValue: create.reducer(
      (state, action: PayloadAction<SetFieldValuePayload>) => {
        const newState = {
          ...state,
          [action.payload.formId]: {
            ...state[action.payload.formId],
            values: {
              ...state[action.payload.formId].values,
              [action.payload.fieldName]: action.payload.value,
            },
          },
        };
        // If this is flagged to update the source, we need to update the
        // serialized form_canvas_props value to reflect that.
        if (action.payload.updateSource) {
          const propsInfo = { ...state.component_instance_form.values }
            ?.form_canvas_props;
          try {
            const parsedPropsInfo = propsInfo && JSON.parse(propsInfo);
            if (parsedPropsInfo) {
              parsedPropsInfo.source[action.payload.fieldName] =
                action.payload.value.source;
              parsedPropsInfo.resolved[action.payload.fieldName] =
                action.payload.value.resolved;
              newState.component_instance_form.values.form_canvas_props =
                JSON.stringify(parsedPropsInfo);
            }
          } catch (e) {
            console.warn(
              'could not parse serialized canvas props, prop linking might fail',
            );
          }
        }

        return newState;
      },
    ),
    // Sets field values from outside the form, and flags the fields so that
    // they show the values without rebuilding the form.
    updateFieldValuesExternally: create.reducer(
      (state, action: PayloadAction<UpdateFieldValuesExternallyPayload>) => {
        const { formId, values } = action.payload;
        const fieldNames = Object.keys(values);
        return {
          ...state,
          [formId]: {
            ...state[formId],
            values: { ...state[formId].values, ...values },
            externalUpdates: [
              ...(state[formId].externalUpdates ?? []).filter(
                (fieldName) => !fieldNames.includes(fieldName),
              ),
              ...fieldNames,
            ],
          },
        };
      },
    ),
    externalFieldUpdateComplete: create.reducer(
      (state, action: PayloadAction<ExternalFieldUpdateCompletePayload>) => {
        const { formId, fieldName } = action.payload;
        return {
          ...state,
          [formId]: {
            ...state[formId],
            externalUpdates: (state[formId].externalUpdates ?? []).filter(
              (name) => name !== fieldName,
            ),
          },
        };
      },
    ),
    removeFieldValue: create.reducer(
      (state, action: PayloadAction<RemoveFieldValuePayload>) => {
        const formState = state[action.payload.formId];
        if (!formState?.values) {
          return state;
        }

        const fieldNames = Array.isArray(action.payload.fieldName)
          ? action.payload.fieldName
          : [action.payload.fieldName];

        const newValues = { ...formState.values };
        fieldNames.forEach((fieldName) => {
          delete newValues[fieldName];
        });

        return {
          ...state,
          [action.payload.formId]: {
            ...formState,
            values: newValues,
          },
        };
      },
    ),
  }),
  selectors: {
    selectCurrentComponent: (state) => state.currentComponent,
  },
});

export interface FieldIdentifier {
  formId: FormId;
  fieldName: string;
}

const selectFormStateForForm = (state: RootState, formId: FormId) => formId;
const selectFormState = (state: RootState) => state.formState;
const selectFieldIdentifiers = (
  state: RootState,
  fieldIdentifiers: FieldIdentifier,
) => fieldIdentifiers;

export const selectFormValues = createSelector(
  [selectFormState, selectFormStateForForm],
  (formState: FormStateSliceState, formId: FormId) =>
    formState[formId]?.values || {},
);

export const selectFieldValue = createSelector(
  [selectFormState, selectFieldIdentifiers],
  (formState: FormStateSliceState, identifiers: FieldIdentifier) =>
    formState[identifiers.formId]?.values[identifiers.fieldName] || null,
);

export const selectIsFieldUpdatedExternally = (
  state: RootState,
  { formId, fieldName }: FieldIdentifier,
) => !!state.formState[formId]?.externalUpdates?.includes(fieldName);

export const selectFieldError = createSelector(
  [selectFormState, selectFieldIdentifiers],
  (formState: FormStateSliceState, identifiers: FieldIdentifier) =>
    formState[identifiers.formId]?.errors[identifiers.fieldName] || null,
);

export const { selectCurrentComponent } = formStateSlice.selectors;

export const {
  setCurrentComponent,
  setFieldError,
  setFieldValue,
  clearFieldError,
  clearFieldValues,
  removeFieldValue,
  updateFieldValuesExternally,
  externalFieldUpdateComplete,
} = formStateSlice.actions;
