// The props of a component instance form, as far as the transforms ("prop
// adapters") are concerned: each prop has its label with its "Add field"
// button (see PropLinker), and the badge of its link (see LinkedFieldBox) or its plain
// input, with the label and the description of its stored source. The
// server renders the form anew when a prop is linked or unlinked:
// here the elements of a prop are rendered anew when its stored source
// changes.
//
// A prop of several values gets its "Add field" button twice, as the server
// renders its form: with its label, and in the header of the table of its
// values (see canvas_stark_preprocess_field_multiple_value_form()).
//
// Test files mock the server with propAdapterMocks.ts.
// @see ui/src/components/ComponentInstanceForm.tsx
// @see ui/src/components/form/components/drupal/DrupalFormElementLabel.tsx
import { useState } from 'react';
import { vi } from 'vitest';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';
import { mocks } from '@tests/vitest/components/propAdapterMocks';
import {
  NOTICE_UUID,
  noticeLayout,
  noticeModel,
  noticeSourceDescription,
  noticeSourceLabel,
  noticeSuggestions,
} from '@tests/vitest/fixtures/propSources';

import { useAppSelector } from '@/app/hooks';
import { makeStore } from '@/app/store';
import LinkedFieldBox from '@/components/form/components/drupal/LinkedFieldBox';
import { PropLinkControllerProvider } from '@/components/form/components/drupal/PropLinkController';
import PropLinker from '@/components/form/components/drupal/PropLinker';
import PropSourceSuggestionsContext from '@/components/form/components/drupal/PropSourceSuggestionsContext';
import UndoRedo from '@/components/UndoRedo';
import { setCurrentComponent } from '@/features/form/formStateSlice';
import {
  isEvaluatedComponentModel,
  selectModel,
  setLayoutModel,
} from '@/features/layout/layoutModelSlice';

import type { NoticePropName } from '@tests/vitest/fixtures/propSources';
import type { AppStore } from '@/app/store';
import type { PropSource } from '@/features/layout/layoutModelSlice';

const PropField = ({
  propName,
  multivalue,
}: {
  propName: NoticePropName;
  multivalue: boolean;
}) => {
  const model = useAppSelector(selectModel)[NOTICE_UUID];
  const source =
    model && isEvaluatedComponentModel(model)
      ? model.source[propName]
      : undefined;
  const linked = !String(source?.sourceType).startsWith('static:');
  const inputId = `edit-${propName}`;
  return (
    <div data-testid={`prop-${propName}`}>
      <div className="canvas-linked-prop-label-wrapper">
        <label htmlFor={inputId}>{propName}</label>
        <PropLinker propName={propName} linked={linked} />
      </div>
      {multivalue && (
        <table>
          <thead>
            <tr>
              <th>
                <div className="canvas-linked-prop-label-wrapper--multiple-values">
                  <h4>{propName}</h4>
                  <PropLinker propName={propName} linked={linked} />
                </div>
              </th>
            </tr>
          </thead>
        </table>
      )}
      {linked ? (
        <LinkedFieldBox
          title={noticeSourceLabel(source)}
          sourceDescription={noticeSourceDescription(source)}
          propName={propName}
          description=""
        />
      ) : (
        <input
          id={inputId}
          defaultValue={String(model?.resolved[propName] ?? '')}
        />
      )}
    </div>
  );
};

// Renders a prop anew when its stored source changes, like the server renders
// the form anew, unless `remount` is false: its elements then get the new
// stored source.
const Prop = ({
  propName,
  multivalue,
  remount,
}: {
  propName: NoticePropName;
  multivalue: boolean;
  remount: boolean;
}) => {
  const model = useAppSelector(selectModel)[NOTICE_UUID];
  const key = remount
    ? JSON.stringify(
        model && isEvaluatedComponentModel(model)
          ? model.source[propName]
          : null,
      )
    : propName;
  return <PropField key={key} propName={propName} multivalue={multivalue} />;
};

// The props of the form. The editor mounts the whole form anew on every undo
// and redo (see ComponentInstanceForm.tsx): `remountForm` (set while the form
// is rendered) mounts all its props anew.
let remountForm = () => {};
const PropForm = ({
  propNames,
  multivalue,
  remount,
}: {
  propNames: NoticePropName[];
  multivalue: NoticePropName[];
  remount: boolean;
}) => {
  const [formKey, setFormKey] = useState(0);
  remountForm = () => setFormKey((key) => key + 1);
  return (
    <div key={formKey}>
      {propNames.map((propName) => (
        <Prop
          key={propName}
          propName={propName}
          multivalue={multivalue.includes(propName)}
          remount={remount}
        />
      ))}
    </div>
  );
};

// The route of the content template editor, with the entity whose values the
// preview shows.
const TEMPLATE_PATH =
  '/template/:entityType/:bundle/:viewMode/:previewEntityId';
const TEMPLATE_LOCATION = '/template/node/story/full/7';

// With `undoRedo`, the Undo and Redo buttons of the editor's top bar are
// rendered before the props. The props in `multivalue` hold several values.
// With `remount: false`, a prop is not rendered anew when its stored source
// changes (see Prop).
export const renderPropForm = (
  propNames: NoticePropName[],
  {
    store = makeStore(),
    undoRedo = false,
    multivalue = [],
    remount = true,
  }: {
    store?: AppStore;
    undoRedo?: boolean;
    multivalue?: NoticePropName[];
    remount?: boolean;
  } = {},
) => {
  store.dispatch(
    setLayoutModel({
      layout: noticeLayout(),
      model: { [NOTICE_UUID]: noticeModel() },
      updatePreview: false,
    }),
  );
  store.dispatch(setCurrentComponent(NOTICE_UUID));
  // The server stores a prop source, and evaluates it anew.
  mocks.storeSource = (propName, source, resolved) => {
    const state = store.getState().layoutModel.present;
    const model = state.model[NOTICE_UUID];
    if (!model || !isEvaluatedComponentModel(model)) {
      return;
    }
    store.dispatch(
      setLayoutModel({
        layout: state.layout,
        model: {
          ...state.model,
          [NOTICE_UUID]: {
            source: { ...model.source, [propName]: source as PropSource },
            resolved: { ...model.resolved, [propName]: resolved ?? 'Value' },
          },
        },
        updatePreview: false,
      }),
    );
  };
  // Timers are faked in these tests: the user waits for them.
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const result = render(
    <AppWrapper store={store} location={TEMPLATE_LOCATION} path={TEMPLATE_PATH}>
      {undoRedo && <UndoRedo />}
      <PropLinkControllerProvider>
        <PropSourceSuggestionsContext.Provider value={noticeSuggestions}>
          <PropForm
            propNames={propNames}
            multivalue={multivalue}
            remount={remount}
          />
        </PropSourceSuggestionsContext.Provider>
      </PropLinkControllerProvider>
    </AppWrapper>,
  );
  return {
    ...result,
    store,
    user,
    // Mounts the props of the form anew, as an undo or a redo does.
    remountForm: () => act(() => remountForm()),
  };
};

// The stored source of a prop.
export const storedSource = (store: AppStore, propName: NoticePropName) => {
  const model = store.getState().layoutModel.present.model[NOTICE_UUID];
  return model && isEvaluatedComponentModel(model)
    ? model.source[propName]
    : undefined;
};
