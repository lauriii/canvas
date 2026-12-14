import { ErrorBoundary } from 'react-error-boundary';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import { makeStore } from '@/app/store';
import PageDataForm from '@/components/PageDataForm';

const { hasPermissionMock, useGetDefaultPageVariantQueryMock } = vi.hoisted(
  () => ({
    hasPermissionMock: vi.fn<(permission: string) => boolean>(),
    useGetDefaultPageVariantQueryMock: vi.fn(() => ({ data: undefined })),
  }),
);

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => hasPermissionMock(permission),
}));

vi.mock('@/services/pageVariants', async () => ({
  ...(await vi.importActual('@/services/pageVariants')),
  useGetDefaultPageVariantQuery: useGetDefaultPageVariantQueryMock,
}));

vi.mock('@/services/pageDataForm', async () => ({
  ...(await vi.importActual('@/services/pageDataForm')),
  useGetPageDataFormQuery: () => ({
    currentData: undefined,
    error: undefined,
    fulfilledTimeStamp: undefined,
    isFetching: true,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/services/componentAndLayout', async () => ({
  ...(await vi.importActual('@/services/componentAndLayout')),
  useGetPageLayoutQuery: () => ({ isFetching: false }),
}));

vi.mock('@/hooks/useDrupalBehaviors', () => ({
  useDrupalBehaviors: vi.fn(),
}));

const renderPageDataForm = () =>
  render(
    <Provider store={makeStore()}>
      <MemoryRouter initialEntries={['/editor/canvas_page/1']}>
        <ErrorBoundary fallback={null}>
          <Routes>
            <Route
              path="/editor/:entityType/:entityId"
              element={<PageDataForm />}
            />
          </Routes>
        </ErrorBoundary>
      </MemoryRouter>
    </Provider>,
  );

describe('PageDataForm', () => {
  beforeEach(() => {
    useGetDefaultPageVariantQueryMock.mockClear();
  });

  it('does not request the default page variant without the page template permission', () => {
    hasPermissionMock.mockImplementation(
      (permission) => permission !== 'pageVariants',
    );
    renderPageDataForm();
    expect(useGetDefaultPageVariantQueryMock).toHaveBeenCalledWith(undefined, {
      skip: true,
    });
  });

  it('requests the default page variant with the page template permission', () => {
    hasPermissionMock.mockReturnValue(true);
    renderPageDataForm();
    expect(useGetDefaultPageVariantQueryMock).toHaveBeenCalledWith(undefined, {
      skip: false,
    });
  });
});
