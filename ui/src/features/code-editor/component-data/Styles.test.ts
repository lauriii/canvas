import { describe, expect, it } from 'vitest';

import { withChoice } from './Styles';

import type { StyleDefinition } from '@/types/Styles';

const definition = {
  options: [
    { id: 'm', kind: 'option', folder: null },
    { id: 'l', kind: 'option', folder: null },
    { id: 'xl', kind: 'option', folder: null },
    { id: 'canvas-color:1', kind: 'token', folder: 'Brand' },
    { id: 'canvas-color:2', kind: 'token', folder: 'Neutrals' },
  ],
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
