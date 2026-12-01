import { describe, expect, it } from 'vitest';

import { islandPropsWith } from '@/features/styles/stylePreview';

const encode = (props: Record<string, unknown>) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(props).map(([name, value]) => [
        name,
        JSON.stringify(value),
      ]),
    ),
  );
const decode = (raw: string) =>
  Object.fromEntries(
    Object.entries(JSON.parse(raw) as Record<string, string>).map(
      ([name, value]) => [name, JSON.parse(value)],
    ),
  );

describe('islandPropsWith', () => {
  const props = encode({
    title: 'Hello',
    className: 'bg-(--style-surface) dark py-(--style-space)',
    style: { '--style-surface': 'var(--navy, #000)', '--style-space': '48px' },
    styleParts: { heading: { className: 'md:text-7xl' } },
    __canvasStyleOptions: {
      surface: 'canvas-color:navy',
      'heading.size': 'xl',
    },
  });

  it('swaps a root choice in className, style, and the selection', () => {
    const next = decode(
      islandPropsWith(
        props,
        'surface',
        {
          attribute: 'class',
          value: 'bg-(--style-surface) dark',
          declarations: { '--style-surface': 'var(--navy, #000)' },
        },
        { attribute: 'class', value: 'bg-mist', declarations: {} },
        'mist',
      ),
    );
    expect(next.title).toBe('Hello');
    expect(next.className).toBe('py-(--style-space) bg-mist');
    expect(next.style).toEqual({ '--style-space': '48px' });
    expect(next.__canvasStyleOptions).toEqual({
      surface: 'mist',
      'heading.size': 'xl',
    });
  });

  it('swaps a part choice, and removes what becomes empty', () => {
    const next = decode(
      islandPropsWith(
        props,
        'heading.size',
        { attribute: 'class', value: 'md:text-7xl', declarations: {} },
        null,
        undefined,
      ),
    );
    expect(next.styleParts).toBeUndefined();
    expect(next.__canvasStyleOptions).toEqual({ surface: 'canvas-color:navy' });
  });

  it('converts standard properties to React names', () => {
    const next = decode(
      islandPropsWith(
        encode({}),
        'gap',
        null,
        { declarations: { 'row-gap': '4px' } },
        'tight',
      ),
    );
    expect(next.style).toEqual({ rowGap: '4px' });
  });

  it('keeps what another choice on the element still adds', () => {
    const next = decode(
      islandPropsWith(
        encode({ className: 'bg-navy dark text-on-dark' }),
        'surface',
        { attribute: 'class', value: 'bg-navy dark', declarations: {} },
        { attribute: 'class', value: 'bg-mist', declarations: {} },
        'mist',
        [{ attribute: 'class', value: 'text-on-dark dark', declarations: {} }],
      ),
    );
    expect(next.className).toBe('text-on-dark bg-mist dark');
  });
});
