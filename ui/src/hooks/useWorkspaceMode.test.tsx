import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import useWorkspaceMode, {
  closeTaskLocation,
  getBuildOrigin,
  getExtensionModes,
  getExtensionOrigin,
  getRouteMode,
  getTaskOrigin,
  getWorkspaceMode,
  isEditEntityPath,
  useHomePath,
  withTask,
} from '@/hooks/useWorkspaceMode';

import type { PropsWithChildren } from 'react';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Feditor Fbuild Fexample Ftemplate Fnode Farticle Ffull Fcanvas

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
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
    // Page extensions open in Edit, unless they appear in Build only, or in
    // both modes and are opened from a Build route.
    ['/app/tool', '', 'edit'],
    ['/app/tool/sub', '', 'edit'],
    ['/app/tool', '?from=%2Fbuild', 'edit'],
    ['/app/both', '', 'edit'],
    ['/app/both', '?from=%2Fbuild', 'build'],
    ['/app/both', '?from=%2Ftemplate%2Fnode%2Farticle%2Ffull', 'build'],
    ['/app/both', '?from=%2Feditor%2Fcanvas_page%2F1', 'edit'],
    ['/app/both', '?from=%2F%2Fexample.com', 'edit'],
    ['/app/tokens', '', 'build'],
    ['/app/tokens/sub', '', 'build'],
    // Look-alike paths.
    ['/builder', '', 'edit'],
    ['/editor/canvas_page/build', '', 'edit'],
  ])('%s%s is %s', (pathname, search, expected) => {
    mocks.settings = {
      pageExtensions: [
        { id: 'tool' },
        { id: 'both', modes: ['edit', 'build'] },
        { id: 'tokens', modes: ['build'] },
      ],
    };
    expect(getWorkspaceMode(pathname, search)).toBe(expected);
  });
});

describe('getExtensionModes', () => {
  it.each([
    [{ type: 'canvas' }, ['edit']],
    [{ type: 'page' }, ['edit']],
    [{ type: 'code-editor' }, ['build']],
    // Legacy extensions declare no type.
    [{}, ['edit']],
    // Declared modes replace the default of the type.
    [{ type: 'canvas', modes: ['build'] }, ['build']],
    [{ type: 'code-editor', modes: ['edit', 'build'] }, ['edit', 'build']],
    [{ type: 'code-editor', modes: [] }, ['build']],
  ] as const)('%o appears in %o', (extension, expected) => {
    expect(
      getExtensionModes(extension as Parameters<typeof getExtensionModes>[0]),
    ).toEqual(expected);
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

  it('records the Build route a task leaves, and removes it with the task', () => {
    expect(withTask('', 'brand-kit', '/build')).toBe(
      '?task=brand-kit&from=%2Fbuild',
    );
    expect(withTask('?a=1&task=brand-kit&from=%2Fbuild', null)).toBe('?a=1');
  });
});

describe('getExtensionOrigin and getBuildOrigin', () => {
  beforeEach(() => {
    mocks.settings = {
      pageExtensions: [
        { id: 'tool' },
        { id: 'both', modes: ['edit', 'build'] },
        { id: 'tokens', modes: ['build'] },
      ],
    };
  });

  it('keeps Build for an extension in both modes opened from Build', () => {
    const search = '?from=%2Fbuild';
    expect(getExtensionOrigin('/app/both', search)).toBe('/build');
    expect(getRouteMode('/app/both', search)).toBe('build');
    expect(getBuildOrigin('/app/both', search)).toBe('/build');
    // Only extensions that appear in Build count.
    expect(getExtensionOrigin('/app/tool', search)).toBeNull();
    expect(getRouteMode('/app/tool', search)).toBe('edit');
  });

  it('returns the Build route to come back to', () => {
    expect(getBuildOrigin('/template/node/article/full', '')).toBe(
      '/template/node/article/full',
    );
    expect(getBuildOrigin('/app/tokens', '')).toBe('/app/tokens');
    expect(
      getBuildOrigin('/editor/canvas_page/1', '?task=brand-kit&from=%2Fbuild'),
    ).toBe('/build');
    expect(getBuildOrigin('/editor/canvas_page/1', '?task=brand-kit')).toBe(
      null,
    );
    expect(getBuildOrigin('/app/both', '')).toBeNull();
  });
});

describe('getTaskOrigin and getRouteMode', () => {
  it('keeps Build for the brand kit opened from Build over a page', () => {
    const search = '?task=brand-kit&from=%2Fbuild';
    expect(getTaskOrigin(search)).toBe('/build');
    expect(getRouteMode('/editor/canvas_page/1', search)).toBe('build');
    expect(closeTaskLocation('/editor/canvas_page/1', search)).toBe('/build');
  });

  it('keeps Edit for the brand kit opened over a page from Edit', () => {
    const search = '?task=brand-kit';
    expect(getTaskOrigin(search)).toBeNull();
    expect(getRouteMode('/editor/canvas_page/1', search)).toBe('edit');
    expect(closeTaskLocation('/editor/canvas_page/1', search)).toBe(
      '/editor/canvas_page/1',
    );
  });

  it('ignores an origin that is not a Build route, or has no task', () => {
    expect(getTaskOrigin('?task=brand-kit&from=%2F%2Fexample.com')).toBeNull();
    expect(getTaskOrigin('?task=brand-kit&from=%2Feditor')).toBeNull();
    expect(getTaskOrigin('?from=%2Fbuild')).toBeNull();
    expect(getRouteMode('/editor/canvas_page/1', '?from=%2Fbuild')).toBe(
      'edit',
    );
  });
});

describe('useWorkspaceMode', () => {
  beforeEach(() => {
    mocks.permissions = ['codeComponents'];
    mocks.settings = {};
  });

  it('reports the mode of the route, ignoring a task over it', () => {
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/editor/canvas_page/1?task=brand-kit'),
    });
    expect(result.current.mode).toBe('build');
    expect(result.current.routeMode).toBe('edit');
    expect(result.current.isBrandKitTask).toBe(true);
  });

  it('shows the Build bar on Build routes, but not on the Build home for non-builders', () => {
    const render = (location: string) =>
      renderHook(() => useWorkspaceMode(), { wrapper: wrapper(location) })
        .result.current.hasBuildBar;
    expect(render('/build')).toBe(true);
    expect(render('/editor/canvas_page/1')).toBe(false);
    expect(render('/editor/canvas_page/1?task=brand-kit')).toBe(true);
    mocks.permissions = ['patterns'];
    expect(render('/build')).toBe(false);
    expect(render('/pattern/hero')).toBe(true);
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

  it('gives no switch for administering components alone, which opens nothing in Build', () => {
    mocks.permissions = ['components'];
    const { result } = renderHook(() => useWorkspaceMode(), {
      wrapper: wrapper('/editor/canvas_page/1'),
    });
    expect(result.current.canSwitch).toBe(false);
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
    [['components'], {}, '/editor'],
    [[], { canAdministerHeadlessFrontends: true }, '/build'],
  ])('with %j and %j is %s', (permissions, settings, expected) => {
    mocks.permissions = permissions;
    mocks.settings = settings;
    const { result } = renderHook(() => useHomePath());
    expect(result.current).toBe(expected);
  });
});
