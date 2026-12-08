import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import useComponentNameWarning, {
  getAvailableComponentName,
} from '@/features/pattern/useComponentNameWarning';

import type { ComponentsList } from '@/types/Component';

vi.mock('@/services/componentAndLayout', () => ({
  useGetComponentsQuery: () => ({
    data: {
      'no_code.card': { id: 'no_code.card', name: 'Card' },
      'sdc.heading': { id: 'sdc.heading', name: 'Heading' },
    },
  }),
}));

const warn = (name: string, enabled = true, componentId?: string) =>
  renderHook(() => useComponentNameWarning(name, enabled, componentId)).result
    .current;

describe('useComponentNameWarning', () => {
  it('warns when another component has the name', () => {
    expect(warn(' card ')).toBe('A component with this name already exists.');
    expect(warn('Heading')).toBe('A component with this name already exists.');
    expect(warn('Card 2')).toBeNull();
    expect(warn('')).toBeNull();
  });

  it('ignores the component being renamed', () => {
    expect(warn('Card', true, 'no_code.card')).toBeNull();
  });

  it('only warns for components', () => {
    expect(warn('Card', false)).toBeNull();
  });
});

describe('getAvailableComponentName', () => {
  const components = {
    'no_code.card': { id: 'no_code.card', name: 'Card component' },
    'no_code.card_2': { id: 'no_code.card_2', name: 'card component 2 ' },
  } as unknown as ComponentsList;

  it('appends the first free number to a taken name', () => {
    expect(getAvailableComponentName(components, 'Card component')).toBe(
      'Card component 3',
    );
    expect(getAvailableComponentName(components, 'Hero component')).toBe(
      'Hero component',
    );
    expect(getAvailableComponentName(undefined, 'Card component')).toBe(
      'Card component',
    );
  });
});
