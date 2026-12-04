import { describe, expect, it } from 'vitest';

import {
  deserializeProps,
  deserializeSlots,
  serializeProps,
  serializeSlots,
} from '@/features/code-editor/utils/utils';

import type {
  CodeComponentPropSerialized,
  CodeComponentSlotSerialized,
} from '@/types/CodeComponent';

const image = (n: number) => ({
  src: `https://placehold.co/${n}00x${n}00.png`,
  width: n * 100,
  height: n * 100,
  alt: `Image ${n}`,
});

// Each prop is keyed by the machine name serializeProps derives from its title.
const serializedProps: Record<string, CodeComponentPropSerialized> = {
  heading: {
    title: 'Heading',
    type: 'string',
    examples: ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'],
  },
  count: {
    title: 'Count',
    type: 'integer',
    examples: [1, 2, 3],
  },
  ratio: {
    title: 'Ratio',
    type: 'number',
    examples: [1.5, 2.25, 3],
  },
  link: {
    title: 'Link',
    type: 'string',
    format: 'uri',
    examples: ['https://example.com', 'https://example.org'],
  },
  size: {
    title: 'Size',
    type: 'string',
    enum: ['small', 'large'],
    'meta:enum': { small: 'Small', large: 'Large' },
    examples: ['small', 'large'],
  },
  level: {
    title: 'Level',
    type: 'integer',
    enum: [1, 2, 3],
    'meta:enum': { 1: 'One', 2: 'Two', 3: 'Three' },
    examples: [2, 3],
  },
  tags: {
    title: 'Tags',
    type: 'array',
    items: { type: 'string' },
    examples: [
      ['a', 'b'],
      ['c', 'd', 'e'],
    ],
  },
  scores: {
    title: 'Scores',
    type: 'array',
    items: { type: 'integer' },
    examples: [[1, 2], [3]],
  },
  photo: {
    title: 'Photo',
    type: 'object',
    $ref: 'json-schema-definitions://canvas.module/image',
    examples: [image(1), image(2)],
  },
  gallery: {
    title: 'Gallery',
    type: 'array',
    items: {
      type: 'object',
      $ref: 'json-schema-definitions://canvas.module/image',
    },
    examples: [[image(1), image(2)], [image(3)]],
  },
};

describe('prop examples', () => {
  it('keeps every example through a deserialize and serialize round trip', () => {
    const props = deserializeProps(structuredClone(serializedProps));
    expect(serializeProps(props)).toEqual(serializedProps);
  });

  it('keeps every example when an unrelated prop is edited', () => {
    const props = deserializeProps(structuredClone(serializedProps));
    props.push({
      id: 'new-prop',
      name: 'Subtitle',
      type: 'string',
      example: 'New',
      derivedType: 'text',
    });
    const { subtitle, ...rest } = serializeProps(props);
    expect(subtitle.examples).toEqual(['New']);
    expect(rest).toEqual(serializedProps);
  });

  it('keeps the remaining examples when the first example is edited', () => {
    const props = deserializeProps(structuredClone(serializedProps));
    const heading = props.find((prop) => prop.name === 'Heading')!;
    heading.example = 'Edited';
    expect(serializeProps(props).heading.examples).toEqual([
      'Edited',
      'Second',
      'Third',
      'Fourth',
      'Fifth',
      'Sixth',
    ]);
  });

  it('only shows the first example in the form', () => {
    const props = deserializeProps(structuredClone(serializedProps));
    expect(props.find((prop) => prop.name === 'Heading')!.example).toBe(
      'First',
    );
    expect(props.find((prop) => prop.name === 'Tags')!.example).toEqual([
      'a',
      'b',
    ]);
  });

  it('drops the remaining examples when the first example is cleared', () => {
    const props = deserializeProps(structuredClone(serializedProps));
    const heading = props.find((prop) => prop.name === 'Heading')!;
    heading.example = '';
    expect(serializeProps(props).heading).not.toHaveProperty('examples');
  });
});

describe('slot examples', () => {
  const serializedSlots: Record<string, CodeComponentSlotSerialized> = {
    content: {
      title: 'Content',
      examples: ['<p>First</p>', '<p>Second</p>', '<p>Third</p>'],
    },
    footer: {
      title: 'Footer',
      examples: ['<p>Only</p>'],
    },
  };

  it('keeps every example through a deserialize and serialize round trip', () => {
    const slots = deserializeSlots(structuredClone(serializedSlots));
    expect(serializeSlots(slots)).toEqual(serializedSlots);
  });

  it('keeps the remaining examples when the first example is edited', () => {
    const slots = deserializeSlots(structuredClone(serializedSlots));
    slots[0].example = '<p>Edited</p>';
    expect(serializeSlots(slots).content.examples).toEqual([
      '<p>Edited</p>',
      '<p>Second</p>',
      '<p>Third</p>',
    ]);
  });

  it('drops the remaining examples when the first example is cleared', () => {
    const slots = deserializeSlots(structuredClone(serializedSlots));
    slots[0].example = '';
    expect(serializeSlots(slots).content).not.toHaveProperty('examples');
  });
});
