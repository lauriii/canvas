import { useEffect } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';

import { useAppDispatch } from '@/app/hooks';
import { makeStore } from '@/app/store';
import {
  setFirstLoadComplete,
  setViewportMinHeight,
  setViewportWidth,
} from '@/features/ui/uiSlice';

import HeadlessPreview from './HeadlessPreview';

import type { HeadlessPreviewHostEvent } from '@drupal-canvas/headless-host';
import type { HeadlessSettings } from '@drupal-canvas/types';

let latestOnHeight: ((height: number) => void) | undefined;
let latestOnEvent: ((event: HeadlessPreviewHostEvent) => void) | undefined;
let navigateTo: ReturnType<typeof useNavigate> | undefined;
const setViewportHeight = vi.fn();
const activate = vi.fn().mockResolvedValue(undefined);
const PREVIEW_HEIGHT_PROPERTY = '--canvas-headless-preview-height';
const contentGeometry = [
  {
    type: 'region' as const,
    id: 'content',
    markerFormat: 'template' as const,
    rect: {
      top: 0,
      left: 0,
      right: 800,
      bottom: 50,
      width: 800,
      height: 50,
    },
  },
];

vi.mock('@/features/layout/preview/PreviewGeometryContext', () => ({
  usePreviewGeometryUpdater: () => ({
    updateGeometry: vi.fn(),
    clearGeometry: vi.fn(),
  }),
}));

vi.mock('@/features/layout/previewOverlay/ViewportOverlay', () => ({
  default: () => null,
}));

vi.mock('@drupal-canvas/headless-host', () => ({
  CANVAS_COMPONENT_PREVIEW_PATH: '/api/canvas/component-preview',
  CANVAS_COMPONENT_PREVIEW_QUERY: 'componentId',
  createHeadlessPreviewHost: vi.fn(
    ({
      onEvent,
      onHeight,
    }: {
      onEvent?: (event: HeadlessPreviewHostEvent) => void;
      onHeight?: (height: number) => void;
    }) => {
      latestOnHeight = onHeight;
      latestOnEvent = onEvent;
      return {
        activate,
        attach: vi.fn(),
        destroy: vi.fn(),
        refresh: vi.fn(),
        setViewportHeight,
      };
    },
  ),
}));

const NavigationBridge = () => {
  navigateTo = useNavigate();
  return null;
};

// Resets the first load in a mount effect, as the Editor does when it mounts
// in the same commit as the preview.
const ResettingParent = ({ children }: { children: React.ReactNode }) => {
  const dispatch = useAppDispatch();
  useEffect(() => {
    dispatch(setFirstLoadComplete(false));
  }, [dispatch]);
  return children;
};

const SETTINGS: HeadlessSettings = {
  frontendUrl: 'http://localhost:3000',
  frontends: ['http://localhost:3000'],
  frontendOrigin: 'http://localhost:3000',
  draftUrl: 'http://localhost:3000/api/draft',
  assertionUrl: '/canvas-headless/assertion',
};

function renderPreview(
  viewportMinHeight: number,
  initialEntry = '/node/1',
  routePath = '/:entityType/:entityId',
  Parent: React.FC<{ children: React.ReactNode }> = ({ children }) => children,
) {
  const store = makeStore();
  store.dispatch(setViewportWidth(800));
  store.dispatch(setViewportMinHeight(viewportMinHeight));

  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <NavigationBridge />
        <Routes>
          <Route
            path={routePath}
            element={
              <Parent>
                <HeadlessPreview settings={SETTINGS} autoSavesHash={{}} />
              </Parent>
            }
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  return store;
}

function getPreviewHeight(element: HTMLElement) {
  return {
    declaration: element.style.height,
    value: element.style.getPropertyValue(PREVIEW_HEIGHT_PROPERTY),
  };
}

describe('HeadlessPreview', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('activates a content-template preview through its selected content entity', async () => {
    renderPreview(
      500,
      '/template/node/article/full/42',
      '/template/:entityType/:bundle/:viewMode/:previewEntityId',
    );

    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith({
        entity_type: 'node',
        entity: '42',
        view_mode: 'full',
      }),
    );
  });

  it('shows a notice instead of activating the unsaved sample preview entity', async () => {
    activate.mockClear();
    const store = renderPreview(
      500,
      '/template/node/article/full/sample',
      '/template/:entityType/:bundle/:viewMode/:previewEntityId',
      ResettingParent,
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'The frontend cannot preview sample content.',
    );
    expect(document.querySelector('iframe')).toBeNull();
    expect(activate).not.toHaveBeenCalled();
    // The editor frame stays hidden until the first load completes, so the
    // notice must survive a reset by the parent.
    await waitFor(() =>
      expect(store.getState().ui.firstLoadComplete).toBe(true),
    );
  });

  it('ignores viewportMinHeight for non-full view modes so the frame is content-sized', async () => {
    renderPreview(
      500,
      '/template/node/article/teaser/42',
      '/template/:entityType/:bundle/:viewMode/:previewEntityId',
    );

    // The device-viewport floor never reaches the app or the frame: a non-full
    // view mode is sized entirely by its reported content height.
    await waitFor(() => expect(setViewportHeight).toHaveBeenCalledWith(0));

    const iframe = screen.getByTestId('canvas-headless-iframe');
    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '0px',
    });

    act(() => latestOnHeight?.(200));
    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '200px',
    });
  });

  it('falls back to viewportMinHeight before any height report arrives', () => {
    renderPreview(500);
    const iframe = screen.getByTestId('canvas-headless-iframe');
    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '500px',
    });
  });

  it('warns only after the frontend reports no editable content region and clears the warning when it returns', () => {
    renderPreview(500);
    const warning = /did not render an editable content region/;
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    act(() => latestOnEvent?.({ type: 'geometry', geometry: [] }));
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    act(() => latestOnHeight?.(500));
    expect(screen.getByText(warning)).toBeInTheDocument();

    act(() =>
      latestOnEvent?.({
        type: 'geometry',
        geometry: contentGeometry,
      }),
    );
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it.each(['height', 'geometry'] as const)(
    'waits for fresh reports after a reload when %s arrives first',
    (firstReport) => {
      renderPreview(500);
      const warning = /did not render an editable content region/;
      const iframe = screen.getByTestId('canvas-headless-iframe');
      act(() => {
        latestOnEvent?.({ type: 'geometry', geometry: contentGeometry });
        latestOnHeight?.(1200);
      });

      // A healthy reload must not flash the warning while its new document
      // reports height and geometry in either order.
      act(() =>
        latestOnEvent?.({ type: 'geometry', geometry: [], reset: true }),
      );
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      expect(getPreviewHeight(iframe).value).toBe('1200px');
      expect(screen.getByTestId('canvas-headless-viewport')).toHaveStyle({
        height: '1200px',
      });
      const reportHeight = () => latestOnHeight?.(800);
      const reportGeometry = () =>
        latestOnEvent?.({ type: 'geometry', geometry: contentGeometry });
      act(firstReport === 'height' ? reportHeight : reportGeometry);
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      act(firstReport === 'height' ? reportGeometry : reportHeight);
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      expect(getPreviewHeight(iframe).value).toBe('800px');

      // An actual empty snapshot still warns after both new reports arrive.
      act(() =>
        latestOnEvent?.({ type: 'geometry', geometry: [], reset: true }),
      );
      const reportEmptyGeometry = () =>
        latestOnEvent?.({ type: 'geometry', geometry: [] });
      act(firstReport === 'height' ? reportHeight : reportEmptyGeometry);
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      act(firstReport === 'height' ? reportEmptyGeometry : reportHeight);
      expect(screen.getByText(warning)).toBeInTheDocument();

      act(() =>
        latestOnEvent?.({ type: 'geometry', geometry: [], reset: true }),
      );
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    },
  );

  it('follows reported content height when it exceeds viewportMinHeight', () => {
    renderPreview(500);
    act(() => latestOnHeight?.(1200));

    const iframe = screen.getByTestId('canvas-headless-iframe');
    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '1200px',
    });
  });

  it('floors the iframe height at viewportMinHeight for shorter content', () => {
    renderPreview(500);
    act(() => latestOnHeight?.(200));

    const iframe = screen.getByTestId('canvas-headless-iframe');
    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '500px',
    });
  });

  it('keeps the previous frame height until the next page reports its height', () => {
    renderPreview(500);
    act(() => latestOnHeight?.(1200));

    act(() => navigateTo?.('/node/2'));

    expect(screen.getByTestId('canvas-headless-viewport')).toHaveStyle({
      height: '1200px',
    });
    expect(
      getPreviewHeight(screen.getByTestId('canvas-headless-iframe')),
    ).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '1200px',
    });
    expect(
      getPreviewHeight(screen.getByTestId('canvas-headless-pending-iframe')),
    ).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '500px',
    });

    act(() => latestOnHeight?.(300));

    expect(screen.getByTestId('canvas-headless-viewport')).toHaveStyle({
      height: '500px',
    });
    expect(
      screen.queryByTestId('canvas-headless-pending-iframe'),
    ).not.toBeInTheDocument();
  });

  it.each(['before', 'after'])(
    'does not activate a canceled page that reports readiness %s navigating back',
    (readinessOrder) => {
      renderPreview(500);
      act(() => latestOnHeight?.(1200));
      const firstPageIframe = screen.getByTestId('canvas-headless-iframe');

      act(() => navigateTo?.('/node/2'));
      const secondPageOnHeight = latestOnHeight;
      expect(secondPageOnHeight).toBeDefined();

      act(() => {
        if (readinessOrder === 'before') {
          secondPageOnHeight?.(700);
        }
        navigateTo?.('/node/1');
        if (readinessOrder === 'after') {
          secondPageOnHeight?.(700);
        }
      });

      expect(screen.getByTestId('canvas-headless-iframe')).toBe(
        firstPageIframe,
      );
      expect(
        screen.queryByTestId('canvas-headless-pending-iframe'),
      ).not.toBeInTheDocument();

      // Reopening the canceled page must wait for its new iframe to report readiness.
      act(() => navigateTo?.('/node/2'));
      const nextPageIframe = screen.getByTestId(
        'canvas-headless-pending-iframe',
      );
      expect(screen.getByTestId('canvas-headless-iframe')).toBe(
        firstPageIframe,
      );

      act(() => latestOnHeight?.(800));
      expect(screen.getByTestId('canvas-headless-iframe')).toBe(nextPageIframe);
      expect(
        screen.queryByTestId('canvas-headless-pending-iframe'),
      ).not.toBeInTheDocument();
    },
  );

  it('shows progress while waiting for the next page to become ready', () => {
    vi.useFakeTimers();
    renderPreview(500);

    act(() => navigateTo?.('/node/2'));
    expect(
      screen.queryByRole('progressbar', { name: 'Loading Preview' }),
    ).not.toBeInTheDocument();

    act(() => vi.advanceTimersByTime(500));
    expect(
      screen.getByRole('progressbar', { name: 'Loading Preview' }),
    ).toBeInTheDocument();

    act(() => latestOnHeight?.(700));
    expect(
      screen.queryByRole('progressbar', { name: 'Loading Preview' }),
    ).not.toBeInTheDocument();
  });

  it('keeps a height committed while the host temporarily probes the iframe', () => {
    renderPreview(500);
    const iframe = screen.getByTestId('canvas-headless-iframe');
    const heightDeclaration = iframe.style.height;

    iframe.style.height = '1500px';
    act(() => latestOnHeight?.(1200));
    iframe.style.height = heightDeclaration;

    expect(getPreviewHeight(iframe)).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '1200px',
    });
  });

  it('sends device viewport-height changes to the embedded app', async () => {
    const store = renderPreview(500);
    await waitFor(() => expect(setViewportHeight).toHaveBeenCalledWith(500));

    act(() => {
      store.dispatch(setViewportMinHeight(800));
    });

    await waitFor(() => expect(setViewportHeight).toHaveBeenCalledWith(800));
    expect(
      getPreviewHeight(screen.getByTestId('canvas-headless-iframe')),
    ).toEqual({
      declaration: `var(${PREVIEW_HEIGHT_PROPERTY})`,
      value: '800px',
    });
  });
});
