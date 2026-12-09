import { act } from 'react';
import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import BuildBar, {
  continueLocation,
  describeComponentUsage,
  describeTemplateUsage,
} from '@/components/topbar/BuildBar';
import { selectLastBuildPart, setReturnTo } from '@/features/ui/uiSlice';
import { pageDataFormApi } from '@/services/pageDataForm';

import type { ReturnTo } from '@/features/ui/uiSlice';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

const mocks = vi.hoisted(() => ({
  component: { machineName: '', name: '', status: false } as Record<
    string,
    unknown
  >,
  usageRequests: [] as string[],
  usageError: false,
  // Set to answer with this instead of the default usage.
  usage: undefined as unknown,
  hasPermission: true,
  templateUsage: undefined as
    { count: number; label: string } | undefined | 'error',
  templateUsageRequests: [] as string[],
  settings: {} as Record<string, unknown>,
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
vi.mock('@assets/icons/extension-sm.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => mocks.hasPermission,
}));

vi.mock('@/features/code-editor/codeEditorSlice', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectCodeComponentProperty: (property: string) => () =>
    mocks.component[property],
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetComponentUsageDetailsQuery: (
    id: string,
    { skip }: { skip: boolean },
  ) => {
    if (skip) {
      return { data: undefined, isFetching: false };
    }
    mocks.usageRequests.push(id);
    if (mocks.usageError) {
      return { data: undefined, isFetching: false, isError: true };
    }
    if (mocks.usage !== undefined) {
      return { data: mocks.usage, isFetching: false, isError: false };
    }
    return {
      data: {
        content: [
          // Two revisions of the same page count once.
          { id: '1', type: 'canvas_page', title: 'Pricing', revision_id: '1' },
          { id: '1', type: 'canvas_page', title: 'Pricing', revision_id: '2' },
          { id: '1', type: 'node', title: 'News', revision_id: '9' },
        ],
      },
      isFetching: false,
      isError: false,
    };
  },
  useGetContentTemplateUsageQuery: (
    { entityTypeId, bundle }: { entityTypeId: string; bundle: string },
    { skip }: { skip: boolean },
  ) => {
    if (skip) {
      return { data: undefined, isError: false };
    }
    mocks.templateUsageRequests.push(`${entityTypeId}.${bundle}`);
    return mocks.templateUsage === 'error'
      ? { data: undefined, isError: true }
      : { data: mocks.templateUsage, isError: false };
  },
  useGetContentTemplatesQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip
      ? undefined
      : {
          node: {
            bundles: {
              article: {
                label: 'Article',
                viewModes: { full: { viewModeLabel: 'Full content' } },
              },
            },
          },
        },
  }),
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantQuery: (_: string, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { label: 'Default' },
  }),
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { hero: { name: 'Hero' } },
  }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderBar = (location: string, returnTo: ReturnTo | null = null) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  const dispatch = vi.spyOn(store, 'dispatch');
  render(
    <AppWrapper store={store} location={location} path="*">
      <BuildBar />
      <Location />
    </AppWrapper>,
  );
  return { store, dispatch };
};

const pricing = { path: '/editor/canvas_page/7', label: 'Pricing' };

const bar = () => screen.getByTestId('canvas-build-bar');

describe('describeTemplateUsage', () => {
  it('counts entities, in the singular for one, and says when there are none', () => {
    expect(describeTemplateUsage('Article', 'Full content', null)).toBe(
      'Applies to every Article shown as Full content',
    );
    expect(
      describeTemplateUsage('Article', 'Full content', {
        count: 1,
        label: 'Article content item',
      }),
    ).toBe('Applies to 1 Article content item shown as Full content');
    expect(
      describeTemplateUsage('Event', 'Teaser', {
        count: 0,
        label: 'Event content items',
      }),
    ).toBe(
      'No Event content items yet. Applies to each new one shown as Teaser',
    );
  });
});

describe('describeComponentUsage', () => {
  it('counts pages, not revisions', () => {
    expect(
      describeComponentUsage({
        content: [
          { id: '1', type: 'canvas_page', title: 'A', revision_id: '1' },
          { id: '1', type: 'canvas_page', title: 'A', revision_id: '2' },
        ],
      }),
    ).toBe('Used on 1 saved page');
  });

  it('counts templates and patterns too', () => {
    expect(
      describeComponentUsage({
        content: [
          { id: '1', type: 'canvas_page', title: 'A' },
          { id: '2', type: 'node', title: 'B' },
        ],
        page_variant: [{ id: 'default', title: 'Default' }],
        content_template: [{ id: 'node.article.full', title: 'Article' }],
        pattern: [{ id: 'hero', title: 'Hero' }],
      }),
    ).toBe('Used on 2 saved pages, in 2 templates and in 1 pattern');
    expect(
      describeComponentUsage({
        content: [{ id: '1', type: 'canvas_page', title: 'A' }],
        page_region: [{ id: 'stark.header', title: 'Header' }],
      }),
    ).toBe('Used on 1 saved page and in 1 template');
    // Only in a template: not "Not used".
    expect(
      describeComponentUsage({
        content_template: [{ id: 'node.article.full', title: 'Article' }],
      }),
    ).toBe('Used in 1 template');
    expect(
      describeComponentUsage({ pattern: [{ id: 'hero', title: 'Hero' }] }),
    ).toBe('Used in 1 pattern');
  });

  it('says when nothing uses it', () => {
    // The server answers null when nothing uses the component.
    expect(describeComponentUsage(null)).toBe(
      'Not used on any saved page, template or pattern yet',
    );
  });
});

describe('BuildBar', () => {
  beforeEach(() => {
    mocks.component = { machineName: 'card', name: 'Card', status: true };
    mocks.usageRequests = [];
    mocks.usageError = false;
    mocks.usage = undefined;
    mocks.hasPermission = true;
    mocks.templateUsage = undefined;
    mocks.templateUsageRequests = [];
    mocks.settings = {};
  });

  it('is absent in Edit', () => {
    renderBar('/editor/canvas_page/7');
    expect(screen.queryByTestId('canvas-build-bar')).toBeNull();
  });

  it('names a code component and where it is used', () => {
    renderBar('/code-editor/component/card', pricing);

    expect(bar()).toHaveTextContent('Card component');
    expect(bar()).toHaveTextContent('Used on 2 saved pages');
    expect(mocks.usageRequests).toContain('js.card');
  });

  it('counts a component that only a template uses, and one nothing uses', () => {
    mocks.usage = { page_variant: [{ id: 'default', title: 'Default' }] };
    renderBar('/code-editor/component/card', pricing);
    expect(bar()).toHaveTextContent('Used in 1 template');
    cleanup();

    // The server answers null when nothing uses the component.
    mocks.usage = null;
    renderBar('/code-editor/component/card', pricing);
    expect(bar()).toHaveTextContent(
      'Not used on any saved page, template or pattern yet',
    );
  });

  it('does not ask for the usage of a component that is not exposed', () => {
    mocks.component = { machineName: 'card', name: 'Card', status: false };
    renderBar('/code-editor/component/card', pricing);

    expect(bar()).toHaveTextContent(
      'Not used on any saved page, template or pattern yet',
    );
    expect(mocks.usageRequests).toEqual([]);
  });

  it('does not show the previous component while the next one loads', () => {
    // The code editor still holds Card while Hero loads.
    const { store } = renderBar('/code-editor/component/hero', pricing);

    expect(bar()).toHaveTextContent('hero component');
    expect(bar()).toHaveTextContent('Checking where it is used…');
    expect(bar()).not.toHaveTextContent('Card');
    expect(mocks.usageRequests).toEqual([]);
    expect(selectLastBuildPart(store.getState())?.label).not.toBe(
      'Card component',
    );
  });

  it('does not report a failed usage lookup as unused', () => {
    mocks.usageError = true;
    renderBar('/code-editor/component/card', pricing);

    expect(bar()).toHaveTextContent('Could not check where it is used');
    expect(bar()).not.toHaveTextContent('Not used');
  });

  it('goes back to the page, with a fresh page data form', () => {
    const { dispatch } = renderBar('/code-editor/component/card', pricing);

    act(() => screen.getByRole('button', { name: 'Back to Pricing' }).click());

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
    expect(dispatch).toHaveBeenCalledWith(
      pageDataFormApi.util.invalidateTags([
        { type: 'PageDataForm', id: 'FORM' },
      ]),
    );
  });

  it('offers Done in the code editor with nothing selected', () => {
    renderBar('/code-editor');

    expect(bar()).toHaveTextContent('Code components');
    act(() => screen.getByRole('button', { name: 'Done' }).click());
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
  });

  it('describes a content template until its usage loads', () => {
    renderBar('/template/node/article/full/1', pricing);
    expect(bar()).toHaveTextContent(
      'Article template·Applies to every Article shown as Full content',
    );
    expect(mocks.templateUsageRequests).toEqual(['node.article']);
  });

  it('says how many entities a content template applies to', () => {
    mocks.templateUsage = { count: 34, label: 'Article content items' };
    renderBar('/template/node/article/full/1', pricing);
    expect(bar()).toHaveTextContent(
      'Article template·Applies to 34 Article content items shown as Full content',
    );
  });

  it('does not report a failed template usage lookup as a count', () => {
    mocks.templateUsage = 'error';
    renderBar('/template/node/article/full/1', pricing);
    expect(bar()).toHaveTextContent(
      'Applies to every Article shown as Full content',
    );
  });

  it('does not ask for template usage outside a content template', () => {
    renderBar('/editor/page_variant/default', pricing);
    renderBar('/code-editor/component/card', pricing);
    expect(mocks.templateUsageRequests).toEqual([]);
  });

  it('names the page of an extension that appears in Build only', () => {
    mocks.settings = {
      pageExtensions: [
        { id: 'tokens', name: 'Design tokens', modes: ['build'] },
      ],
    };
    renderBar('/app/tokens', pricing);
    expect(bar()).toHaveTextContent(
      'Design tokens·An extension for building the site',
    );
    expect(
      screen.getByRole('button', { name: 'Back to Pricing' }),
    ).toBeInTheDocument();
  });

  it('describes a page template', () => {
    renderBar('/editor/page_variant/default', pricing);
    expect(bar()).toHaveTextContent(
      'Default page template·Header, footer and sidebars for every page that uses it',
    );
  });

  it('describes a pattern', () => {
    renderBar('/pattern/hero');
    expect(bar()).toHaveTextContent(
      'Hero pattern·Applies the next time someone adds it. Pages that already use it keep their copy.',
    );
    // A pattern-only user has no switch, so the bar is the way back.
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('closes the brand kit over a page with Done', () => {
    renderBar('/editor/canvas_page/7?task=brand-kit', pricing);

    expect(bar()).toHaveTextContent(
      'Brand kit·Colors and fonts used across the site',
    );
    act(() => screen.getByRole('button', { name: 'Done' }).click());
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/7$/,
    );
  });

  it('returns to the Build route the brand kit was opened from with Done', () => {
    renderBar('/editor/canvas_page/7?task=brand-kit&from=%2Fbuild', pricing);

    act(() => screen.getByRole('button', { name: 'Done' }).click());
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
  });

  it('remembers the part for "Continue" on the Build home', () => {
    const { store } = renderBar('/pattern/hero');
    expect(selectLastBuildPart(store.getState())).toEqual({
      path: '/pattern/hero',
      label: 'Hero pattern',
    });
  });

  it('remembers a part without the selected component', () => {
    expect(
      continueLocation('/template/node/article/full/1/component/abc', ''),
    ).toBe('/template/node/article/full/1');
    expect(continueLocation('/pattern/hero/component/abc', '')).toBe(
      '/pattern/hero',
    );
    expect(
      continueLocation(
        '/editor/canvas_page/7/component/abc',
        '?task=brand-kit',
      ),
    ).toBe('/editor/canvas_page/7?task=brand-kit');
    expect(continueLocation('/code-editor/component/card', '')).toBe(
      '/code-editor/component/card',
    );
  });

  it('is absent on the Build home for users who may not build', () => {
    mocks.hasPermission = false;
    renderBar('/build', pricing);
    expect(screen.queryByTestId('canvas-build-bar')).toBeNull();
  });

  it('offers the way back on the Build home', () => {
    renderBar('/build', pricing);
    expect(screen.getByTestId('canvas-build-bar')).toHaveTextContent(
      'Build·Templates, code components, patterns and the brand kit',
    );
    expect(
      screen.getByRole('button', { name: 'Back to Pricing' }),
    ).toBeInTheDocument();
  });
});
