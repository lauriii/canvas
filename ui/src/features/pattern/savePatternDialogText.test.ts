import { describe, expect, it } from 'vitest';

import {
  getComponentInUseText,
  getComponentNameForPattern,
  getPatternErrorMessage,
  getSavePatternDescription,
  getUsageListText,
  PATTERN_GONE_MESSAGE,
} from '@/features/pattern/savePatternDialogText';

describe('getSavePatternDescription', () => {
  // Copies of a pattern of a no-code component follow it, and a selection
  // that holds a slot stays in place.
  it.each([
    [
      {},
      'Saves "Hero" in Patterns. Each insert is a copy, so changing the pattern later does not change pages.',
    ],
    [
      { isSynced: true, isInComponent: true },
      'Saves "Hero" in Patterns. "Hero" is a reusable component, so the copies you insert stay linked to it.',
    ],
    [
      { isComponent: true },
      'Creates a component from "Hero" and uses it here. Publishing a change to it updates every page that uses it.',
    ],
    [
      { isComponent: true, isInComponent: true },
      'Creates a component from "Hero" and uses it here. Publishing a change to it updates every page and component that uses it.',
    ],
    [
      { isComponent: true, isSynced: true, heldSlotLabel: 'Body' },
      'Creates a component from "Hero". "Hero" stays here, because it holds the slot "Body". The slot does not move into the component.',
    ],
  ])('describes saving with %o', (options, description) => {
    expect(
      getSavePatternDescription({
        isComponent: false,
        name: 'Hero',
        ...options,
      }),
    ).toBe(description);
  });
});

describe('getPatternErrorMessage', () => {
  it('shows the details of a validation error', () => {
    expect(
      getPatternErrorMessage({
        status: 422,
        data: {
          errors: [
            {
              detail: 'Use a name of at most 255 characters.',
              source: { pointer: 'label' },
            },
          ],
        },
      }),
    ).toBe('Use a name of at most 255 characters.');
  });

  it('says when the pattern no longer exists', () => {
    expect(getPatternErrorMessage({ status: 404, data: {} })).toBe(
      PATTERN_GONE_MESSAGE,
    );
  });

  it('shows a generic message for other failures', () => {
    expect(getPatternErrorMessage({ status: 500, data: {} })).toBe(
      'Try again, or contact your site administrator.',
    );
  });
});

describe('getComponentNameForPattern', () => {
  // The word pattern is replaced anywhere in the name, or else component is
  // added.
  it.each([
    ['Hero pattern', 'Hero component'],
    ['NCT ux r3 pattern 2', 'NCT ux r3 component 2'],
    ['Pattern for cards', 'Component for cards'],
    ['Hero', 'Hero component'],
    ['Patterned hero', 'Patterned hero component'],
  ])('turns "%s" into "%s"', (name, componentName) => {
    expect(getComponentNameForPattern(name)).toBe(componentName);
  });
});

describe('getUsageListText', () => {
  const usages = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      label: `Page ${i + 1}`,
      type: 'page',
    }));

  it('lists each place and what it is', () => {
    expect(
      getUsageListText([
        { label: 'Home', type: 'page' },
        { label: 'Card', type: 'component' },
      ]),
    ).toBe('"Home" (page) and "Card" (component)');
  });

  it('lists five places and how many more there are', () => {
    expect(getUsageListText(usages(5))).toBe(
      '"Page 1" (page), "Page 2" (page), "Page 3" (page), "Page 4" (page), and "Page 5" (page)',
    );
    expect(getUsageListText(usages(8))).toBe(
      '"Page 1" (page), "Page 2" (page), "Page 3" (page), "Page 4" (page), "Page 5" (page), and 3 more',
    );
  });
});

describe('getComponentInUseText', () => {
  it.each([
    [
      [{ label: 'Home', type: 'page' }],
      '"Card" is used in "Home" (page). Remove it from there first.',
    ],
    [
      [
        { label: 'Home', type: 'page' },
        { label: 'Hero', type: 'component' },
      ],
      '"Card" is used in "Home" (page) and "Hero" (component). Remove it from them first.',
    ],
    // The places can be unknown.
    [
      undefined,
      '"Card" is used on pages or in other components. Remove it from them first.',
    ],
  ])('names the places in %j', (usages, text) => {
    expect(getComponentInUseText('Card', usages)).toBe(text);
  });
});
