import { makeStore } from '@/app/store';
import {
  clearFieldError,
  clearFieldValues,
  externalFieldUpdateComplete,
  formStateSlice,
  initialState,
  setCurrentComponent,
  setFieldError,
  setFieldValue,
  updateFieldValuesExternally,
} from '@/features/form/formStateSlice';

const formId = 'component_instance_form';
const fieldName = 'b741';

describe('Form state slice 🔪', () => {
  it('Should set field value', () => {
    const state = formStateSlice.reducer(
      initialState,
      setFieldValue({
        formId,
        fieldName,
        value: "Okay, let's ride",
      }),
    );
    expect(state.component_instance_form.values).to.deep.eq({
      b741: "Okay, let's ride",
    });
  });

  it('Should set field error', () => {
    const state = formStateSlice.reducer(
      initialState,
      setFieldError({
        formId,
        fieldName,
        type: 'error',
        message: 'Its tempo paints my world in gray',
      }),
    );
    expect(state.component_instance_form.errors).to.deep.eq({
      b741: { type: 'error', message: 'Its tempo paints my world in gray' },
    });
  });

  it('Should clear field error', () => {
    const state = formStateSlice.reducer(
      {
        ...initialState,
        [formId]: {
          errors: {
            b741: {
              type: 'error',
              message: 'Its tempo paints my world in gray',
            },
          },
          values: {},
        },
      },
      clearFieldError({ formId, fieldName }),
    );
    expect(state.component_instance_form.errors).to.deep.eq({});
  });

  it('Should clear values', () => {
    const state = formStateSlice.reducer(
      {
        ...initialState,
        [formId]: {
          errors: {},
          values: {
            b741: "Okay, let's ride",
          },
        },
      },
      clearFieldValues(formId),
    );
    expect(state.component_instance_form.values).to.deep.eq({});
  });

  it('Should clear form state when component changes', () => {
    const store = makeStore({
      formState: {
        ...initialState,
        [formId]: {
          errors: {},
          values: {
            b741: "Okay, let's ride",
          },
        },
      },
    });
    expect(
      store.getState().formState.component_instance_form.values,
    ).to.deep.eq({
      b741: "Okay, let's ride",
    });
    store.dispatch(setCurrentComponent('clench-the-moment'));
    expect(
      store.getState().formState.component_instance_form.values,
    ).to.deep.eq({});
  });

  it('Should set field values externally and flag them until they are shown', () => {
    let state = formStateSlice.reducer(
      initialState,
      setFieldValue({ formId, fieldName: 'typed', value: 'Draft' }),
    );
    state = formStateSlice.reducer(
      state,
      updateFieldValuesExternally({
        formId,
        values: { [fieldName]: 'From AI', other: 'Also from AI' },
      }),
    );
    // A second update of the same field flags it once.
    state = formStateSlice.reducer(
      state,
      updateFieldValuesExternally({ formId, values: { [fieldName]: 'Later' } }),
    );
    expect(state.component_instance_form.values).to.deep.eq({
      typed: 'Draft',
      b741: 'Later',
      other: 'Also from AI',
    });
    expect(state.component_instance_form.externalUpdates).to.deep.eq([
      'other',
      fieldName,
    ]);

    state = formStateSlice.reducer(
      state,
      externalFieldUpdateComplete({ formId, fieldName }),
    );
    expect(state.component_instance_form.externalUpdates).to.deep.eq(['other']);
    // Selecting another component drops the flags with the values.
    state = formStateSlice.reducer(state, clearFieldValues(formId));
    expect(state.component_instance_form.externalUpdates).to.eq(undefined);
  });
});
