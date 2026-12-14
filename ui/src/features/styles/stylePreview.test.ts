import { describe, expect, it, vi } from 'vitest';

import {
  restoreAttributes,
  styledElements,
} from '@/features/styles/stylePreview';

describe('styledElements', () => {
  it('is the element itself for a Single Directory Component', () => {
    const root = document.createElement('section');
    expect(styledElements(root)).toEqual([root]);
  });

  it("is what a code component's island renders, not the island", () => {
    const island = document.createElement('canvas-island');
    island.innerHTML =
      '<template data-astro-template="slot"></template><article class="event"></article><astro-slot></astro-slot>';
    expect(styledElements(island).map((el) => el.localName)).toEqual([
      'article',
    ]);
  });
});

describe('restoreAttributes', () => {
  it('puts back what changed and writes nothing else', () => {
    const element = document.createElement('canvas-island');
    element.setAttribute('props', '{"className":"\\"lapis\\""}');
    element.setAttribute('class', 'a');
    const saved = element
      .getAttributeNames()
      .map((name): [string, string] => [name, element.getAttribute(name)!]);
    element.classList.add('accent');
    element.style.setProperty('--accent', 'amber');

    const setAttribute = vi.spyOn(element, 'setAttribute');
    const removeAttribute = vi.spyOn(element, 'removeAttribute');
    restoreAttributes(element, saved);

    expect(element.getAttribute('class')).toBe('a');
    expect(element.hasAttribute('style')).toBe(false);
    expect(element.getAttribute('props')).toBe('{"className":"\\"lapis\\""}');
    // Re-writing `props` would render a code component's island again.
    expect(setAttribute).not.toHaveBeenCalledWith('props', expect.anything());
    expect(removeAttribute).not.toHaveBeenCalledWith('props');
  });
});
