import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import DrupalPathWidget from '@/components/form/components/drupal/DrupalPathWidget';

const triggerChange = vi.fn();
const entityTitle = vi.fn<() => string>();

vi.mock('@/components/form/react-hook-form/withRHF', () => ({
  withRHF: (component: unknown) => component,
}));
vi.mock('@/components/form/contexts/FieldContext', () => ({
  useFieldContext: () => ({ triggerChange }),
}));
vi.mock('@/hooks/useEntityTitle', () => ({
  useEntityTitle: () => entityTitle(),
}));
vi.mock('react-router', () => ({
  useParams: () => ({ entityType: 'canvas_page', entityId: '1' }),
}));
vi.mock('@/services/componentAndLayout', () => ({
  useGetPageLayoutQuery: () => ({ data: { isPublished: false } }),
}));

Object.assign(window, { transliterate: (value: string) => value });

describe('DrupalPathWidget', () => {
  it('sends no change on load when the path already matches the title', () => {
    entityTitle.mockReturnValue('My page');
    const attributes = { name: 'path[0][alias]', value: '/my-page' };
    const { rerender } = render(<DrupalPathWidget attributes={attributes} />);
    // A change here would be recorded as a page data undo step on load.
    expect(triggerChange).not.toHaveBeenCalled();

    entityTitle.mockReturnValue('My page 2');
    rerender(<DrupalPathWidget attributes={attributes} />);
    expect(triggerChange).toHaveBeenCalledTimes(1);
    expect(triggerChange.mock.calls[0][0].target.value).toBe('/my-page-2');
  });
});
