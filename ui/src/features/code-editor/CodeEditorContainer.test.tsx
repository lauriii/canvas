import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import CodeEditorContainer from '@/features/code-editor/CodeEditorContainer';

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => true,
  hasPermissions: () => true,
}));

vi.mock('@/features/code-editor/CodeEditorUi', () => ({
  default: () => <div>Code editor</div>,
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetCodeComponentsQuery: (() => ({
    data: {
      card: { machineName: 'card', name: 'Card' },
      remote: { machineName: 'remote', name: 'Remote', type: 'external' },
    },
    isLoading: false,
  })) as never,
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const element = (
    <>
      <CodeEditorContainer />
      <Location />
    </>
  );
  const router = createMemoryRouter(
    [
      { path: '/code-editor/', element },
      { path: '/code-editor/component/:codeComponentId', element },
      { path: '*', element: <Location /> },
    ],
    { initialEntries: [location] },
  );
  render(
    <Provider store={makeStore()}>
      <RouterProvider router={router} />
    </Provider>,
  );
  return decodeURIComponent(screen.getByTestId('location').textContent ?? '');
};

describe('CodeEditorContainer', () => {
  it("sends the code editor without a component to Build's list, keeping the page Build was opened from", () => {
    expect(renderAt('/code-editor/?from=/editor/canvas_page/6')).toBe(
      '/build/components?from=/editor/canvas_page/6',
    );
  });

  it("sends a headless frontend's component to Build's list", () => {
    expect(renderAt('/code-editor/component/remote')).toBe('/build/components');
  });

  it('opens the code editor for a code component', () => {
    expect(renderAt('/code-editor/component/card')).toBe(
      '/code-editor/component/card',
    );
    expect(screen.getByText('Code editor')).toBeInTheDocument();
  });
});
