import { describe, expect, it } from 'vitest';

import {
  attributeSnippet,
  limitChips,
  withAdvanced,
  withChoice,
} from './Styles';

import type { StyleDefinition } from '@/types/Styles';

const definition = {
  options: [
    { id: 'm', kind: 'option', folder: null },
    { id: 'l', kind: 'option', folder: null },
    { id: 'xl', kind: 'option', folder: null },
    { id: 'canvas-color:1', kind: 'token', folder: 'Brand' },
    { id: 'canvas-color:2', kind: 'token', folder: 'Neutrals' },
  ],
  notOffered: { s: 'Small' },
  custom: { type: 'length' },
} as unknown as StyleDefinition;

describe('withChoice', () => {
  it('narrows, and drops a limit that allows everything again', () => {
    const limit = withChoice(definition, undefined, { option: 'xl' }, false);
    expect(limit).toEqual({ options: ['m', 'l'] });
    expect(withChoice(definition, limit, { option: 'xl' }, true)).toBe(
      undefined,
    );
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
    ).toEqual({ advanced: true, options: ['m', 'l'] });
  });
});

describe('limitChips', () => {
  it('shows withdrawn options, and keeps the last choice on', () => {
    const chips = limitChips(definition, {
      options: ['l'],
      folders: [],
      custom: false,
    });
    const state = (id: string) => {
      const chip = chips.find((candidate) => candidate.id === id);
      return [chip?.on, chip?.disabled ?? false];
    };
    expect(chips.map(({ id }) => id)).toEqual([
      'option:m',
      'option:l',
      'option:xl',
      'withdrawn:s',
      'folder:Brand',
      'folder:Neutrals',
      'custom',
    ]);
    expect(state('option:m')).toEqual([false, false]);
    expect(state('option:l')).toEqual([true, true]);
    expect(state('withdrawn:s')).toEqual([false, true]);
    expect(state('custom')).toEqual([false, false]);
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
});
