import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import BuildNavigator from '@/components/navigation/BuildNavigator';
import { setReturnTo } from '@/features/ui/uiSlice';

const permissions = new Set<string>();

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permissions.has(permission),
}));

vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetCodeComponentsQuery: () => ({
    data: {
      card: { machineName: 'card', name: 'Card' },
      banner: { machineName: 'banner', name: 'Banner' },
    },
    isLoading: false,
  }),
  useGetContentTemplatesQuery: () => ({
    data: {
      node: {
        bundles: {
          article: {
            label: 'Article',
            viewModes: {
              full: {
                id: 'node.article.full',
                entityType: 'node',
                bundle: 'article',
                viewMode: 'full',
                viewModeLabel: 'Full content',
                suggestedPreviewEntityId: 3,
              },
            },
          },
        },
      },
    },
    isLoading: false,
  }),
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: () => ({
    data: { marketing: { id: 'marketing', label: 'Marketing' } },
    isLoading: false,
  }),
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => ({
    data: { hero: { id: 'hero', name: 'Hero' } },
    isLoading: false,
  }),
}));

const Location = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

const renderNavigator = (location = '/code-editor/component/card') => {
  const store = makeStore();
  store.dispatch(
    setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
  );
  const onSelect = vi.fn();
  render(
    <AppWrapper store={store} location={location} path="*">
      <BuildNavigator onSelect={onSelect} />
      <Location />
    </AppWrapper>,
  );
  return { store, onSelect };
};

const groupLinks = (title: string) =>
  within(screen.getByRole('region', { name: title }))
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('BuildNavigator', () => {
  beforeEach(() => {
    permissions.clear();
    ['codeComponents', 'contentTemplates', 'pageVariants', 'patterns'].forEach(
      (permission) => permissions.add(permission),
    );
  });

  it('lists templates, components and patterns grouped by kind, not pages', () => {
    renderNavigator();

    expect(groupLinks('Code components')).toEqual(['Banner', 'Card']);
    expect(groupLinks('Content templates')).toEqual([
      'Article - Full content template',
    ]);
    expect(groupLinks('Page templates')).toEqual(['Marketing']);
    expect(groupLinks('Patterns')).toEqual(['Hero']);
    expect(screen.queryByRole('region', { name: 'Pages' })).toBeNull();
  });

  it('lists only the kinds the user may change', () => {
    permissions.clear();
    permissions.add('patterns');
    renderNavigator('/pattern/hero');

    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(groupLinks('Patterns')).toEqual(['Hero']);
  });

  it('marks the open part as current', () => {
    renderNavigator();

    expect(screen.getByRole('link', { name: 'Card' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Banner' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('marks a template as current whatever content it previews', () => {
    renderNavigator('/template/node/article/full/9');

    expect(
      screen.getByRole('link', { name: 'Article - Full content template' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('searches across kinds', () => {
    renderNavigator();
    fireEvent.change(
      screen.getByLabelText('Search templates, components and patterns'),
      {
        target: { value: 'ar' },
      },
    );

    expect(groupLinks('Code components')).toEqual(['Card']);
    expect(groupLinks('Content templates')).toEqual([
      'Article - Full content template',
    ]);
    expect(groupLinks('Page templates')).toEqual(['Marketing']);
    expect(screen.queryByRole('region', { name: 'Patterns' })).toBeNull();
  });

  it('says when nothing matches', () => {
    renderNavigator();
    fireEvent.change(
      screen.getByLabelText('Search templates, components and patterns'),
      {
        target: { value: 'zzz' },
      },
    );

    expect(
      screen.getByText(/No templates, components or patterns match/),
    ).toBeInTheDocument();
  });

  it('does not call the site empty when the user may open no listed kind', () => {
    permissions.clear();
    renderNavigator('/headless/');

    expect(
      screen.getByText("You can't open templates, components or patterns here"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No templates, components or patterns yet'),
    ).toBeNull();
  });

  it('moves to another part and keeps the page to return to', () => {
    const { store, onSelect } = renderNavigator();
    fireEvent.click(screen.getByRole('link', { name: 'Hero' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/pattern/hero');
    expect(onSelect).toHaveBeenCalled();
    expect(store.getState().ui.returnTo?.path).toBe('/editor/canvas_page/7');
  });
});
