import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

import { useAppSelector } from '@/app/hooks';
import { makeStore } from '@/app/store';
import IframeSwapper from '@/features/layout/preview/IframeSwapper';
import {
  notePreviewEdit,
  previewEditCount,
} from '@/features/layout/preview/previewEdits';
import {
  reloadPreview,
  selectPreviewHtml,
  setHtml,
} from '@/features/pagePreview/previewSlice';

const page = (text: string) =>
  `<!DOCTYPE html><html><head></head><body><p>${text}</p></body></html>`;

const setIsReloading = vi.fn();

function Swapper() {
  return (
    <IframeSwapper
      srcDocument={useAppSelector(selectPreviewHtml)}
      headStyles=""
      setIsReloading={setIsReloading}
      setInPlaceUpdates={() => {}}
      interactive={false}
    />
  );
}

describe('IframeSwapper', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 0),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('swaps in a loading document when an older render arrives meanwhile', async () => {
    const store = makeStore();
    store.dispatch(setHtml(page('initial'), previewEditCount()));
    const { container } = render(
      <Provider store={store}>
        <Swapper />
      </Provider>,
    );
    const activeFrame = () =>
      container.querySelector<HTMLIFrameElement>(
        'iframe[data-canvas-swap-active="true"]',
      )!;
    await waitFor(() => expect(setIsReloading).toHaveBeenLastCalledWith(false));
    const editsBeforeEdit = previewEditCount();

    // An edit shown in the preview; its render starts loading.
    notePreviewEdit();
    act(() => {
      store.dispatch(setHtml(page('newer'), previewEditCount()));
    });
    expect(setIsReloading).toHaveBeenLastCalledWith(true);
    // A render requested before the edit arrives while that one loads.
    act(() => {
      store.dispatch(setHtml(page('older'), editsBeforeEdit));
    });

    // jsdom doesn't fire load when srcdoc changes, so fire it as a browser
    // does once the loading document is parsed.
    const loadingFrame = container.querySelector<HTMLIFrameElement>(
      'iframe[data-canvas-swap-active="false"]',
    )!;
    expect(loadingFrame.srcdoc).toContain('newer');
    act(() => {
      loadingFrame.dispatchEvent(new Event('load'));
    });

    await waitFor(() => expect(activeFrame().srcdoc).toContain('newer'));
    expect(setIsReloading).toHaveBeenLastCalledWith(false);
  });

  it('keeps the newest document when an iframe loads twice before swapping', async () => {
    const store = makeStore();
    store.dispatch(setHtml(page('initial'), previewEditCount()));
    const { container } = render(
      <Provider store={store}>
        <Swapper />
      </Provider>,
    );
    const activeFrame = () =>
      container.querySelector<HTMLIFrameElement>(
        'iframe[data-canvas-swap-active="true"]',
      )!;
    await waitFor(() => expect(setIsReloading).toHaveBeenLastCalledWith(false));

    act(() => {
      store.dispatch(setHtml(page('stale'), previewEditCount()));
    });
    const loadingFrame = container.querySelector<HTMLIFrameElement>(
      'iframe[data-canvas-swap-active="false"]',
    )!;
    expect(loadingFrame.srcdoc).toContain('stale');

    // The stale document loads, and the fresh one arrives before the swap
    // that load scheduled has happened. It loads into the same iframe.
    act(() => {
      loadingFrame.dispatchEvent(new Event('load'));
      store.dispatch(setHtml(page('fresh'), previewEditCount()));
    });
    expect(loadingFrame.srcdoc).toContain('fresh');
    act(() => {
      loadingFrame.dispatchEvent(new Event('load'));
    });

    await waitFor(() => expect(activeFrame()).toBe(loadingFrame));
    // Let any swap still scheduled run, then check nothing swapped back.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(activeFrame()).toBe(loadingFrame);
    expect(activeFrame().srcdoc).toContain('fresh');
    expect(activeFrame().dataset.testCanvasContentInitialized).toBe('true');
  });

  it('loads the same markup again when a reload is requested', async () => {
    const store = makeStore();
    store.dispatch(setHtml(page('initial'), previewEditCount()));
    const { container } = render(
      <Provider store={store}>
        <Swapper />
      </Provider>,
    );
    const activeFrame = () =>
      container.querySelector<HTMLIFrameElement>(
        'iframe[data-canvas-swap-active="true"]',
      )!;
    await waitFor(() => expect(setIsReloading).toHaveBeenLastCalledWith(false));
    const inactiveFrame = container.querySelector<HTMLIFrameElement>(
      'iframe[data-canvas-swap-active="false"]',
    )!;
    inactiveFrame.srcdoc = '';

    // The same markup is not loaded again: its draft files are unchanged.
    act(() => {
      store.dispatch(setHtml(page('initial'), previewEditCount()));
    });
    expect(inactiveFrame.srcdoc).toBe('');

    // A draft file it loads changed, e.g. in the code editor.
    act(() => {
      store.dispatch(reloadPreview());
    });
    expect(setIsReloading).toHaveBeenLastCalledWith(true);
    expect(inactiveFrame.srcdoc).toContain('initial');
    act(() => {
      inactiveFrame.dispatchEvent(new Event('load'));
    });
    await waitFor(() => expect(activeFrame()).toBe(inactiveFrame));
    expect(setIsReloading).toHaveBeenLastCalledWith(false);
  });

  it('keeps the shown document while a reload supersedes one loaded before', async () => {
    const store = makeStore();
    store.dispatch(setHtml(page('initial'), previewEditCount()));
    const { container } = render(
      <Provider store={store}>
        <Swapper />
      </Provider>,
    );
    const activeFrame = () =>
      container.querySelector<HTMLIFrameElement>(
        'iframe[data-canvas-swap-active="true"]',
      )!;
    await waitFor(() => expect(setIsReloading).toHaveBeenLastCalledWith(false));
    const shownFrame = activeFrame();
    const loadingFrame = container.querySelector<HTMLIFrameElement>(
      'iframe[data-canvas-swap-active="false"]',
    )!;

    act(() => {
      store.dispatch(reloadPreview());
    });
    // The reloaded document loads, and another reload is requested before
    // the swap that load scheduled has happened. It loads the same markup
    // into the same iframe, which must not be swapped in until it loads.
    act(() => {
      loadingFrame.dispatchEvent(new Event('load'));
      store.dispatch(reloadPreview());
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(activeFrame()).toBe(shownFrame);

    act(() => {
      loadingFrame.dispatchEvent(new Event('load'));
    });
    await waitFor(() => expect(activeFrame()).toBe(loadingFrame));
  });
});
