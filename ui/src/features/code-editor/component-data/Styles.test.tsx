import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import {
  selectCodeComponentProperty,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import { initialState as configurationInitialState } from '@/features/configuration/configurationSlice';
import {
  authoredStyleParts,
  authoredStyles,
  splitStyles,
} from '@/features/styles/authoredStyles';

import Styles, {
  attributeSnippet,
  limitChips,
  withAdvanced,
  withChoice,
} from './Styles';

import type { StyleDefinition, StylesResponse } from '@/types/Styles';

// The style before the brand kit, as Component data > Styles edits it.
const definition = {
  options: [
    { id: 's', kind: 'option', folder: null, description: 'For lists.' },
    { id: 'm', kind: 'option', folder: null },
    { id: 'l', kind: 'option', folder: null },
    { id: 'xl', kind: 'option', folder: null },
    { id: 'canvas-color:1', kind: 'token', folder: 'Brand' },
    { id: 'canvas-color:2', kind: 'token', folder: 'Neutrals' },
  ],
  notOffered: {},
  custom: { type: 'length' },
} as unknown as StyleDefinition;

// The same style on a site whose brand kit turns off `s` and custom values.
const offered = {
  ...definition,
  options: definition.options.filter(({ id }) => id !== 's'),
  notOffered: { s: 'Small' },
  custom: null,
} as StyleDefinition;

describe('withChoice', () => {
  it('narrows, and drops a limit that allows everything again', () => {
    const limit = withChoice(definition, undefined, { option: 'xl' }, false);
    expect(limit).toEqual({ options: ['s', 'm', 'l'] });
    expect(withChoice(definition, limit, { option: 'xl' }, true)).toBe(
      undefined,
    );
  });

  it('keeps options this site’s brand kit hides', () => {
    expect(withChoice(definition, undefined, { option: 'm' }, false)).toEqual({
      options: ['s', 'l', 'xl'],
    });
  });

  it('keeps option IDs this site doesn’t know', () => {
    expect(
      withChoice(definition, { options: ['m', 'xxl'] }, { option: 'l' }, true),
    ).toEqual({ options: ['m', 'l', 'xxl'] });
    // Every known option is on, but the limit still names another one.
    expect(
      withChoice(
        definition,
        { options: ['s', 'm', 'l', 'xxl'] },
        { option: 'xl' },
        true,
      ),
    ).toEqual({ options: ['s', 'm', 'l', 'xl', 'xxl'] });
  });

  it('keeps folders this site doesn’t know, and matches folders in any case', () => {
    expect(
      withChoice(
        definition,
        { folders: ['Other'] },
        { folder: 'Brand' },
        false,
      ),
    ).toEqual({ folders: ['Other'] });
    expect(
      withChoice(
        definition,
        { folders: ['Other'] },
        { folder: 'Neutrals' },
        true,
      ),
    ).toEqual({ folders: ['Neutrals', 'Other'] });
    // Like the server: `brand` is the Brand folder.
    expect(
      withChoice(
        definition,
        { folders: ['brand', 'neutrals'] },
        { folder: 'Brand' },
        false,
      ),
    ).toEqual({ folders: ['Neutrals'] });
    expect(
      withChoice(
        definition,
        { folders: ['brand'] },
        { folder: 'Neutrals' },
        true,
      ),
    ).toBe(undefined);
  });

  it('keeps option order, and other parts of the limit', () => {
    const limit = { options: ['l'], colors: ['Navy'] };
    expect(withChoice(definition, limit, { option: 'm' }, true)).toEqual({
      options: ['m', 'l'],
      colors: ['Navy'],
    });
  });

  it('narrows folders and custom values', () => {
    const limit = withChoice(
      definition,
      undefined,
      { folder: 'Neutrals' },
      false,
    );
    expect(limit).toEqual({ folders: ['Brand'] });
    expect(withChoice(definition, limit, { custom: true }, false)).toEqual({
      folders: ['Brand'],
      custom: false,
    });
  });
});

describe('withAdvanced', () => {
  it('marks a style advanced next to its limit, and drops an empty one', () => {
    const limit = withAdvanced({ options: ['m'] }, true);
    expect(limit).toEqual({ options: ['m'], advanced: true });
    expect(withAdvanced(limit, false)).toEqual({ options: ['m'] });
    expect(withAdvanced(withAdvanced(undefined, true), false)).toBe(undefined);
  });

  it('survives narrowing the choices', () => {
    expect(
      withChoice(definition, { advanced: true }, { option: 'xl' }, false),
    ).toEqual({ advanced: true, options: ['s', 'm', 'l'] });
  });
});

describe('limitChips', () => {
  const chipIds = [
    'option:s',
    'option:m',
    'option:l',
    'option:xl',
    'folder:Brand',
    'folder:Neutrals',
    'custom',
  ];

  it('keeps the last choice on', () => {
    const chips = limitChips(definition, {
      options: ['l'],
      folders: [],
      custom: false,
    });
    const state = (id: string) => {
      const chip = chips.find((candidate) => candidate.id === id);
      return [chip?.on, chip?.disabled ?? false];
    };
    expect(chips.map(({ id }) => id)).toEqual(chipIds);
    expect(state('option:m')).toEqual([false, false]);
    expect(state('option:l')).toEqual([true, true]);
    expect(state('custom')).toEqual([false, false]);
    // An option's description goes with its chip, shown on hover.
    expect(chips.find(({ id }) => id === 'option:s')?.description).toBe(
      'For lists.',
    );
    expect(chips.find(({ id }) => id === 'option:m')?.description).toBe(
      undefined,
    );
    // Without what the site offers, nothing is marked.
    expect(chips.filter(({ note }) => note)).toEqual([]);
  });

  it('marks choices this site’s brand kit turns off, and keeps them toggleable', () => {
    const chips = limitChips(definition, undefined, offered);
    const chip = (id: string) => chips.find((candidate) => candidate.id === id);
    expect(chips.map(({ id }) => id)).toEqual(chipIds);
    expect(chip('option:s')).toMatchObject({ on: true, note: 'hidden here' });
    expect(chip('option:s')?.disabled).toBeFalsy();
    expect(chip('option:m')?.note).toBe(undefined);
    expect(chip('custom')).toMatchObject({ on: true, note: 'hidden here' });
  });

  it('shows a folder on whatever its case in the limit', () => {
    const chips = limitChips(definition, { folders: ['brand'] });
    expect(chips.find(({ id }) => id === 'folder:Brand')?.on).toBe(true);
    expect(chips.find(({ id }) => id === 'folder:Neutrals')?.on).toBe(false);
  });
});

describe('attributeSnippet', () => {
  const theme = (values: Record<string, string>) =>
    ({
      id: 'theme',
      options: Object.entries(values).map(([id, value]) => ({
        id,
        value,
        kind: 'option',
        attribute: 'data-theme',
      })),
    }) as unknown as StyleDefinition;

  it('reads the option ID when it is the value', () => {
    expect(attributeSnippet(theme({ dark: 'dark', light: 'light' }))).toBe(
      'data-theme={useStyleOptions().theme}',
    );
  });

  it('maps option IDs to values when they differ', () => {
    expect(attributeSnippet(theme({ dark_mode: 'dark', light: 'light' }))).toBe(
      'data-theme={{"dark_mode":"dark","light":"light"}[useStyleOptions().theme]}',
    );
  });

  it('maps every option the extension defines, also ones this site hides', () => {
    // Component data > Styles passes the style before the brand kit, so a
    // component keeps working on sites that offer `contrast`.
    const unbranded = theme({ dark_mode: 'dark', contrast: 'high-contrast' });
    expect(attributeSnippet(unbranded)).toBe(
      'data-theme={{"dark_mode":"dark","contrast":"high-contrast"}[useStyleOptions().theme]}',
    );
  });
});

describe('authoredStyles and splitStyles', () => {
  it('joins limits into a map only when a listed style has one', () => {
    expect(
      authoredStyles(['fill', 'gap'], { fill: { options: ['a'] } }),
    ).toEqual({ fill: { options: ['a'] }, gap: null });
    // `advanced` alone makes it a map too.
    expect(authoredStyles(['gap'], { gap: { advanced: true } })).toEqual({
      gap: { advanced: true },
    });
    expect(authoredStyles(['gap'], {})).toEqual(['gap']);
    // Limits of styles that are not listed are dropped.
    expect(authoredStyles(['gap'], { fill: { options: ['a'] } })).toEqual([
      'gap',
    ]);
    expect(authoredStyles('*')).toBe('*');
  });

  it('joins each part the same way', () => {
    expect(
      authoredStyleParts({
        heading: {
          label: 'Heading',
          styles: ['fill', 'text_size'],
          limits: { fill: { folders: ['Brand'] } },
        },
        body: { label: 'Body', styles: ['text_size'] },
      }),
    ).toEqual({
      heading: {
        label: 'Heading',
        styles: { fill: { folders: ['Brand'] }, text_size: null },
      },
      body: { label: 'Body', styles: ['text_size'] },
    });
  });

  it('splits a map into style IDs and limits, and back', () => {
    const map = { fill: { options: ['a'] }, gap: null };
    const split = splitStyles(map);
    expect(split).toEqual({
      styles: ['fill', 'gap'],
      limits: { fill: { options: ['a'] } },
    });
    expect(authoredStyles(split.styles, split.limits)).toEqual(map);
    // A list keeps the limits given with it.
    expect(splitStyles(['gap'])).toEqual({ styles: ['gap'], limits: {} });
    // Removing the last limit joins back to a list.
    expect(authoredStyles(['fill', 'gap'], {})).toEqual(['fill', 'gap']);
  });
});

describe('Styles', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const style = (id: string, optionIds: string[]) =>
    ({
      id,
      label: id,
      category: 'Layout',
      weight: 0,
      options: optionIds.map((optionId) => ({
        id: optionId,
        label: optionId.toUpperCase(),
        value: optionId,
        attribute: 'class',
        kind: 'option',
        folder: null,
        swatch: null,
      })),
      notOffered: {},
      custom: null,
    }) as unknown as StyleDefinition;
  const response = (
    styles: StyleDefinition[],
    hiddenStyles: Record<string, string> = {},
  ) =>
    ({
      active: true,
      styles,
      hiddenStyles,
      breakpoints: [],
      permissions: { use: true, administer: true, custom: true },
    }) as StylesResponse;

  it('edits limits against every option, and marks what the brand kit hides', async () => {
    const spacing = style('spacing', ['s', 'm', 'xl']);
    const shadow = style('shadow', ['soft']);
    // This site's brand kit turns off `xl`, and every shadow option.
    const branded = response(
      [
        {
          ...spacing,
          options: spacing.options.filter(({ id }) => id !== 'xl'),
          notOffered: { xl: 'XL' },
        },
      ],
      { shadow: 'shadow' },
    );
    const unbranded = response([spacing, shadow]);
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const { url } = new Request(input);
      const body = url.includes('unbranded=1') ? unbranded : branded;
      return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const store = makeStore({
      configuration: {
        ...configurationInitialState,
        baseUrl: 'http://localhost/',
      },
    });
    store.dispatch(setCodeComponentProperty(['styles', ['spacing', 'shadow']]));
    render(
      <AppWrapper store={store} location="/" path="/">
        <Styles />
      </AppWrapper>,
    );
    // Nothing is said while the definitions load.
    expect(screen.queryByText(/not enabled/)).not.toBeInTheDocument();

    const xl = await screen.findByTestId('canvas-option-chip-option:xl');
    await waitFor(() => expect(xl).toHaveTextContent('hidden here'));
    expect(xl).toBeEnabled();
    expect(
      screen.getByTestId('canvas-code-editor-style-shadow'),
    ).toHaveTextContent('Hidden on this site');

    await userEvent.click(screen.getByTestId('canvas-option-chip-option:s'));
    expect(
      selectCodeComponentProperty('styleLimits')(store.getState()),
    ).toEqual({ spacing: { options: ['m', 'xl'] } });
  });
});
