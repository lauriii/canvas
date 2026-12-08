import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import useWorkspaceMode, {
  getWorkspaceMode,
  isEditEntityPath,
  useHomePath,
  withTask,
} from '@/hooks/useWorkspaceMode';

import type { PropsWithChildren } from 'react';
import type { Extension } from '@/types/Extensions';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
  extensions: [] as Partial<Extension>[],
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

vi.mock('@/services/extensions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetExtensionsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.extensions,
  }),
}));

const wrapper =
  (location: string) =>
  ({ children }: PropsWithChildren) => (
    <AppWrapper store={makeStore()} location={location} path="*">
      {children}
    </AppWrapper>
  );

describe('getWorkspaceMode', () => {
  it.each([
    // Build routes.
    ['/build', '', 'build'],
    ['/template/node/article/full', '', 'build'],
    ['/template/node/article/full/1/component/abc', '', 'build'],
    ['/code-editor', '', 'build'],
    ['/code-editor/component/card', '', 'build'],
    ['/headless/', '', 'build'],
    ['/pattern/hero', '', 'build'],
    ['/editor/page_variant/default', '', 'build'],
    // The brand kit task makes any route Build.
    ['/editor/canvas_page/1', '?task=brand-kit', 'build'],
    ['/editor', '?task=brand-kit', 'build'],
    // Edit routes, including the ones that are neither.
    ['/editor', '', 'edit'],
    ['/editor/canvas_page/1', '', 'edit'],
    ['/editor/node/1/component/abc', '?other=1', 'edit'],
    ['/review', '', 'edit'],
    ['/review/canvas_page/1', '', 'edit'],
    ['/conflict', '', 'edit'],
    ['/preview/canvas_page/1/', '', 'edit'],
    ['/preview/template/node/article/1/full', '', 'edit'],
    ['/segments/', '', 'edit'],
    // Look-alike paths.
    ['/builder', '', 'edit'],
    ['/editor/canvas_page/build', '', 'edit'],
  ])('%s%s is %s', (pathname, search, expected) => {
    expect(getWorkspaceMode(pathname, search)).toBe(expected);
  });

  it('classifies extension pages by the extension type', () => {
    expect(getWorkspaceMode('/app/tool', '', 'code-editor')).toBe('build');
    expect(getWorkspaceMode('/app/tool', '', 'page')).toBe('edit');
    expect(getWorkspaceMode('/app/tool', '', 'canvas')).toBe('edit');
    expect(getWorkspaceMode('/app/tool', '')).toBe('edit');
  });
});

describe('isEditEntityPath', () => {
  it('matches content entity routes only', () => {
    expect(isEditEntityPath('/editor/canvas_page/1')).toBe(true);
    expect(isEditEntityPath('/editor/node/2/component/abc')).toBe(true);
    expect(isEditEntityPath('/editor')).toBe(false);
    expect(isEditEntityPath('/editor/page_variant/default')).toBe(false);
    expect(isEditEntityPath('/template/node/article/full/1')).toBe(false);
    expect(isEditEntityPath('/pattern/hero')).toBe(false);
  });
});

describe('withTask', () => {
  it('adds and removes the task, keeping other parameters', () => {
    expect(withTask('', 'brand-kit')).toBe('?task=brand-kit');
    expect(withTask('?a=1', 'brand-kit')).toBe('?a=1&task=brand-kit');
    expect(withTask('?a=1&task=brand-kit', null)).toBe('?a=1');
    expect(withTask('?task=brand-kit', null)).toBe('');
  });
});

describe('useWorkspaceMode', () => {
  beforeEach(() => {
    mocks.permissions = ['codeComponents'];
    mocks.settings = {};
    mocks.extensions = [];
  });

  it('reports the mode of the route, ignoring a task over it', () => {
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/editor/canvas_page/1?task=brand-kit'),
    });
    expect(result.current.mode).toBe('build');
    expect(result.current.routeMode).toBe('edit');
    expect(result.current.isBrandKitTask).toBe(true);
  });

  it('is Build on an extension page of type "code-editor"', () => {
    mocks.extensions = [{ id: 'tool', type: 'code-editor' }];
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/app/tool/sub'),
    });
    expect(result.current.mode).toBe('build');
  });

  it('is Edit on other extension pages', () => {
    mocks.extensions = [{ id: 'tool', type: 'page' }];
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/app/tool'),
    });
    expect(result.current.mode).toBe('edit');
  });

  it('lets builders switch, except on the personalization screens', () => {
    expect(
      renderHook(() => useWorkspaceMode(), { wrapper: wrapper('/editor') })
        .result.current.canSwitch,
    ).toBe(true);
    expect(
      renderHook(() => useWorkspaceMode(), { wrapper: wrapper('/segments') })
        .result.current.canSwitch,
    ).toBe(false);
  });

  it('gives a pattern-only user Build on a pattern, without the switch', () => {
    mocks.permissions = ['patterns'];
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/pattern/hero'),
    });
    expect(result.current.mode).toBe('build');
    expect(result.current.canSwitch).toBe(false);
  });
});

describe('useHomePath', () => {
  it.each([
    [['codeComponents'], {}, '/build'],
    [
      ['codeComponents'],
      { contentEntityCreateOperations: { canvas_page: { canvas_page: 'P' } } },
      '/editor',
    ],
    [[], {}, '/editor'],
    [['patterns'], {}, '/editor'],
    [[], { canAdministerHeadlessFrontends: true }, '/build'],
  ])('with %j and %j is %s', (permissions, settings, expected) => {
    mocks.permissions = permissions;
    mocks.settings = settings;
    const { result } = renderHook(() => useHomePath());
    expect(result.current).toBe(expected);
  });
});
