import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import { setPreviewAsEditor } from '@/features/ui/uiSlice';
import usePreviewAsEditor, {
  PreviewAsEditorScope,
} from '@/hooks/usePreviewAsEditor';

import type { PropsWithChildren } from 'react';
import type { AppStore } from '@/app/store';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

// The stored value is kept per user.
vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => '1',
}));

const renderPreview = (
  location: string,
  store: AppStore = makeStore(),
  scoped = false,
) =>
  renderHook(() => usePreviewAsEditor(), {
    wrapper: ({ children }: PropsWithChildren) => (
      <AppWrapper store={store} location={location} path="*">
        <PreviewAsEditorScope.Provider value={scoped}>
          {children}
        </PreviewAsEditorScope.Provider>
      </AppWrapper>
    ),
  });

describe('usePreviewAsEditor', () => {
  beforeEach(() => {
    mocks.permissions = [
      'codeComponents',
      'contentTemplates',
      'pageVariants',
      'brandKit',
      'patterns',
      'publish',
    ];
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('keeps every permission until it is turned on', () => {
    const { result } = renderPreview('/editor/canvas_page/1');

    expect(result.current.canPreviewAsEditor).toBe(true);
    expect(result.current.isPreviewingAsEditor).toBe(false);
    expect(result.current.hasPermission('codeComponents')).toBe(true);
  });

  it('sets aside the permissions to change shared parts in Edit', () => {
    const { result } = renderPreview('/editor/canvas_page/1');
    act(() => result.current.setPreviewAsEditor(true));

    expect(result.current.isPreviewingAsEditor).toBe(true);
    for (const permission of [
      'codeComponents',
      'contentTemplates',
      'pageVariants',
      'brandKit',
      'patterns',
    ]) {
      expect(result.current.hasPermission(permission)).toBe(false);
    }
    // Other permissions stay, e.g. to publish.
    expect(result.current.hasPermission('publish')).toBe(true);
    // Permissions the user does not have stay denied.
    expect(result.current.hasPermission('components')).toBe(false);
  });

  it('does not apply in Build', () => {
    const store = makeStore();
    store.dispatch(setPreviewAsEditor(true));
    const { result } = renderPreview('/code-editor/component/card', store);

    expect(result.current.canPreviewAsEditor).toBe(false);
    expect(result.current.isPreviewingAsEditor).toBe(false);
    expect(result.current.hasPermission('codeComponents')).toBe(true);
  });

  it("always previews inside a scope, such as Build's See as editors sheet", () => {
    const { result } = renderPreview('/build/library', makeStore(), true);

    expect(result.current.isPreviewingAsEditor).toBe(true);
    expect(result.current.hasPermission('patterns')).toBe(false);
    expect(result.current.hasPermission('publish')).toBe(true);
  });

  it('keeps the page as editors see it while the brand kit is open over it', () => {
    const store = makeStore();
    store.dispatch(setPreviewAsEditor(true));
    const { result } = renderPreview(
      '/editor/canvas_page/1?task=brand-kit',
      store,
    );

    expect(result.current.isPreviewingAsEditor).toBe(true);
  });

  it('is not offered to users who may not build', () => {
    mocks.permissions = ['patterns'];
    const store = makeStore();
    store.dispatch(setPreviewAsEditor(true));
    const { result } = renderPreview('/editor/canvas_page/1', store);

    expect(result.current.canPreviewAsEditor).toBe(false);
    expect(result.current.isPreviewingAsEditor).toBe(false);
    expect(result.current.hasPermission('patterns')).toBe(true);
  });

  it('lasts for the session', async () => {
    makeStore().dispatch(setPreviewAsEditor(true));
    expect(window.sessionStorage.getItem('Canvas.previewAsEditor.1')).toBe(
      'true',
    );

    // A reload in the same tab.
    vi.resetModules();
    const reloaded = await import('@/features/ui/uiSlice');
    expect(reloaded.initialState.previewAsEditor).toBe(true);

    makeStore().dispatch(setPreviewAsEditor(false));
    expect(
      window.sessionStorage.getItem('Canvas.previewAsEditor.1'),
    ).toBeNull();
  });
});
