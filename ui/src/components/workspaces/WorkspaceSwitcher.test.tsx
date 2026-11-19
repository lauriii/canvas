import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import WorkspaceSwitcher from './WorkspaceSwitcher';

import type { Workspace } from '@/types/Workspaces';

const workspace = (overrides: Partial<Workspace>): Workspace => ({
  id: 'canvas_default',
  label: 'Main',
  isDefault: true,
  isActive: false,
  pendingChangesCount: 0,
  access: { delete: false, publish: true },
  ...overrides,
});

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  refetch: vi.fn(),
  reload: vi.fn(),
  workspaces: [] as Workspace[],
  canCreate: true,
  setWorkflow: vi.fn(),
  // Whether the canvas_workflows module is installed.
  workflowsEnabled: false,
  canChooseWorkflow: true,
}));

vi.mock('@/services/workspacesApi', () => ({
  useGetWorkspacesQuery: () => ({
    data: {
      data: mocks.workspaces,
      activeWorkspaceId: 'canvas_default',
      canCreate: mocks.canCreate,
    },
    refetch: mocks.refetch,
  }),
  useActivateWorkspaceMutation: () => [mocks.activate, { isLoading: false }],
  useCreateWorkspaceMutation: () => [mocks.create, { isLoading: false }],
  useDeleteWorkspaceMutation: () => [mocks.remove, { isLoading: false }],
  useUnscheduleWorkspacePublishMutation: () => [vi.fn(), { isLoading: false }],
  useGetReviewWorkflowsQuery: (_arg: unknown, options: { skip: boolean }) => ({
    data: options.skip
      ? undefined
      : {
          data: [
            { id: 'canvas_workspace_review', label: 'Workspace review' },
            { id: 'legal', label: 'Legal review' },
          ],
          default: 'canvas_workspace_review',
          canChoose: mocks.canChooseWorkflow,
        },
  }),
  useSetWorkspaceReviewWorkflowMutation: () => [
    mocks.setWorkflow,
    { isLoading: false },
  ],
}));
vi.mock('@/utils/drupal-globals', () => ({
  // Without the canvas_workflows module there is no review state, no review
  // workflow and no schedule.
  getCanvasSettings: () => ({
    workflowsExtensionAvailable: mocks.workflowsEnabled,
  }),
  getWorkspacesSettings: () => ({
    activeWorkspace: { id: 'canvas_default', label: 'Main', isDefault: true },
    stagingWorkspaceId: 'canvas_default',
  }),
}));

const resolves = (value: unknown = {}) => ({
  unwrap: vi.fn().mockResolvedValue(value),
});
const rejects = () => ({
  unwrap: vi.fn().mockRejectedValue(new Error('request failed')),
});

const renderSwitcher = () =>
  render(
    <Theme>
      <WorkspaceSwitcher />
    </Theme>,
  );

const openAddDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByTestId('canvas-workspace-switcher'));
  await user.click(screen.getByTestId('canvas-workspace-add-button'));
};

describe('WorkspaceSwitcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canCreate = true;
    mocks.workflowsEnabled = false;
    mocks.canChooseWorkflow = true;
    mocks.workspaces = [
      workspace({ isActive: true }),
      workspace({
        id: 'campaign',
        label: 'Campaign',
        isDefault: false,
        pendingChangesCount: 2,
        access: { delete: true, publish: true },
      }),
    ];
    vi.stubGlobal('location', { ...window.location, reload: mocks.reload });
    // Radix Select needs these, and jsdom has neither.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('adding a workspace', () => {
    it('retries only the activation when activation fails after creation', async () => {
      mocks.create.mockReturnValue(resolves({ id: 'campaign-2' }));
      mocks.activate
        .mockReturnValueOnce(rejects())
        .mockReturnValueOnce(resolves());
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'Campaign 2',
      );
      const confirm = () =>
        screen.getByRole('button', { name: 'Add workspace' });

      await user.click(confirm());
      await waitFor(() => expect(mocks.activate).toHaveBeenCalledTimes(1));
      expect(mocks.reload).not.toHaveBeenCalled();

      await user.click(confirm());
      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));

      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(mocks.activate).toHaveBeenNthCalledWith(1, 'campaign-2');
      expect(mocks.activate).toHaveBeenNthCalledWith(2, 'campaign-2');
    });

    it('keeps the dialog open and does not activate when creation fails', async () => {
      mocks.create.mockReturnValue(rejects());
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'Campaign 2',
      );
      await user.click(screen.getByRole('button', { name: 'Add workspace' }));

      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      expect(mocks.activate).not.toHaveBeenCalled();
      expect(mocks.reload).not.toHaveBeenCalled();
      expect(
        screen.getByTestId('canvas-workspace-label-input'),
      ).toBeInTheDocument();
    });

    it('starts fresh after the dialog is closed', async () => {
      mocks.create
        .mockReturnValueOnce(resolves({ id: 'first' }))
        .mockReturnValueOnce(resolves({ id: 'second' }));
      mocks.activate
        .mockReturnValueOnce(rejects())
        .mockReturnValueOnce(resolves());
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'First',
      );
      await user.click(screen.getByRole('button', { name: 'Add workspace' }));
      await waitFor(() => expect(mocks.activate).toHaveBeenCalledTimes(1));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      await openAddDialog(user);
      expect(screen.getByTestId('canvas-workspace-label-input')).toHaveValue(
        '',
      );
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'Second',
      );
      await user.click(screen.getByRole('button', { name: 'Add workspace' }));

      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
      expect(mocks.create).toHaveBeenCalledTimes(2);
      expect(mocks.activate).toHaveBeenLastCalledWith('second');
    });
  });

  describe('switching workspaces', () => {
    it('activates an inactive workspace and reloads', async () => {
      mocks.activate.mockReturnValue(resolves());
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.click(screen.getByRole('button', { name: 'Campaign' }));

      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
      expect(mocks.activate).toHaveBeenCalledWith('campaign');
    });

    it('does not reload when activation fails', async () => {
      mocks.activate.mockReturnValue(rejects());
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.click(screen.getByRole('button', { name: 'Campaign' }));

      await waitFor(() => expect(mocks.activate).toHaveBeenCalledTimes(1));
      expect(mocks.reload).not.toHaveBeenCalled();
    });

    it('does nothing when selecting the active workspace', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.click(
        within(screen.getAllByTestId('canvas-workspace-item')[0]).getByRole(
          'button',
        ),
      );

      expect(mocks.activate).not.toHaveBeenCalled();
      expect(mocks.reload).not.toHaveBeenCalled();
    });
  });

  describe('deleting a workspace', () => {
    const deleteCampaign = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.click(
        screen.getByRole('button', { name: 'More options for Campaign' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Delete workspace' }),
      );
      expect(
        screen.getByText('This will discard 2 pending changes.'),
      ).toBeVisible();
      await user.click(
        screen.getByRole('button', { name: 'Delete workspace' }),
      );
    };

    it('reloads after deleting the active workspace', async () => {
      mocks.workspaces = mocks.workspaces.map((ws) => ({
        ...ws,
        isActive: ws.id === 'campaign',
      }));
      mocks.remove.mockReturnValue(resolves());
      const user = userEvent.setup();
      renderSwitcher();

      await deleteCampaign(user);

      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
      expect(mocks.remove).toHaveBeenCalledWith('campaign');
      expect(mocks.refetch).not.toHaveBeenCalled();
    });

    it('re-fetches without reloading after deleting an inactive workspace', async () => {
      mocks.remove.mockReturnValue(resolves());
      const user = userEvent.setup();
      renderSwitcher();

      await deleteCampaign(user);

      await waitFor(() => expect(mocks.refetch).toHaveBeenCalledTimes(1));
      expect(mocks.remove).toHaveBeenCalledWith('campaign');
      expect(mocks.reload).not.toHaveBeenCalled();
    });
  });

  describe('listing workspaces', () => {
    it('offers "Add workspace" to a user who may create one', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));

      expect(screen.getAllByTestId('canvas-workspace-item')).toHaveLength(2);
      expect(
        screen.getByTestId('canvas-workspace-add-button'),
      ).toBeInTheDocument();
    });

    it('hides "Add workspace" from a user who may not create one', async () => {
      mocks.canCreate = false;
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));

      expect(screen.getAllByTestId('canvas-workspace-item')).toHaveLength(2);
      expect(
        screen.queryByTestId('canvas-workspace-add-button'),
      ).not.toBeInTheDocument();
    });

    it('filters by search text, ignoring case', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      expect(screen.getAllByTestId('canvas-workspace-item')).toHaveLength(2);

      await user.type(screen.getByLabelText('Search workspaces'), 'CAMP');

      const items = screen.getAllByTestId('canvas-workspace-item');
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent('Campaign');
    });

    it('says so when no workspace matches the search', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.type(screen.getByLabelText('Search workspaces'), 'nothing');

      expect(screen.getByText('No workspaces found')).toBeInTheDocument();
    });

    it('offers delete only for non-default workspaces the user can delete', async () => {
      mocks.workspaces = [
        // Main never offers delete, even with the access flag.
        workspace({ isActive: true, access: { delete: true, publish: true } }),
        workspace({
          id: 'campaign',
          label: 'Campaign',
          isDefault: false,
          access: { delete: true, publish: true },
        }),
        workspace({
          id: 'locked',
          label: 'Locked',
          isDefault: false,
          access: { delete: false, publish: true },
        }),
      ];
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));

      expect(
        screen.getByRole('button', { name: 'More options for Campaign' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'More options for Main' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'More options for Locked' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('choosing a review workflow', () => {
    const select = () =>
      screen.getByTestId('canvas-workspace-review-workflow-select');
    const choose = async (
      user: ReturnType<typeof userEvent.setup>,
      option: string,
    ) => {
      await user.click(select());
      await user.click(await screen.findByRole('option', { name: option }));
    };

    beforeEach(() => {
      mocks.workflowsEnabled = true;
      mocks.create.mockReturnValue(resolves({ id: 'campaign-2' }));
      mocks.activate.mockReturnValue(resolves());
      mocks.setWorkflow.mockReturnValue(resolves());
    });

    it('is not offered without the canvas_workflows module', async () => {
      mocks.workflowsEnabled = false;
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);

      expect(
        screen.queryByTestId('canvas-workspace-review-workflow-select'),
      ).not.toBeInTheDocument();
    });

    it('is not offered to a user who may not choose', async () => {
      mocks.canChooseWorkflow = false;
      mocks.workspaces = [
        workspace({ isActive: true }),
        workspace({
          id: 'campaign',
          label: 'Campaign',
          isDefault: false,
          reviewWorkflow: 'canvas_workspace_review',
          canSetReviewWorkflow: false,
        }),
      ];
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      expect(
        screen.queryByRole('button', { name: 'More options for Campaign' }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByTestId('canvas-workspace-add-button'));
      expect(
        screen.queryByTestId('canvas-workspace-review-workflow-select'),
      ).not.toBeInTheDocument();
    });

    it('creates a workspace with the default workflow unless another is chosen', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);
      expect(select()).toHaveTextContent('Workspace review');
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'Campaign 2',
      );
      await user.click(screen.getByRole('button', { name: 'Add workspace' }));
      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));

      expect(mocks.create).toHaveBeenCalledWith({ label: 'Campaign 2' });
      // The server already gave the workspace the default workflow.
      expect(mocks.setWorkflow).not.toHaveBeenCalled();
    });

    it('creates a workspace without review when "None" is chosen', async () => {
      const user = userEvent.setup();
      renderSwitcher();

      await openAddDialog(user);
      await user.type(
        screen.getByTestId('canvas-workspace-label-input'),
        'Campaign 2',
      );
      await choose(user, 'None');
      await user.click(screen.getByRole('button', { name: 'Add workspace' }));
      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));

      expect(mocks.setWorkflow).toHaveBeenCalledWith({
        id: 'campaign-2',
        workflow: null,
      });
      expect(mocks.activate).toHaveBeenCalledWith('campaign-2');
    });

    it('changes the review workflow of an existing workspace', async () => {
      mocks.workspaces = [
        workspace({ isActive: true }),
        workspace({
          id: 'campaign',
          label: 'Campaign',
          isDefault: false,
          reviewWorkflow: 'canvas_workspace_review',
          canSetReviewWorkflow: true,
        }),
      ];
      const user = userEvent.setup();
      renderSwitcher();

      await user.click(screen.getByTestId('canvas-workspace-switcher'));
      await user.click(
        screen.getByRole('button', { name: 'More options for Campaign' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Change review workflow' }),
      );
      const dialog = await screen.findByRole('dialog', {
        name: 'Review workflow of Campaign',
      });
      const save = within(dialog).getByRole('button', { name: 'Save' });
      // Nothing to save until the choice differs from the stored workflow.
      expect(save).toBeDisabled();
      expect(select()).toHaveTextContent('Workspace review');

      await choose(user, 'Legal review');
      await user.click(save);

      await waitFor(() =>
        expect(mocks.setWorkflow).toHaveBeenCalledWith({
          id: 'campaign',
          workflow: 'legal',
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Review workflow of Campaign' }),
        ).not.toBeInTheDocument(),
      );
      // The switcher stays in the same workspace, so there is no reload.
      expect(mocks.reload).not.toHaveBeenCalled();
    });
  });
});
