import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { addOrUpdateAutoSavesHash } from '@/components/review/PublishReview.slice';

import {
  pageLayoutAutoSavesKey,
  RESTORE_CONFLICT_MESSAGE,
  RESTORE_ERROR_MESSAGE,
  useRestorePageRevision,
} from './useRestorePageRevision';

const layoutHashes = {
  'canvas_page:1:en': { autoSaveStartingPoint: 'start', hash: 'before' },
};
const restoredHashes = {
  'canvas_page:1:en': { autoSaveStartingPoint: 'start', hash: 'after' },
};

const mocks = vi.hoisted(() => ({
  // What happened, in order.
  steps: [] as string[],
  dispatch: vi.fn(),
  navigate: vi.fn(),
  restore: vi.fn(),
  waitForEditorWrites: vi.fn(),
  reloadEditedPage: vi.fn(),
  initiateLayout: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  state: {
    publishReview: {
      autoSavesHash: {} as Record<string, unknown>,
      clientInstanceId: 'client-1',
    },
  },
}));

vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppStore: () => ({ getState: () => mocks.state }),
}));

vi.mock('react-router', () => ({
  useNavigate: () => mocks.navigate,
}));

vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

vi.mock('@/services/content', () => ({
  useRestorePageRevisionMutation: () => [mocks.restore],
}));

vi.mock('@/services/componentAndLayout', () => ({
  componentAndLayoutApi: {
    endpoints: { getPageLayout: { initiate: mocks.initiateLayout } },
  },
}));

vi.mock('@/features/pageHistory/reloadEditedPage', () => ({
  waitForEditorWrites: mocks.waitForEditorWrites,
  reloadEditedPage: mocks.reloadEditedPage,
}));

const restoreResponds = (result: Promise<unknown>) =>
  mocks.restore.mockImplementation((arg) => {
    mocks.steps.push('restore');
    return { unwrap: () => result, arg };
  });

const renderRestore = () => renderHook(() => useRestorePageRevision()).result;

describe('useRestorePageRevision', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.steps = [];
    mocks.state.publishReview.autoSavesHash = {
      [pageLayoutAutoSavesKey('1')]: layoutHashes,
    };
    mocks.dispatch.mockImplementation((action) => {
      mocks.steps.push(action?.type ?? 'thunk');
      return Promise.resolve();
    });
    mocks.waitForEditorWrites.mockImplementation(async () => {
      mocks.steps.push('waitForEditorWrites');
    });
    mocks.reloadEditedPage.mockImplementation(async () => {
      mocks.steps.push('reloadEditedPage');
    });
    mocks.navigate.mockImplementation(() => mocks.steps.push('navigate'));
    mocks.initiateLayout.mockReturnValue({ type: 'getPageLayout' });
  });

  it('sends the hashes stored for the page layout', async () => {
    restoreResponds(
      Promise.resolve({ hasDraft: true, autoSaves: restoredHashes }),
    );
    const result = renderRestore();
    await act(() => result.current.restoreRevision('1', 9));
    expect(pageLayoutAutoSavesKey('1')).toBe(
      'canvas/api/v0/layout/canvas_page/1',
    );
    expect(mocks.restore).toHaveBeenCalledWith({
      entityId: '1',
      revisionId: 9,
      autoSaves: layoutHashes,
      clientInstanceId: 'client-1',
    });
    expect(mocks.initiateLayout).not.toHaveBeenCalled();
  });

  it('restores after the editor writes, then reloads the editor', async () => {
    restoreResponds(
      Promise.resolve({ hasDraft: true, autoSaves: restoredHashes }),
    );
    const result = renderRestore();
    let restored: boolean | undefined;
    await act(async () => {
      restored = await result.current.restoreRevision('1', 9);
    });
    expect(restored).toBe(true);
    expect(mocks.steps).toEqual([
      'waitForEditorWrites',
      'restore',
      addOrUpdateAutoSavesHash.type,
      'reloadEditedPage',
      'navigate',
    ]);
    expect(mocks.dispatch).toHaveBeenCalledWith(
      addOrUpdateAutoSavesHash({
        [pageLayoutAutoSavesKey('1')]: restoredHashes,
      }),
    );
    expect(mocks.reloadEditedPage).toHaveBeenCalledWith(mocks.dispatch, '1');
    expect(mocks.navigate).toHaveBeenCalledWith('/editor/canvas_page/1');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Version restored');
  });

  it('loads the layout hashes first when there are none', async () => {
    mocks.state.publishReview.autoSavesHash = {};
    restoreResponds(
      Promise.resolve({ hasDraft: true, autoSaves: restoredHashes }),
    );
    const result = renderRestore();
    await act(() => result.current.restoreRevision('1', 9));
    expect(mocks.initiateLayout).toHaveBeenCalledWith(
      { entityId: '1', entityType: 'canvas_page' },
      { subscribe: false },
    );
    expect(mocks.steps.indexOf('getPageLayout')).toBeLessThan(
      mocks.steps.indexOf('restore'),
    );
  });

  it('refuses a second restore while one is in progress', async () => {
    let respond: (value: unknown) => void = () => {};
    restoreResponds(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    const result = renderRestore();
    let first: Promise<boolean> | undefined;
    let second: boolean | undefined;
    await act(async () => {
      first = result.current.restoreRevision('1', 9);
      second = await result.current.restoreRevision('1', 8);
    });
    expect(second).toBe(false);
    expect(result.current.isRestoring).toBe(true);
    await act(async () => {
      respond({ hasDraft: true, autoSaves: restoredHashes });
      await first;
    });
    expect(mocks.restore).toHaveBeenCalledTimes(1);
    expect(result.current.isRestoring).toBe(false);
  });

  it('says when someone else changed the page', async () => {
    restoreResponds(Promise.reject({ status: 409, data: { errors: [] } }));
    const result = renderRestore();
    let restored: boolean | undefined;
    await act(async () => {
      restored = await result.current.restoreRevision('1', 9);
    });
    expect(restored).toBe(false);
    expect(mocks.toastError).toHaveBeenCalledWith(
      RESTORE_CONFLICT_MESSAGE,
      expect.objectContaining({
        action: expect.objectContaining({ label: 'Refresh' }),
      }),
    );
    expect(mocks.reloadEditedPage).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('says why the server refused', async () => {
    restoreResponds(
      Promise.reject({
        status: 422,
        data: { errors: ['This version has no translation.'] },
      }),
    );
    const result = renderRestore();
    await act(() => result.current.restoreRevision('1', 9));
    expect(mocks.toastError).toHaveBeenCalledWith(
      'This version has no translation.',
    );
  });

  it('says when restoring failed otherwise', async () => {
    restoreResponds(Promise.reject({ status: 500 }));
    const result = renderRestore();
    await act(() => result.current.restoreRevision('1', 9));
    expect(mocks.toastError).toHaveBeenCalledWith(RESTORE_ERROR_MESSAGE);
  });
});
