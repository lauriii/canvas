import { describe, expect, it } from 'vitest';

import {
  codeEditorSlice,
  initializeCodeEditor,
  removeProp,
  updateProp,
} from '@/features/code-editor/codeEditorSlice';

import type { CodeComponent } from '@/types/CodeComponent';

const { reducer } = codeEditorSlice;

const initialized = () =>
  reducer(
    undefined,
    initializeCodeEditor({
      codeComponent: {
        machineName: 'cta',
        name: 'CTA',
        props: [
          { id: 'a', name: 'Show buttons', type: 'boolean' },
          { id: 'b', name: 'Button style', type: 'string' },
        ],
        slots: [],
        // As the site returns them: conditions JSON-encoded.
        styleParts: {
          button: {
            label: 'Button',
            styles: ['radius'],
            limits: { radius: { visible_if: '{"buttonStyle":"solid"}' } },
            visible_if: '{"showButtons":true}',
          },
        },
      } as unknown as CodeComponent,
      globalAssetLibrary: {} as never,
      brandKit: {} as never,
    }),
  );

describe('style conditions in the code editor', () => {
  it('follow a renamed prop', () => {
    const state = reducer(
      initialized(),
      updateProp({ id: 'a', updates: { name: 'Has buttons' } }),
    );
    expect(state.codeComponent.styleParts?.button.visible_if).toEqual({
      hasButtons: true,
    });
  });

  it('drop a removed prop', () => {
    const state = reducer(initialized(), removeProp({ propId: 'b' }));
    expect(state.codeComponent.styleParts?.button.limits?.radius).toEqual({});
  });
});
