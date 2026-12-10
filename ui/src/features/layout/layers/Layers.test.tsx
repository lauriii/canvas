import { Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import Layers from '@/features/layout/layers/Layers';
import { setInitialLayoutModel } from '@/features/layout/layoutModelSlice';
import { setPreviewAsEditor } from '@/features/ui/uiSlice';

import type { LayoutModelSliceState } from '@/features/layout/layoutModelSlice';

const permissions = new Set<string>();

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => permissions.has(permission),
}));

vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/features/layout/layers/RegionLayer', () => ({
  default: ({ item }: { item?: { label: string } | null }) => (
    <div data-testid="region">{item ? item.label : 'Region'}</div>
  ),
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => ({
    data: { about: { id: 'about', name: 'About layout' } },
    isLoading: false,
  }),
}));

vi.mock('@/hooks/useEntityTitle', () => ({
  useEntityTitle: () => 'Spring sale',
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetContentTemplatesQuery: () => ({
    data: {
      node: {
        bundles: { article: { label: 'Article', viewModes: {} } },
      },
    },
  }),
  useGetPageLayoutQuery: () => ({
    data: { resolvedPageVariant: 'marketing' },
  }),
  useGetFoldersQuery: () => ({ data: undefined }),
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: () => ({
    data: { marketing: { label: 'Marketing' } },
  }),
  useGetDefaultPageVariantQuery: () => ({ data: undefined }),
}));

const Location = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

const renderLayers = ({
  perContent = false,
  previewAsEditor = false,
  location = '/editor/node/7',
} = {}) => {
  const store = makeStore();
  store.dispatch(setPreviewAsEditor(previewAsEditor));
  if (perContent) {
    store.dispatch(
      setInitialLayoutModel({
        layout: [],
        model: {},
        updatePreview: false,
        slotOverrides: {},
        contentTemplate: {
          entityType: 'node',
          bundle: 'article',
          viewMode: 'full',
        },
      } as unknown as LayoutModelSliceState),
    );
  }
  render(
    <AppWrapper store={store} location={location} path="*">
      <Routes>
        <Route path="/editor/:entityType/:entityId" element={<Layers />} />
        <Route path="/pattern/:patternId" element={<Layers />} />
        <Route path="*" element={null} />
      </Routes>
      <Location />
    </AppWrapper>,
  );
  return store;
};

describe('Layers', () => {
  beforeEach(() => {
    permissions.clear();
  });

  describe('the content template row', () => {
    it('offers builders "Edit Article template", previewing this page', () => {
      permissions.add('contentTemplates');
      const store = renderLayers({ perContent: true });

      fireEvent.click(
        screen.getByRole('button', { name: 'Article template (locked)' }),
      );
      expect(
        screen.getByText(
          'This comes from the Article template, which every Article shares.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('Change for all pages')).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: 'Edit Article template' }),
      );
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/template/node/article/full/7',
      );
      expect(store.getState().ui.returnTo?.path).toBe('/editor/node/7');
    });

    it('tells others to ask a site builder', () => {
      renderLayers({ perContent: true });

      fireEvent.click(
        screen.getByRole('button', { name: 'Article template (locked)' }),
      );
      expect(
        screen.getByText(
          'This comes from the Article template, which every Article shares. Ask a site builder to change it.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Edit Article template' }),
      ).not.toBeInTheDocument();
    });

    it('is not shown outside per-content editing', () => {
      renderLayers();

      expect(
        screen.queryByTestId('layers-content-template'),
      ).not.toBeInTheDocument();
    });
  });

  describe('the page template row', () => {
    it('offers builders "Edit Marketing page template"', () => {
      permissions.add('pageVariants');
      renderLayers();

      fireEvent.click(
        screen.getByRole('button', { name: 'Marketing (locked)' }),
      );
      expect(
        screen.getByText(
          'This comes from the Marketing page template, which every page that uses it shares.',
        ),
      ).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: 'Edit Marketing page template' }),
      );
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/editor/page_variant/marketing',
      );
    });

    it('tells others to ask a site builder, without the machine name', () => {
      renderLayers();

      expect(screen.queryByText('marketing')).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Page template (locked)' }),
      );
      expect(
        screen.getByText(
          'This comes from the page template, which every page that uses it shares. Ask a site builder to change it.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Change for all pages'),
      ).not.toBeInTheDocument();
    });
  });

  describe('the root row', () => {
    it('is the page in Edit', () => {
      renderLayers();

      expect(screen.getByTestId('region')).toHaveTextContent('Region');
    });

    it("is the item in Build's editors, by its name", () => {
      renderLayers({ location: '/pattern/about' });

      expect(screen.getByTestId('region')).toHaveTextContent('About layout');
    });
  });

  describe('previewing Edit as an editor', () => {
    it('shows builders the rows as editors see them', () => {
      permissions.add('contentTemplates');
      permissions.add('pageVariants');
      // The switch, and so the preview, is for users who may build.
      renderLayers({ perContent: true, previewAsEditor: true });

      fireEvent.click(
        screen.getByRole('button', { name: 'Article template (locked)' }),
      );
      expect(
        screen.getByText(
          'This comes from the Article template, which every Article shares. Ask a site builder to change it.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Edit Article template' }),
      ).not.toBeInTheDocument();

      // The page template row has the label editors get.
      expect(
        screen.getByRole('button', { name: 'Page template (locked)' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Marketing (locked)' }),
      ).not.toBeInTheDocument();
    });
  });
});
