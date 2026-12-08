import { act } from 'react';
import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import BuildHome from '@/features/build/BuildHome';
import { setLastBuildPart, setReturnTo } from '@/features/ui/uiSlice';

import type { ReturnTo } from '@/features/ui/uiSlice';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
  pages: [] as Record<string, unknown>[],
  pagesLoading: false,
}));

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/headless.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetCodeComponentsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { card: { name: 'Card' } },
  }),
  useGetContentTemplatesQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip
      ? undefined
      : { node: { bundles: { article: { label: 'Article' } } } },
  }),
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { default: { label: 'Default page template' } },
  }),
}));

vi.mock('@/services/content', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetContentListQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip || mocks.pagesLoading ? undefined : { items: mocks.pages },
    isLoading: !skip && mocks.pagesLoading,
  }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const news: ReturnTo = {
  path: '/editor/node/7',
  label: 'News',
  parts: {
    contentTemplate: {
      entityType: 'node',
      bundle: 'article',
      viewMode: 'full',
    },
    pageVariant: 'default',
    codeComponents: ['card'],
  },
};

const renderHome = (returnTo: ReturnTo | null = null) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  render(
    <AppWrapper store={store} location="/build" path="*">
      <BuildHome />
      <Location />
    </AppWrapper>,
  );
  return store;
};

const click = (name: string) =>
  act(() => screen.getByRole('button', { name }).click());

describe('BuildHome', () => {
  beforeEach(() => {
    mocks.permissions = [
      'codeComponents',
      'contentTemplates',
      'pageVariants',
      'patterns',
      'brandKit',
    ];
    mocks.settings = { canAdministerHeadlessFrontends: true };
    mocks.pages = [];
    mocks.pagesLoading = false;
  });

  it('explains itself to users who may not build', () => {
    mocks.permissions = ['patterns'];
    mocks.settings = {};
    renderHome();

    expect(
      screen.getByText(
        'Build is for people who set up templates and components.',
      ),
    ).toBeInTheDocument();
    click('Go to pages');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
  });

  it('leads with the part last opened', () => {
    const store = makeStore();
    store.dispatch(
      setLastBuildPart({ path: '/pattern/hero', label: 'Hero pattern' }),
    );
    render(
      <AppWrapper store={store} location="/build" path="*">
        <BuildHome />
        <Location />
      </AppWrapper>,
    );

    click('Continue: Hero pattern');
    expect(screen.getByTestId('location')).toHaveTextContent('/pattern/hero');
  });

  it('lists the shared parts of the page to return to', () => {
    renderHome(news);

    expect(
      screen.getByRole('heading', { name: 'From News' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Default page template' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Card' })).toBeInTheDocument();
    // The template previews the page itself.
    click('Article template');
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/template/node/article/full/7',
    );
  });

  it('leaves out parts the user may not change', () => {
    mocks.permissions = ['brandKit'];
    renderHome(news);

    expect(screen.queryByRole('heading', { name: 'From News' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Open components' }),
    ).toBeNull();
  });

  it('opens the panel of a card', () => {
    const store = renderHome();

    click('Open components');
    expect(store.getState().primaryPanel.activePanel).toBe('code');
    click('Open templates');
    expect(store.getState().primaryPanel.activePanel).toBe('templates');
    click('Open patterns');
    expect(store.getState().primaryPanel.activePanel).toBe('library');
    expect(store.getState().primaryPanel.manageLibraryTab).toBe('patterns');
  });

  it('opens the brand kit over the page to return to', () => {
    renderHome(news);

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/node\/7\?task=brand-kit&from=%2Fbuild$/,
    );
  });

  it('opens the brand kit over the most recent page when no page is known', () => {
    mocks.pages = [
      // Pages the user may not edit are skipped.
      { id: 3, title: 'Locked', links: {} },
      { id: 2, title: 'Pricing', links: { 'edit-form': '/page/2/edit' } },
    ];
    renderHome();

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/2\?task=brand-kit&from=%2Fbuild$/,
    );
  });

  it('waits for the page list before opening the brand kit', () => {
    mocks.pagesLoading = true;
    renderHome();

    expect(
      screen.getByRole('button', { name: 'Open brand kit' }),
    ).toBeDisabled();
  });

  it('opens the brand kit in place when there is no page at all', () => {
    renderHome();

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/build\?task=brand-kit$/,
    );
  });

  it('opens the headless frontends', () => {
    renderHome();

    click('Open headless frontends');
    expect(screen.getByTestId('location')).toHaveTextContent('/headless');
  });
});
