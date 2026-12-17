import { describe, expect, it } from 'vitest';

import { ICON_SCHEMA_REF, isIconSchema } from '@/components/icons/iconScope';

describe('isIconSchema', () => {
  it('recognizes the icon $ref and scope patterns', () => {
    expect(isIconSchema({ type: 'string', $ref: ICON_SCHEMA_REF })).toBe(true);
    expect(isIconSchema({ type: 'string', pattern: '^(phosphor):.+$' })).toBe(
      true,
    );
  });

  it('uses the first declared type, like SDC metadata', () => {
    expect(
      isIconSchema({ type: ['string', 'object'], pattern: '^(phosphor):.+$' }),
    ).toBe(true);
    expect(
      isIconSchema({ type: ['object', 'string'], pattern: '^(phosphor):.+$' }),
    ).toBe(false);
  });

  it('recognizes a resolved icon $ref, which keeps its title', () => {
    expect(
      isIconSchema({
        type: 'string',
        title: 'Icon',
        pattern: '^[a-z0-9_]+:.+$',
      }),
    ).toBe(true);
  });

  it('ignores vendor extension keywords next to an icon pattern', () => {
    expect(
      isIconSchema({
        type: 'string',
        pattern: '^[a-z0-9_]+:.+$',
        'x-canvas-icon': true,
      }),
    ).toBe(true);
  });

  it('rejects non-icon schemas', () => {
    expect(isIconSchema({ type: 'string' })).toBe(false);
    expect(isIconSchema(null)).toBe(false);
  });

  it('rejects a scope-like pattern that other keywords constrain', () => {
    expect(
      isIconSchema({
        type: 'string',
        format: 'uri',
        pattern: '^(http|https):.+$',
      }),
    ).toBe(false);
    expect(
      isIconSchema({
        type: 'string',
        enum: ['mailto:a@example.com'],
        pattern: '^(mailto):.+$',
      }),
    ).toBe(false);
    expect(
      isIconSchema({
        type: 'string',
        $ref: 'json-schema-definitions://canvas.module/color',
        pattern: '^(phosphor):.+$',
      }),
    ).toBe(false);
  });
});
