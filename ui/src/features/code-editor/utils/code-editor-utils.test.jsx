/* cspell:ignore Mycomponentname HelloWorldexample */
/* eslint-disable vitest/expect-expect */
import { describe, expect, it } from 'vitest';
import { parse } from '@babel/parser';
import fixtureProps from '@tests/fixtures/code-component-props.json';
import fixtureSlots from '@tests/fixtures/code-component-slots.json';

import {
  getDataDependenciesFromAst,
  getImportsFromAst,
} from '@/features/code-editor/utils/ast-utils';
import {
  deserializeCodeComponent,
  deserializeProps,
  deserializeRequired,
  deserializeSlots,
  formatToValidImportName,
  getPropValuesForPreview,
  serializeDataDependencies,
  serializeProps,
  serializeRequired,
  serializeSlots,
} from '@/features/code-editor/utils/utils';
import {
  authoredStyleParts,
  authoredStyles,
} from '@/features/styles/authoredStyles';

const {
  deserialized: deserializedPropsFixture,
  serialized: serializedPropsFixture,
} = fixtureProps;

const {
  deserialized: deserializedSlotsFixture,
  serialized: serializedSlotsFixture,
} = fixtureSlots;

/**
 * Custom matcher for serialized props
 */
function matchSerializedProps(received, fixtureKeys) {
  const expected = {};
  fixtureKeys.forEach((prop) => {
    expected[prop] = serializedPropsFixture[prop];
  });

  expect(received).toEqual(expected);
}

/**
 * Custom matcher for deserialized props
 */
function matchDeserializedProps(received, propIndices) {
  // Deserialized props should be an array
  expect(Array.isArray(received)).toBe(true);

  // Get the expected values from the fixture using the provided indices
  const expected = [];
  propIndices.forEach((index) => {
    expected.push(deserializedPropsFixture[index]);
  });

  // Check that each deserialized prop has an `id` key with a string in it
  received.forEach((prop) => {
    expect(prop).toHaveProperty('id');
    expect(typeof prop.id).toBe('string');
  });

  // Compare the rest of the props by removing IDs first
  const actualWithoutIds = received.map((prop) => {
    const { id, ...rest } = prop;
    return rest;
  });
  const expectedWithoutIds = expected.map((prop) => {
    const { id, ...rest } = prop;
    return rest;
  });

  expect(actualWithoutIds).toEqual(expectedWithoutIds);
}

describe('Code editor utilities', () => {
  describe('serialize props', () => {
    it('of type text', () => {
      const result = serializeProps([
        deserializedPropsFixture[0],
        deserializedPropsFixture[1],
      ]);
      matchSerializedProps(result, [
        'stringWithNoExampleValue',
        'stringWithExampleValue',
      ]);
    });

    it('of type integer', () => {
      const result = serializeProps([
        deserializedPropsFixture[2],
        deserializedPropsFixture[3],
      ]);
      matchSerializedProps(result, [
        'integerWithNoExampleValue',
        'integerWithExampleValue',
      ]);
    });

    it('of type number', () => {
      const result = serializeProps([
        deserializedPropsFixture[4],
        deserializedPropsFixture[5],
      ]);
      matchSerializedProps(result, [
        'numberWithNoExampleValue',
        'numberWithExampleValue',
      ]);
    });

    it('of type boolean', () => {
      const result = serializeProps([
        deserializedPropsFixture[6],
        deserializedPropsFixture[7],
      ]);
      matchSerializedProps(result, [
        'booleanWithExampleValueTrue',
        'booleanWithExampleValueFalse',
      ]);
    });

    it('of type text list', () => {
      const result = serializeProps([
        deserializedPropsFixture[8],
        deserializedPropsFixture[9],
      ]);
      matchSerializedProps(result, [
        'textListWithNoExampleValue',
        'textListWithExampleValue',
      ]);
    });

    it('of type integer list', () => {
      const result = serializeProps([
        deserializedPropsFixture[10],
        deserializedPropsFixture[11],
      ]);
      matchSerializedProps(result, [
        'integerListWithNoExampleValue',
        'integerListWithExampleValue',
      ]);
    });

    it('of type formatted text', () => {
      const result = serializeProps([
        deserializedPropsFixture[12],
        deserializedPropsFixture[13],
      ]);
      matchSerializedProps(result, [
        'formattedTextWithNoExampleValue',
        'formattedTextWithExampleValue',
      ]);
    });

    it('of type date', () => {
      const result = serializeProps([
        deserializedPropsFixture[24],
        deserializedPropsFixture[25],
      ]);
      matchSerializedProps(result, [
        'dateWithNoExampleValue',
        'dateWithExampleValue',
      ]);
    });

    it('of type dateTime', () => {
      const result = serializeProps([
        deserializedPropsFixture[26],
        deserializedPropsFixture[27],
      ]);
      matchSerializedProps(result, [
        'dateTimeWithNoExampleValue',
        'dateTimeWithExampleValue',
      ]);
    });

    it('of type video gallery (multi-value)', () => {
      const result = serializeProps([
        deserializedPropsFixture[28],
        deserializedPropsFixture[29],
      ]);
      matchSerializedProps(result, [
        'videoGalleryWithNoExampleValue',
        'videoGalleryWithExampleValue',
      ]);
    });

    it('of type document', () => {
      const result = serializeProps([
        deserializedPropsFixture[30],
        deserializedPropsFixture[31],
      ]);
      matchSerializedProps(result, [
        'documentWithNoExampleValue',
        'documentWithExampleValue',
      ]);
    });

    it('of type document library (multi-value)', () => {
      const result = serializeProps([
        deserializedPropsFixture[32],
        deserializedPropsFixture[33],
      ]);
      matchSerializedProps(result, [
        'documentLibraryWithNoExampleValue',
        'documentLibraryWithExampleValue',
      ]);
    });
  });

  describe('deserialize props', () => {
    it('of type text', () => {
      const result = deserializeProps([
        serializedPropsFixture.stringWithNoExampleValue,
        serializedPropsFixture.stringWithExampleValue,
      ]);
      matchDeserializedProps(result, [0, 1]);
    });

    it('of type integer', () => {
      const result = deserializeProps([
        serializedPropsFixture.integerWithNoExampleValue,
        serializedPropsFixture.integerWithExampleValue,
      ]);
      matchDeserializedProps(result, [2, 3]);
    });

    it('of type number', () => {
      const result = deserializeProps([
        serializedPropsFixture.numberWithNoExampleValue,
        serializedPropsFixture.numberWithExampleValue,
      ]);
      matchDeserializedProps(result, [4, 5]);
    });

    it('of type boolean', () => {
      const result = deserializeProps([
        serializedPropsFixture.booleanWithExampleValueTrue,
        serializedPropsFixture.booleanWithExampleValueFalse,
      ]);
      matchDeserializedProps(result, [6, 7]);
    });

    it('of type text list', () => {
      const result = deserializeProps([
        serializedPropsFixture.textListWithNoExampleValue,
        serializedPropsFixture.textListWithExampleValue,
      ]);
      matchDeserializedProps(result, [8, 9]);
    });

    it('of type integer list', () => {
      const result = deserializeProps([
        serializedPropsFixture.integerListWithNoExampleValue,
        serializedPropsFixture.integerListWithExampleValue,
      ]);
      matchDeserializedProps(result, [10, 11]);
    });

    it('of type formatted text', () => {
      const result = deserializeProps([
        serializedPropsFixture.formattedTextWithNoExampleValue,
        serializedPropsFixture.formattedTextWithExampleValue,
      ]);
      matchDeserializedProps(result, [12, 13]);
    });

    it('of type image', () => {
      const result = deserializeProps([
        serializedPropsFixture.imageWithNoExampleValue,
        serializedPropsFixture.imageWithExampleValue,
      ]);
      matchDeserializedProps(result, [14, 15]);
    });

    it('of type video', () => {
      const result = deserializeProps([
        serializedPropsFixture.videoWithNoExampleValue,
        serializedPropsFixture.videoWithExampleValue,
      ]);
      matchDeserializedProps(result, [22, 23]);
    });

    it('of type video gallery (multi-value)', () => {
      const result = deserializeProps([
        serializedPropsFixture.videoGalleryWithNoExampleValue,
        serializedPropsFixture.videoGalleryWithExampleValue,
      ]);
      matchDeserializedProps(result, [28, 29]);
    });

    it('of type document', () => {
      const result = deserializeProps([
        serializedPropsFixture.documentWithNoExampleValue,
        serializedPropsFixture.documentWithExampleValue,
      ]);
      matchDeserializedProps(result, [30, 31]);
    });

    it('of type document library (multi-value)', () => {
      const result = deserializeProps([
        serializedPropsFixture.documentLibraryWithNoExampleValue,
        serializedPropsFixture.documentLibraryWithExampleValue,
      ]);
      matchDeserializedProps(result, [32, 33]);
    });

    it('of type link', () => {
      const result = deserializeProps([
        serializedPropsFixture.relativePathLinkWithNoExampleValue,
        serializedPropsFixture.relativePathLinkWithExampleValue,
        serializedPropsFixture.fullUrlLinkWithNoExampleValue,
        serializedPropsFixture.fullUrlLinkWithExampleValue,
      ]);
      matchDeserializedProps(result, [16, 17, 18, 19]);
    });

    it('of type date', () => {
      const result = deserializeProps([
        serializedPropsFixture.dateWithNoExampleValue,
        serializedPropsFixture.dateWithExampleValue,
      ]);
      matchDeserializedProps(result, [24, 25]);
    });

    it('of type dateTime', () => {
      const result = deserializeProps([
        serializedPropsFixture.dateTimeWithNoExampleValue,
        serializedPropsFixture.dateTimeWithExampleValue,
      ]);
      matchDeserializedProps(result, [26, 27]);
    });

    describe('backwards compatibility: clears stale formattedText fields on type switch', () => {
      // Before the fix in https://www.drupal.org/i/3583386, switching away from
      // 'formattedText' did not clear contentMediaType / x-formatting-context.
      // Those stale fields were saved to config and caused props to incorrectly
      // re-derive as 'formattedText' on reload. The tests below verify that
      // deserializeProps repairs that corrupted data.
      it.each([
        {
          label: 'date (format: date)',
          serialized: {
            title: 'Publish Date',
            type: 'string',
            format: 'date',
            contentMediaType: 'text/html',
            'x-formatting-context': 'block',
          },
          expectedDerivedType: 'date',
          expectedFormat: 'date',
        },
        {
          label: 'date (format: date-time)',
          serialized: {
            title: 'Created At',
            type: 'string',
            format: 'date-time',
            contentMediaType: 'text/html',
            'x-formatting-context': 'block',
          },
          expectedDerivedType: 'date',
          expectedFormat: 'date-time',
        },
        {
          label: 'link (format: uri-reference)',
          serialized: {
            title: 'Homepage',
            type: 'string',
            format: 'uri-reference',
            contentMediaType: 'text/html',
            'x-formatting-context': 'block',
          },
          expectedDerivedType: 'link',
          expectedFormat: 'uri-reference',
        },
        {
          label: 'link (format: uri)',
          serialized: {
            title: 'External Link',
            type: 'string',
            format: 'uri',
            contentMediaType: 'text/html',
            'x-formatting-context': 'block',
          },
          expectedDerivedType: 'link',
          expectedFormat: 'uri',
        },
        {
          label: 'list: text (non-empty enum)',
          serialized: {
            title: 'Status',
            type: 'string',
            enum: ['active', 'inactive'],
            'meta:enum': { active: 'Active', inactive: 'Inactive' },
            contentMediaType: 'text/html',
            'x-formatting-context': 'block',
          },
          expectedDerivedType: 'listText',
          expectedFormat: undefined,
        },
      ])('$label', ({ serialized, expectedDerivedType, expectedFormat }) => {
        const [result] = deserializeProps([serialized]);

        expect(result.derivedType).toBe(expectedDerivedType);
        expect(result.contentMediaType).toBeUndefined();
        expect(result['x-formatting-context']).toBeUndefined();
        if (expectedFormat) {
          expect(result.format).toBe(expectedFormat);
        }
      });

      it('multi-value prop: clears stale fields from items and re-derives correctly', () => {
        const [result] = deserializeProps([
          {
            title: 'Event Dates',
            type: 'array',
            items: {
              type: 'string',
              format: 'date',
              contentMediaType: 'text/html',
              'x-formatting-context': 'block',
            },
          },
        ]);

        expect(result.derivedType).toBe('date');
        expect(result.contentMediaType).toBeUndefined();
        expect(result['x-formatting-context']).toBeUndefined();
        expect(result.items?.contentMediaType).toBeUndefined();
        expect(result.items?.['x-formatting-context']).toBeUndefined();
        expect(result.items?.format).toBe('date');
      });
    });
  });

  it('serialize slots', () => {
    expect(serializeSlots(deserializedSlotsFixture)).toEqual(
      serializedSlotsFixture,
    );
  });

  it('deserialize slots', () => {
    const result = deserializeSlots(serializedSlotsFixture);
    expect(Array.isArray(result)).toBe(true);
    result.forEach((slot, index) => {
      expect(slot).toHaveProperty('id');
      expect(typeof slot.id).toBe('string');
      // Compare the slot without the `id` key to the expected fixture
      const withoutId = { ...slot, id: undefined };
      expect(withoutId).toEqual({
        ...deserializedSlotsFixture[index],
        id: undefined,
      });
    });
  });
});

describe('Code editor preview utilities', () => {
  it('extracts values from props for preview', () => {
    expect(getPropValuesForPreview(deserializedPropsFixture, null)).toEqual({
      stringWithNoExampleValue: '',
      stringWithExampleValue: 'Drupal Canvas',
      integerWithNoExampleValue: 0,
      integerWithExampleValue: 922,
      numberWithNoExampleValue: 0,
      numberWithExampleValue: 9.22,
      booleanWithExampleValueTrue: true,
      booleanWithExampleValueFalse: false,
      textListWithNoExampleValue: '',
      textListWithExampleValue: 'In Progress',
      integerListWithNoExampleValue: 0,
      integerListWithExampleValue: 2,
      formattedTextWithNoExampleValue: '',
      formattedTextWithExampleValue:
        "Lorem Ipsum is simply dummy text of the printing and typesetting industry. Lorem Ipsum has been the industry's standard dummy text ever since the 1500s, when an unknown printer took a galley of type and scrambled it to make a type specimen book. It has survived not only five centuries, but also the leap into electronic typesetting, remaining essentially unchanged.",
      imageWithNoExampleValue: '',
      imageWithExampleValue: {
        src: 'https://placehold.co/1200x900@2x.png',
        width: 1200,
        height: 900,
        alt: 'Example image placeholder',
      },
      relativePathLinkWithNoExampleValue: '',
      relativePathLinkWithExampleValue: 'gerbeaud',
      fullUrlLinkWithNoExampleValue: '',
      fullUrlLinkWithExampleValue: 'https://hazelnut.com',
      // Backwards compatibility
      // @see https://www.drupal.org/i/3520843
      deprecatedTextAreaWithNoExampleValue: '',
      deprecatedTextAreaWithExampleValue:
        "Lorem Ipsum is simply dummy text of the printing and typesetting industry. Lorem Ipsum has been the industry's standard dummy text ever since the 1500s, when an unknown printer took a galley of type and scrambled it to make a type specimen book. It has survived not only five centuries, but also the leap into electronic typesetting, remaining essentially unchanged.",
      videoWithNoExampleValue: '',
      videoWithExampleValue: {
        src: '/modules/contrib/canvas/ui/assets/videos/mountain_wide.mp4',
        poster: 'https://placehold.co/1920x1080.png?text=Horizontal',
      },
      dateWithNoExampleValue: '',
      dateWithExampleValue: '2026-01-15',
      dateTimeWithNoExampleValue: '',
      dateTimeWithExampleValue: '2026-01-15T12:34:56.789Z',
      documentWithNoExampleValue: '',
      documentWithExampleValue: {
        src: '/modules/contrib/canvas/ui/assets/documents/sample.pdf',
        filename: 'sample.pdf',
        mimetype: 'application/pdf',
      },
      documentLibraryWithNoExampleValue: [],
      documentLibraryWithExampleValue: [
        {
          src: '/modules/contrib/canvas/ui/assets/documents/sample.pdf',
          filename: 'sample.pdf',
          mimetype: 'application/pdf',
        },
        {
          src: '/modules/contrib/canvas/ui/assets/documents/sample.pdf',
          filename: 'sample.pdf',
          mimetype: 'application/pdf',
        },
      ],
      videoGalleryWithNoExampleValue: [],
      videoGalleryWithExampleValue: [
        {
          src: '/modules/contrib/canvas/ui/assets/videos/mountain_wide.mp4',
          poster: 'https://placehold.co/1920x1080.png?text=Widescreen',
        },
        {
          src: '/modules/contrib/canvas/ui/assets/videos/bird_vertical.mp4',
          poster: 'https://placehold.co/1080x1920.png?text=Vertical',
        },
      ],
    });
  });

  it('leaves out a single content entity reference prop, and gives an empty list for a list', () => {
    const $ref =
      'json-schema-definitions://canvas.module/content-entity-reference';
    const result = getPropValuesForPreview(
      [
        {
          id: 'cer-single',
          name: 'Author',
          type: 'object',
          $ref,
          example: '',
          derivedType: 'contentEntityReference',
        },
        {
          id: 'cer-list',
          name: 'Related',
          type: 'array',
          items: { type: 'object', $ref },
          example: [],
          allowMultiple: true,
          derivedType: 'contentEntityReference',
        },
      ],
      null,
    );
    expect(result.author).toBeUndefined();
    expect(result.related).toEqual([]);
    expect(JSON.parse(JSON.stringify(result))).toEqual({ related: [] });
  });

  it('handles empty props when extracting values for preview', () => {
    const result = getPropValuesForPreview([], null);
    expect(result).toEqual({});
  });

  it('resolves color props with hex value for preview', () => {
    const colorProp = {
      id: 'test-color-1',
      name: 'Test Color Hex',
      type: 'string',
      derivedType: 'color',
      example: '#ff0000ff',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'kit-and-free',
    };
    const result = getPropValuesForPreview([colorProp], null);
    expect(result.testColorHex).toEqual({
      value: {
        colorSpace: 'srgb',
        components: [1, 0, 0],
        alpha: 1,
        hex: '#ff0000',
      },
      cssColorValue: 'rgb(255, 0, 0)',
      cssVariable: null,
      colorName: null,
    });
  });

  it('resolves color props with canvas-color ref for preview', () => {
    const brandKitColors = [
      {
        id: 'abc-123',
        name: 'Brand Red',
        cssVariable: '--brand-red',
        value: {
          colorSpace: 'srgb',
          components: [1, 0, 0],
          alpha: 0.8,
          hex: '#ff0000',
        },
        weight: 0,
      },
    ];
    const colorProp = {
      id: 'test-color-2',
      name: 'Test Color Brand',
      type: 'string',
      derivedType: 'color',
      example: 'canvas-color:abc-123',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'kit-only',
    };
    const result = getPropValuesForPreview([colorProp], brandKitColors);
    expect(result.testColorBrand).toEqual({
      value: {
        colorSpace: 'srgb',
        components: [1, 0, 0],
        alpha: 0.8,
        hex: '#ff0000',
      },
      cssColorValue: 'rgba(255, 0, 0, 0.80)',
      cssVariable: '--brand-red',
      colorName: 'Brand Red',
    });
  });

  it('returns null for color props with missing brand kit color', () => {
    const brandKitColors = [];
    const colorProp = {
      id: 'test-color-3',
      name: 'Test Color Missing',
      type: 'string',
      derivedType: 'color',
      example: 'canvas-color:non-existent-uuid',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'kit-only',
    };
    const result = getPropValuesForPreview([colorProp], brandKitColors);
    expect(result.testColorMissing).toBeNull();
  });

  it('returns null for color props with empty example', () => {
    const colorProp = {
      id: 'test-color-4',
      name: 'Test Color Empty',
      type: 'string',
      derivedType: 'color',
      example: '',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'free-only',
    };
    const result = getPropValuesForPreview([colorProp], null);
    expect(result.testColorEmpty).toBeNull();
  });

  it('resolves color props with HSL value for preview', () => {
    const colorProp = {
      id: 'test-color-5',
      name: 'Test Color HSL',
      type: 'string',
      derivedType: 'color',
      example: 'hsl(120, 100%, 50%)',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'kit-and-free',
    };
    const result = getPropValuesForPreview([colorProp], null);
    expect(result.testColorHsl).toEqual({
      value: {
        colorSpace: 'hsl',
        components: [120, 100, 50],
        alpha: null,
        hex: null,
      },
      cssColorValue: 'hsl(120, 100%, 50%)',
      cssVariable: null,
      colorName: null,
    });
  });

  it('resolves color props with HSLA value for preview', () => {
    const colorProp = {
      id: 'test-color-6',
      name: 'Test Color HSLA',
      type: 'string',
      derivedType: 'color',
      example: 'hsla(240, 50%, 75%, 0.50)',
      $ref: 'json-schema-definitions://canvas.module/color',
      'x-canvas-color-picker': 'kit-and-free',
    };
    const result = getPropValuesForPreview([colorProp], null);
    expect(result.testColorHsla).toEqual({
      value: {
        colorSpace: 'hsl',
        components: [240, 50, 75],
        alpha: 0.5,
        hex: null,
      },
      cssColorValue: 'hsla(240, 50%, 75%, 0.50)',
      cssVariable: null,
      colorName: null,
    });
  });
});

describe('getImportsFromAst', () => {
  it('should return all imports when no scope is provided', () => {
    const code = `
      import React from 'react';
      import { useState } from 'react';
      import MyComponent from '@/components/MyComponent';
      import { Theme } from "@radix-ui/themes";
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getImportsFromAst(ast);
    expect(result).toEqual([
      'react',
      'react',
      '@/components/MyComponent',
      '@radix-ui/themes',
    ]);
  });

  it('should return imports filtered by scope', () => {
    const code = `
      import React from 'react';
      import { useState } from 'react';
      import MyComponent from '@/components/MyComponent';
      import MyComponent2 from '@/components/MyComponent2';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getImportsFromAst(ast, '@/components/');
    expect(result).toEqual(['MyComponent', 'MyComponent2']);
  });

  it('should return an empty array if no imports match the scope', () => {
    const code = `
      import React from 'react';
      import { useState } from 'react';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getImportsFromAst(ast, '@/components/');
    expect(result).toEqual([]);
  });

  it('should handle an empty AST gracefully', () => {
    const ast = parse('', { sourceType: 'module' });
    const result = getImportsFromAst(ast);
    expect(result).toEqual([]);
  });
});

describe('getDataDependenciesFromAst', () => {
  it('should detect needed drupalSettings when using getSiteData and getPageData', () => {
    const code = `
      // Random import.
      import useSWR from 'swr';
      // Irrelevant import from drupal-utils, no drupalSettings
      import { sortMenu as drupalSortMenu } from '@/lib/drupal-utils';
      // Things we care about.
      import {
      // With different local identifier.
        getSiteData as iCanHazSiteData,
        getPageData
      } from '@/lib/drupal-utils';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: [
        'v0.baseUrl',
        'v0.branding',
        'v0.breadcrumbs',
        'v0.pageTitle',
        'v0.mainEntity',
      ],
    });
  });

  it('should detect needed drupalSettings when using JsonApiClient', () => {
    const code = `
      // Random import.
      import useSWR from 'swr';
      // JsonApiClient
      import { JsonApiClient } from '@drupal-api-client/json-api-client';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: ['v0.baseUrl', 'v0.jsonapiSettings'],
    });
  });

  it('should detect needed drupalSettings when using useDateFormatter', () => {
    const code = `
      // Random import.
      import useSWR from 'swr';
      // With different local identifier.
      import { useDateFormatter as useFormatter } from 'drupal-canvas/react';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: ['v0.langcode'],
    });
  });

  it('should detect needed drupalSettings when using both getSiteData and JsonApiClient, and should prevent duplicates', () => {
    const code = `
      // Random import.
      import useSWR from 'swr';
      // JsonApiClient, which depends on v0.baseUrl
      import { JsonApiClient } from '@drupal-api-client/json-api-client';
      // getSiteData, which also depends on v0.baseUrl
      import { getSiteData } from '@/lib/drupal-utils';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: ['v0.baseUrl', 'v0.jsonapiSettings', 'v0.branding'],
    });
  });

  it('detects langcode for namespace access to useDateFormatter', () => {
    const ast = parse(
      `import * as canvas from 'drupal-canvas/react'; canvas.useDateFormatter();`,
      { sourceType: 'module' },
    );
    expect(getDataDependenciesFromAst(ast)).to.deep.equal({
      drupalSettings: ['v0.langcode'],
    });
  });

  it('combines date and context imports without duplicate settings', () => {
    const ast = parse(
      `import { useDateFormatter as useFormatter, useSiteContext } from 'drupal-canvas/react';
       import * as canvas from 'drupal-canvas/react';
       canvas.useDateFormatter();`,
      { sourceType: 'module' },
    );
    expect(getDataDependenciesFromAst(ast)).to.deep.equal({
      drupalSettings: [
        'v0.langcode',
        'v0.baseUrl',
        'v0.branding',
        'v0.themeAssets',
      ],
    });
  });

  it('does not attach runtime settings for the date options type', () => {
    const ast = parse(
      `import type { CanvasDateFormatOptions } from 'drupal-canvas';`,
      { sourceType: 'module', plugins: ['typescript'] },
    );
    expect(getDataDependenciesFromAst(ast)).to.deep.equal({});
  });

  it('ignores date formatting imports from unrelated packages', () => {
    const ast = parse(`import { useDateFormatter } from 'another-package';`, {
      sourceType: 'module',
    });
    expect(getDataDependenciesFromAst(ast)).to.deep.equal({});
  });

  it('should detect needed drupalSettings for members of namespace imports', () => {
    const code = `
      import * as canvas from 'drupal-canvas/react';
      import * as utils from 'drupal-canvas/drupal-utils';

      export default function Title() {
        const page = canvas.usePageContext();
        const site = utils.getSiteData();
        return <h1>{page.pageTitle}{site.branding.siteName}</h1>;
      }
    `;
    const ast = parse(code, { sourceType: 'module', plugins: ['jsx'] });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: [
        'v0.breadcrumbs',
        'v0.pageTitle',
        'v0.mainEntity',
        'v0.baseUrl',
        'v0.branding',
      ],
    });
  });

  it('should detect needed drupalSettings when using the context hooks', () => {
    const code = `
      import useSWR from 'swr';
      import { usePageContext as usePage, useSiteContext, useJsonApiClient } from 'drupal-canvas/react';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({
      drupalSettings: [
        'v0.breadcrumbs',
        'v0.pageTitle',
        'v0.mainEntity',
        'v0.baseUrl',
        'v0.branding',
        'v0.themeAssets',
        'v0.langcode',
        'v0.jsonapiSettings',
      ],
    });
  });

  it('attaches langcode for a component that only uses useSiteContext', () => {
    const ast = parse(
      `import { useSiteContext } from 'drupal-canvas/react';
       import * as canvas from 'drupal-canvas/react';
       canvas.useSiteContext();`,
      { sourceType: 'module' },
    );
    expect(getDataDependenciesFromAst(ast)).to.deep.equal({
      drupalSettings: [
        'v0.baseUrl',
        'v0.branding',
        'v0.themeAssets',
        'v0.langcode',
      ],
    });
  });

  it('should not include drupalSettings property when it stays empty', () => {
    const code = `
      import useSWR from 'swr';
      // Irrelevant import from drupal-utils, no drupalSettings needed.
      import { sortMenu } from '@/lib/drupal-utils';
    `;
    const ast = parse(code, { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({});
  });

  it('should handle an empty AST gracefully', () => {
    const ast = parse('', { sourceType: 'module' });
    const result = getDataDependenciesFromAst(ast);
    expect(result).to.deep.equal({});
  });
});

describe('formatToValidImportName', () => {
  it('should handle basic strings', () => {
    expect(formatToValidImportName('hello world')).toBe('HelloWorld');
    expect(formatToValidImportName('my component')).toBe('MyComponent');
    expect(formatToValidImportName('mixedCase component')).toBe(
      'MixedCaseComponent',
    );
    expect(formatToValidImportName('CamelCase example')).toBe(
      'CamelCaseExample',
    );
  });

  it('should handle special characters', () => {
    expect(formatToValidImportName('hello-world!')).toBe('Helloworld');
    expect(formatToValidImportName('my@component*name')).toBe(
      'Mycomponentname',
    );
    expect(formatToValidImportName('special_chars & symbols    & space')).toBe(
      'SpecialCharsSymbolsSpace',
    );
    expect(formatToValidImportName('hello_world-example')).toBe(
      'HelloWorldexample',
    );
    expect(formatToValidImportName('\ttabbed\nwords')).toBe('TabbedWords');
  });

  it('should handle numbers', () => {
    expect(formatToValidImportName('foo123')).toBe('Foo123');
    expect(formatToValidImportName('hello 42 world')).toBe('Hello42World');
    // Starts with a number.
    expect(formatToValidImportName('123test')).toBe('Component123test');
    expect(formatToValidImportName('42 foo')).toBe('Component42Foo');
  });

  it('should handle empty or invalid inputs', () => {
    expect(formatToValidImportName('')).toBe('');
    expect(formatToValidImportName(null)).toBe('');
    expect(formatToValidImportName('!@#$%^&*()')).toBe('');
  });
});

describe('deserializeCodeComponent', () => {
  // Reusing a machine name that was previously deleted can serve a stale,
  // emptied RTK Query cache entry: an object without `dataDependencies`.
  // Deserializing it must not throw.
  it('tolerates a missing dataDependencies', () => {
    expect(() => deserializeCodeComponent({})).not.toThrow();
    const result = deserializeCodeComponent({});
    expect(result.dataDependencies).toEqual({});
    expect(result.props).toEqual([]);
    expect(result.slots).toEqual([]);
  });

  it('converts required prop names to prop IDs', () => {
    const result = deserializeCodeComponent({
      props: {
        title: { title: 'Title', type: 'string', examples: ['Hello'] },
        body: { title: 'Body', type: 'string', examples: ['World'] },
      },
      required: ['title'],
    });
    expect(result.required).toEqual([result.props[0].id]);
  });

  it('splits styles into style IDs and limits, and joins them back', () => {
    const styles = { gap: null, spacing: { options: ['small'] } };
    const styleParts = {
      title: { label: 'Title', styles: { gap: { advanced: true } } },
      body: { label: 'Body', styles: ['gap'] },
    };
    const result = deserializeCodeComponent({ styles, styleParts });
    expect(result.styles).toEqual(['gap', 'spacing']);
    expect(result.styleLimits).toEqual({ spacing: { options: ['small'] } });
    expect(result.styleParts).toEqual({
      title: {
        label: 'Title',
        styles: ['gap'],
        limits: { gap: { advanced: true } },
      },
      body: { label: 'Body', styles: ['gap'], limits: {} },
    });
    // What auto-save and the serialized selector send back.
    expect(authoredStyles(result.styles, result.styleLimits)).toEqual(styles);
    expect(authoredStyleParts(result.styleParts)).toEqual(styleParts);
    expect(deserializeCodeComponent({ styles: '*' }).styles).toBe('*');
  });

  describe('round-trips a list content entity reference prop', () => {
    const CONTENT_ENTITY_REFERENCE_REF =
      'json-schema-definitions://canvas.module/content-entity-reference';
    const expressions = ['ℹ︎␜entity:node:article␝title␞␟value'];

    it.each([
      {
        label: 'unlimited',
        maxItems: undefined,
        expectedValueMode: 'unlimited',
        expectedLimitedCount: 1,
      },
      {
        label: 'limited',
        maxItems: 3,
        expectedValueMode: 'limited',
        expectedLimitedCount: 3,
      },
    ])('$label', ({ maxItems, expectedValueMode, expectedLimitedCount }) => {
      const serializedProp = {
        title: 'Authors',
        type: 'array',
        items: { type: 'object', $ref: CONTENT_ENTITY_REFERENCE_REF },
        ...(maxItems && { maxItems }),
      };
      const result = deserializeCodeComponent({
        props: {
          authors: {
            ...serializedProp,
            // The server adds the target to `items` for list props.
            items: {
              ...serializedProp.items,
              'x-allowed-entity-type-id': 'node',
              'x-allowed-bundle': 'article',
            },
          },
        },
        dataDependencies: { entityFields: { authors: expressions } },
      });

      const [prop] = result.props;
      expect(prop.derivedType).toBe('contentEntityReference');
      expect(prop.type).toBe('object');
      expect(prop.allowMultiple).toBe(true);
      expect(prop.$ref).toBe(CONTENT_ENTITY_REFERENCE_REF);
      expect(prop['x-allowed-entity-type-id']).toBe('node');
      expect(prop['x-allowed-bundle']).toBe('article');
      expect(prop.entityFieldExpressions).toEqual(expressions);
      expect(prop.example).toEqual([]);
      expect(prop.valueMode).toBe(expectedValueMode);
      expect(prop.limitedCount).toBe(expectedLimitedCount);

      // The `x-allowed-*` keys are not written back: the server adds them.
      expect(serializeProps(result.props)).toEqual({
        authors: serializedProp,
      });
      expect(
        serializeDataDependencies(result.props, result.dataDependencies),
      ).toEqual({ entityFields: { authors: expressions } });
    });
  });
});

describe('serializeRequired / deserializeRequired', () => {
  const props = [
    { id: 'id-1', name: 'First Name' },
    { id: 'id-2', name: 'Last Name' },
    { id: 'id-3', name: 'Email Address' },
    // Unnamed prop is not valid yet and should be ignored.
    { id: 'id-4', name: '' },
  ];

  describe('serializeRequired', () => {
    it('maps required IDs to prop machine names', () => {
      expect(serializeRequired(props, ['id-1', 'id-3'])).toEqual([
        'firstName',
        'emailAddress',
      ]);
    });

    it('returns an empty array when nothing is required', () => {
      expect(serializeRequired(props, [])).toEqual([]);
    });

    it('ignores required IDs for props without a name', () => {
      expect(serializeRequired(props, ['id-4'])).toEqual([]);
    });

    it('ignores unknown required IDs', () => {
      expect(serializeRequired(props, ['does-not-exist'])).toEqual([]);
    });

    it('de-duplicates machine names that collide', () => {
      const collidingProps = [
        { id: 'id-1', name: 'Full name' },
        { id: 'id-2', name: 'full name' },
      ];
      expect(serializeRequired(collidingProps, ['id-1', 'id-2'])).toEqual([
        'fullName',
      ]);
    });
  });

  describe('deserializeRequired', () => {
    it('maps required machine names back to prop IDs', () => {
      expect(deserializeRequired(props, ['firstName', 'emailAddress'])).toEqual(
        ['id-1', 'id-3'],
      );
    });

    it('returns an empty array when nothing is required', () => {
      expect(deserializeRequired(props, [])).toEqual([]);
    });

    it('returns an empty array when required names is undefined', () => {
      expect(deserializeRequired(props, undefined)).toEqual([]);
    });

    it('ignores names that do not match any prop', () => {
      expect(deserializeRequired(props, ['nonExistent'])).toEqual([]);
    });
  });

  it('round-trips required props (serialize then deserialize)', () => {
    const requiredIds = ['id-2', 'id-3'];
    const names = serializeRequired(props, requiredIds);
    expect(deserializeRequired(props, names)).toEqual(requiredIds);
  });
});
