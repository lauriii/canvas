import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import DrupalPathWidget from './DrupalPathWidget';

const mocks = vi.hoisted(() => ({
  title: 'Old title',
  layout: undefined as unknown,
}));

vi.mock('@/components/form/react-hook-form/withRHF', () => ({
  withRHF: (component: unknown) => component,
}));
vi.mock('@/components/form/contexts/FieldContext', () => ({
  useFieldContext: () => undefined,
}));
vi.mock('@/hooks/useEntityTitle', () => ({
  useEntityTitle: () => mocks.title,
}));
vi.mock('@/services/componentAndLayout', () => ({
  useGetPageLayoutQuery: () => ({ data: mocks.layout }),
}));

const tree = () => (
  <MemoryRouter initialEntries={['/editor/canvas_page/1']}>
    <Routes>
      <Route
        path="/editor/:entityType/:entityId"
        element={
          <DrupalPathWidget
            attributes={{ name: 'path[0][alias]', value: '/old-title' }}
          />
        }
      />
    </Routes>
  </MemoryRouter>
);

describe('DrupalPathWidget', () => {
  beforeEach(() => {
    mocks.title = 'Old title';
    mocks.layout = undefined;
    (window as any).transliterate = (value: string) => value;
  });

  afterEach(() => {
    delete (window as any).transliterate;
  });

  const retitle = (rerender: (ui: React.ReactElement) => void) => {
    mocks.title = 'New title';
    rerender(tree());
  };

  it('regenerates an auto-generated path when the title changes on a new page', () => {
    mocks.layout = { isNew: true, isPublished: false };
    const { rerender } = render(tree());
    expect(screen.getByRole('textbox')).toHaveValue('/old-title');

    retitle(rerender);

    expect(screen.getByRole('textbox')).toHaveValue('/new-title');
  });

  it('keeps the path when the page exists in Live, even if unpublished', () => {
    mocks.layout = { isNew: false, isPublished: false };
    const { rerender } = render(tree());

    retitle(rerender);

    expect(screen.getByRole('textbox')).toHaveValue('/old-title');
  });

  it('keeps the path when the page is published', () => {
    mocks.layout = { isNew: false, isPublished: true };
    const { rerender } = render(tree());

    retitle(rerender);

    expect(screen.getByRole('textbox')).toHaveValue('/old-title');
  });
});
