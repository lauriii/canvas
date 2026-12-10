import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import {
  brandKitTaskLocation,
  useBrandKitPreviewPage,
} from '@/features/brandKit/useBrandKitTask';

import type { ReactNode } from 'react';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fnode

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  editReturnPath: null as string | null,
  editReturnLabel: null as string | null,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => ({}),
}));

vi.mock('@/features/build/shell/workspaceReturn', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWorkspaceReturn: () => ({
    editReturnPath: mocks.editReturnPath,
    editReturnLabel: mocks.editReturnLabel,
  }),
}));

const page = (id: number, title: string) => ({
  id,
  title,
  autoSaveLabel: null,
  links: { 'edit-form': `/page/${id}/edit` },
});

vi.mock('@/services/content', () => ({
  useGetContentListQuery: () => ({
    data: { items: [page(12, 'Untitled page'), page(6, 'Services')] },
    isLoading: false,
  }),
}));

describe('brandKitTaskLocation', () => {
  beforeEach(() => {
    mocks.permissions = ['brandKit'];
  });

  it('opens the brand kit section, with the page as ?from=', () => {
    expect(brandKitTaskLocation('/editor/node/3', '?task=brand-kit')).toBe(
      '/build/brand-kit?from=%2Feditor%2Fnode%2F3',
    );
  });

  it('keeps users who may not use the brand kit on the page', () => {
    mocks.permissions = [];
    expect(
      brandKitTaskLocation('/editor/node/3', '?task=brand-kit&preview=1'),
    ).toBe('/editor/node/3?preview=1');
  });
});

describe('useBrandKitPreviewPage', () => {
  const render = () =>
    renderHook(() => useBrandKitPreviewPage(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          MemoryRouter,
          { initialEntries: ['/build/brand-kit'] },
          children,
        ),
    }).result.current.previewPage;

  beforeEach(() => {
    mocks.permissions = ['brandKit'];
    mocks.editReturnPath = null;
    mocks.editReturnLabel = null;
  });

  it('previews the most recently changed page without a page to return to', () => {
    expect(render()).toEqual({
      path: '/editor/canvas_page/12',
      label: 'Untitled page',
    });
  });

  it('previews the page Build was entered from, named from the page list', () => {
    mocks.editReturnPath = '/editor/canvas_page/6/component/abc';
    expect(render()).toEqual({
      path: '/editor/canvas_page/6',
      label: 'Services',
    });
  });

  it('uses the stored label of the page to return to', () => {
    mocks.editReturnPath = '/editor/node/3';
    mocks.editReturnLabel = 'About us';
    expect(render()).toEqual({ path: '/editor/node/3', label: 'About us' });
  });
});
