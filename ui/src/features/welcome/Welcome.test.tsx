import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import Welcome from '@/features/welcome/Welcome';

const mocks = vi.hoisted(() => ({
  canCreatePages: true,
  pages: [] as Array<Record<string, unknown>>,
  patterns: {} as Record<string, { id: string; name: string }>,
  createContent: vi.fn(),
  navigateToEditor: vi.fn(),
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({ navigateToEditor: mocks.navigateToEditor }),
}));

vi.mock('@/services/content', () => ({
  useGetContentListQuery: () => ({
    data: { items: mocks.pages, totalCount: mocks.pages.length },
    isLoading: false,
  }),
  useCreateContentMutation: () => [mocks.createContent, {}],
}));

vi.mock('@/services/patterns', () => ({
  useGetPatternsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.patterns,
  }),
}));

vi.mock('@/utils/drupal-globals', () => ({
  getCanvasSettings: () => ({
    contentEntityCreateOperations: mocks.canCreatePages
      ? { canvas_page: { canvas_page: 'Page' } }
      : {},
  }),
}));

const renderWelcome = () =>
  render(
    <Theme>
      <Welcome />
    </Theme>,
  );

describe('Welcome', () => {
  beforeEach(() => {
    mocks.canCreatePages = true;
    mocks.pages = [];
    mocks.patterns = {};
    vi.clearAllMocks();
  });

  it('creates a blank page or a page from a pattern', () => {
    mocks.patterns = { hero: { id: 'hero', name: 'Hero section' } };
    renderWelcome();

    fireEvent.click(
      screen.getByRole('button', { name: 'Create a blank page' }),
    );
    expect(mocks.createContent).toHaveBeenLastCalledWith({
      entity_type: 'canvas_page',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hero section' }));
    expect(mocks.createContent).toHaveBeenLastCalledWith({
      entity_type: 'canvas_page',
      pattern: 'hero',
    });
  });

  it('opens a recent page, labeled with its unsaved title', () => {
    mocks.pages = [
      { id: 3, title: 'About', autoSaveLabel: 'About us', status: false },
    ];
    renderWelcome();

    fireEvent.click(screen.getByRole('button', { name: /About us/ }));
    expect(mocks.navigateToEditor).toHaveBeenCalledWith('canvas_page', 3);
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('hides creation without permission, and says whom to ask', () => {
    mocks.patterns = { hero: { id: 'hero', name: 'Hero section' } };
    mocks.canCreatePages = false;
    renderWelcome();

    expect(
      screen.queryByRole('button', { name: 'Create a blank page' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Start from a pattern')).not.toBeInTheDocument();
    expect(screen.getByText(/Ask your site administrator/)).toBeInTheDocument();
  });

  it('lists existing pages to a user who cannot create pages', () => {
    mocks.canCreatePages = false;
    mocks.pages = [{ id: 1, title: 'Home', autoSaveLabel: null, status: true }];
    renderWelcome();

    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument();
    expect(
      screen.queryByText(/Ask your site administrator/),
    ).not.toBeInTheDocument();
  });
});
