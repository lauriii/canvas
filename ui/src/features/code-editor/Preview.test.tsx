import { Provider } from 'react-redux';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  initialState,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import Preview from '@/features/code-editor/Preview';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';

import type { AppStore } from '@/app/store';

vi.mock('@/services/componentAndLayout', async () => ({
  ...(await vi.importActual('@/services/componentAndLayout')),
  useGetCodeComponentsQuery: vi.fn(),
}));

vi.mock('@/utils/drupal-globals', async () => ({
  ...(await vi.importActual('@/utils/drupal-globals')),
  getBaseUrl: () => '/',
  getCanvasSettings: () => ({ canvasModulePath: 'modules/canvas' }),
  getDrupal: () => ({ url: (path: string) => `/${path}` }),
  getDrupalSettings: () => ({}),
}));

vi.mock('@/services/icons', async () => ({
  ...(await vi.importActual('@/services/icons')),
  useIconPacksForResolution: () => [
    {
      id: 'pack_a',
      label: 'Pack A',
      description: '',
      iconCount: 1,
      icons: [
        { id: 'pack_a:star', name: 'star', label: 'Star', svg: '<svg/>' },
      ],
    },
  ],
}));

const mockCodeComponents = (codeComponents: Record<string, unknown>) => {
  (useGetCodeComponentsQuery as ReturnType<typeof vi.fn>).mockReturnValue({
    data: codeComponents,
  });
};

const makeStoreWithSource = (sourceCodeJs: string): AppStore =>
  makeStore({
    codeEditor: {
      ...initialState,
      codeComponent: {
        ...initialState.codeComponent,
        machineName: 'test_component',
        sourceCodeJs,
      },
    },
  });

const hook = "import { useTranslation } from 'drupal-canvas/react';\n";
const component = (body: string) =>
  `${hook}export default function Greeting() {\n  const { t } = useTranslation();\n  return ${body};\n}\n`;

const IMPORT_ERROR = /Could not import JS component of id: other_component/;
const SOURCE_WITH_IMPORT = `import Other from '@/components/other_component';
export default function Test() { return <Other />; }`;

describe('Preview', () => {
  beforeEach(() => {
    mockCodeComponents({ other_component: { machineName: 'other_component' } });
  });

  const renderPreview = (store: AppStore) => {
    // Create a new element for each render, as React skips rendering the same
    // element again.
    const ui = () => (
      <Provider store={store}>
        <Preview />
      </Provider>
    );
    const { rerender } = render(ui());
    return () => act(() => rerender(ui()));
  };

  it('reports invalid translatable strings, but not incomplete source code', async () => {
    mockCodeComponents({});
    // Parse errors are logged until the compiler reports them.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makeStore({});
    store.dispatch(setCodeComponentProperty(['machineName', 'greeting']));
    store.dispatch(
      setCodeComponentProperty([
        'sourceCodeJs',
        component("<p>{t('Hello')}</p>"),
      ]),
    );
    store.dispatch(setCodeComponentProperty(['compiledJs', '// compiled JS']));
    render(
      <AppWrapper store={store} location="/" path="/">
        <Preview />
      </AppWrapper>,
    );
    const preview = () => screen.queryByTitle('Canvas Code Editor Preview');
    const card = () =>
      screen.queryByText(
        'Error: The translatable strings could not be determined.',
      );
    expect(preview()).toBeInTheDocument();

    // While the user types, before the compiler catches up, the preview keeps
    // showing the last compiled result.
    for (const incomplete of [
      component("<p>{t('Hello')}</p"),
      component("<p>{t('Hello)}</p>"),
    ]) {
      await act(async () => {
        store.dispatch(setCodeComponentProperty(['sourceCodeJs', incomplete]));
      });
      expect(card()).not.toBeInTheDocument();
      expect(preview()).toBeInTheDocument();
    }

    await act(async () => {
      store.dispatch(
        setCodeComponentProperty(['sourceCodeJs', component("<p>{t('')}</p>")]),
      );
    });
    expect(card()).toBeInTheDocument();
    expect(
      screen.getByText(
        'Line 4, column 16: A translatable string must not be empty.',
      ),
    ).toBeInTheDocument();
    expect(preview()).not.toBeInTheDocument();
  });

  it('does not request an auto-save when the list of code components is refetched', () => {
    const store = makeStoreWithSource(SOURCE_WITH_IMPORT);
    const rerender = renderPreview(store);
    const { dataDependencies, importedJsComponents } =
      store.getState().codeEditor.codeComponent;
    expect(importedJsComponents).toEqual(['other_component']);

    // The code editor has no changes, for example, right after a publish.
    act(() => {
      store.dispatch({
        type: 'codeEditor/setStatus',
        payload: { needsAutoSave: false },
      });
    });
    mockCodeComponents({ other_component: { machineName: 'other_component' } });
    rerender();

    const { codeComponent, status } = store.getState().codeEditor;
    expect(codeComponent.dataDependencies).toBe(dataDependencies);
    expect(codeComponent.importedJsComponents).toBe(importedJsComponents);
    expect(status.needsAutoSave).toBe(false);
  });

  it('resolves single and multi-value icon props for the preview', () => {
    const store = makeStore({
      codeEditor: {
        ...initialState,
        codeComponent: {
          ...initialState.codeComponent,
          machineName: 'test_component',
          sourceCodeJs: 'export default function Test() { return null; }',
          compiledJs: '// compiled JS',
          props: [
            {
              id: 'one',
              name: 'Icon',
              type: 'string',
              derivedType: 'icon',
              example: 'pack_a:star',
            },
            {
              id: 'many',
              name: 'Icons',
              type: 'string',
              derivedType: 'icon',
              allowMultiple: true,
              example: ['pack_a:star', 'gone:icon'],
            },
          ],
        },
      },
    });
    renderPreview(store);
    const srcDoc =
      screen.getByTitle('Canvas Code Editor Preview').getAttribute('srcdoc') ??
      '';
    const propValues = JSON.parse(
      srcDoc.match(
        /id="canvas-code-editor-preview-data"[^>]*>(.*?)<\/script>/s,
      )?.[1] ?? '{}',
    ).propValues;
    const star = { id: 'pack_a:star', svg: '<svg/>' };
    expect(propValues).toEqual({ icon: star, icons: [star, null] });
  });

  it('updates the import error when the list of code components changes', () => {
    mockCodeComponents({});
    const rerender = renderPreview(makeStoreWithSource(SOURCE_WITH_IMPORT));
    expect(screen.getByText(IMPORT_ERROR)).toBeInTheDocument();

    mockCodeComponents({ other_component: { machineName: 'other_component' } });
    rerender();
    expect(screen.queryByText(IMPORT_ERROR)).not.toBeInTheDocument();
  });
});
