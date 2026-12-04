import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen } from '@testing-library/react';

import Editor from '@/features/editor/Editor';
import { EditorFrameContext } from '@/features/ui/uiSlice';

const mocks = vi.hoisted(() => ({
  latestError: { current: undefined as any },
}));

vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));
vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => vi.fn(),
  useAppSelector: (selector: any) => selector({}),
}));
vi.mock(
  '@/features/error-handling/queryErrorSlice',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    selectLatestError: () => mocks.latestError.current,
  }),
);
vi.mock('@/features/ui/uiSlice', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectEditorFrameContext: () => EditorFrameContext.ENTITY,
}));
vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({ navigateToTemplateEditor: vi.fn() }),
}));
vi.mock('@/hooks/useReturnableLocation', () => ({ default: () => {} }));
vi.mock('@/hooks/useUndoRedo', () => ({
  useUndoRedo: () => ({ isUndoable: false, dispatchUndo: vi.fn() }),
}));
vi.mock('@/features/editorFrame/EditorFrame', () => ({ default: () => null }));
vi.mock('@/features/layout/LayoutLoader', () => ({ default: () => null }));
vi.mock('@/features/layout/TemplateLayout', () => ({ default: () => null }));
vi.mock('@/features/layout/PatternLayout', () => ({ default: () => null }));
vi.mock('@/components/error/ErrorBoundary', () => ({
  default: ({ children }: any) => children,
}));

const renderEditor = () =>
  render(
    <Theme>
      <Editor context={EditorFrameContext.ENTITY} />
    </Theme>,
  );

describe('Editor 409 handling', () => {
  beforeEach(() => {
    mocks.latestError.current = undefined;
  });

  it('shows the API lock message for a 409 with code 8', () => {
    mocks.latestError.current = {
      status: '409',
      errors: {
        errors: [
          {
            code: 8,
            detail:
              'This content has pending changes in the "Campaign" workspace. Publish or discard them there first, or switch to that workspace to continue editing.',
          },
        ],
      },
      message: '',
    };
    renderEditor();

    expect(
      screen.getByText(/pending changes in the "Campaign" workspace/),
    ).toBeInTheDocument();
    // The lock warning has no Refresh: refreshing cannot unlock the content.
    expect(
      screen.queryByRole('button', { name: 'Refresh' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/content was modified elsewhere/),
    ).not.toBeInTheDocument();
  });

  it('keeps the external-edit warning for other 409s', () => {
    mocks.latestError.current = {
      status: '409',
      errors: { errors: [{ code: 4, detail: 'Conflict.' }] },
      message: '',
    };
    renderEditor();

    expect(
      screen.getByText(/content was modified elsewhere/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });
});
