import { useMemo, useState } from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  DotsVerticalIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  Popover,
  ScrollArea,
  Separator,
  Text,
  TextField,
} from '@radix-ui/themes';

import Dialog from '@/components/Dialog';
import ReviewWorkflowSelect from '@/components/workspaces/ReviewWorkflowSelect';
import {
  formatScheduledDate,
  isWorkspaceWorkflowsEnabled,
} from '@/components/workspaces/utils';
import WorkspaceStatusBadge from '@/components/workspaces/WorkspaceStatusBadge';
import {
  useActivateWorkspaceMutation,
  useCreateWorkspaceMutation,
  useDeleteWorkspaceMutation,
  useGetReviewWorkflowsQuery,
  useGetWorkspacesQuery,
  useSetWorkspaceReviewWorkflowMutation,
  useUnscheduleWorkspacePublishMutation,
} from '@/services/workspacesApi';
import { getWorkspacesSettings } from '@/utils/drupal-globals';

import type { Workspace } from '@/types/Workspaces';

import styles from './WorkspaceSwitcher.module.css';

const WorkspaceSwitcher = () => {
  const workspacesSettings = getWorkspacesSettings();
  const workflowsEnabled = isWorkspaceWorkflowsEnabled();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  // Set once creation succeeds so a retry after a failed activation does not
  // create a second workspace.
  const [createdWorkspaceId, setCreatedWorkspaceId] = useState<string | null>(
    null,
  );
  const [deleteCandidate, setDeleteCandidate] = useState<Workspace | null>(
    null,
  );
  // The review workflow chosen for the new workspace: undefined until the
  // user chooses, which means the default; null means no review.
  const [newWorkflow, setNewWorkflow] = useState<string | null | undefined>(
    undefined,
  );
  // The workspace whose review workflow is being changed, and the choice.
  const [workflowCandidate, setWorkflowCandidate] = useState<Workspace | null>(
    null,
  );
  const [candidateWorkflow, setCandidateWorkflow] = useState<string | null>(
    null,
  );

  const { data: workspacesData, refetch } = useGetWorkspacesQuery(undefined, {
    skip: !workspacesSettings,
  });
  const [activateWorkspace, { isLoading: isActivating }] =
    useActivateWorkspaceMutation();
  const [createWorkspace, { isLoading: isCreating }] =
    useCreateWorkspaceMutation();
  const [deleteWorkspace, { isLoading: isDeleting }] =
    useDeleteWorkspaceMutation();
  const [unschedulePublish] = useUnscheduleWorkspacePublishMutation();
  const { data: reviewWorkflows } = useGetReviewWorkflowsQuery(undefined, {
    skip: !workspacesSettings || !workflowsEnabled,
  });
  const [setReviewWorkflow, { isLoading: isSettingWorkflow }] =
    useSetWorkspaceReviewWorkflowMutation();
  // Only users with the permission choose; others get the default workflow.
  const canChooseWorkflow = workflowsEnabled && !!reviewWorkflows?.canChoose;
  const defaultWorkflow = reviewWorkflows?.default ?? null;
  const selectedNewWorkflow =
    newWorkflow === undefined ? defaultWorkflow : newWorkflow;

  const workspaces = useMemo(
    () => workspacesData?.data ?? [],
    [workspacesData],
  );
  const activeWorkspace = workspaces.find((ws) => ws.isActive) ?? null;
  const canCreate = workspacesData?.canCreate ?? false;

  const filteredWorkspaces = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) {
      return workspaces;
    }
    return workspaces.filter((ws) => ws.label.toLowerCase().includes(term));
  }, [search, workspaces]);

  if (!workspacesSettings) {
    return null;
  }

  const triggerLabel =
    activeWorkspace?.label ??
    workspacesSettings.activeWorkspace?.label ??
    'Select workspace';
  const triggerBadgeInfo =
    activeWorkspace ?? workspacesSettings.activeWorkspace;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch('');
    }
  };

  const handleSelect = async (workspace: Workspace) => {
    if (workspace.isActive || isActivating) {
      setOpen(false);
      return;
    }
    try {
      await activateWorkspace(workspace.id).unwrap();
    } catch {
      // Errors surface through the global query error handling.
      return;
    }
    // Full reload on purpose: caches and editor state are scoped to the old
    // workspace, and reloading is the v1 way to re-scope them.
    window.location.reload();
  };

  const handleAddWorkspace = async () => {
    const label = newLabel.trim();
    if (!label || isCreating || isActivating || isSettingWorkflow) {
      return;
    }
    try {
      let workspaceId = createdWorkspaceId;
      if (!workspaceId) {
        const workspace = await createWorkspace({ label }).unwrap();
        workspaceId = workspace.id;
        setCreatedWorkspaceId(workspaceId);
      }
      // The server gives a new workspace the default workflow.
      if (canChooseWorkflow && selectedNewWorkflow !== defaultWorkflow) {
        await setReviewWorkflow({
          id: workspaceId,
          workflow: selectedNewWorkflow,
        }).unwrap();
      }
      await activateWorkspace(workspaceId).unwrap();
    } catch {
      // Errors surface through the global query error handling.
      return;
    }
    // See handleSelect: a full reload re-scopes the app to the new workspace.
    window.location.reload();
  };

  const handleDeleteWorkspace = async () => {
    if (!deleteCandidate || isDeleting) {
      return;
    }
    const wasActive = deleteCandidate.isActive;
    try {
      await deleteWorkspace(deleteCandidate.id).unwrap();
    } catch {
      // Errors surface through the global query error handling.
      return;
    }
    setDeleteCandidate(null);
    if (wasActive) {
      // The server fell back to another workspace, so reload.
      window.location.reload();
      return;
    }
    refetch();
  };

  const handleSetReviewWorkflow = async () => {
    if (!workflowCandidate || isSettingWorkflow) {
      return;
    }
    try {
      await setReviewWorkflow({
        id: workflowCandidate.id,
        workflow: candidateWorkflow,
      }).unwrap();
    } catch {
      // Errors surface through the global query error handling.
      return;
    }
    setWorkflowCandidate(null);
  };

  const handleCancelSchedule = (workspace: Workspace) => {
    unschedulePublish(workspace.id);
  };

  const deletePendingCount = deleteCandidate?.pendingChangesCount ?? 0;

  return (
    <>
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger>
          <Button
            color="gray"
            variant="soft"
            size="1"
            data-testid="canvas-workspace-switcher"
          >
            <Flex gap="2" align="center">
              {triggerLabel}
              {triggerBadgeInfo && (
                <WorkspaceStatusBadge workspace={triggerBadgeInfo} />
              )}
              <ChevronDownIcon />
            </Flex>
          </Button>
        </Popover.Trigger>
        <Popover.Content size="1" width="100vw" maxWidth="320px" align="center">
          <TextField.Root
            autoComplete="off"
            placeholder="Search workspaces…"
            aria-label="Search workspaces"
            size="1"
            mb="2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon height="16" width="16" />
            </TextField.Slot>
          </TextField.Root>
          <ScrollArea scrollbars="vertical" className={styles.list}>
            {filteredWorkspaces.length === 0 && (
              <Box p="2">
                <Text size="1" color="gray">
                  No workspaces found
                </Text>
              </Box>
            )}
            {filteredWorkspaces.map((workspace) => (
              <Flex
                key={workspace.id}
                className={styles.row}
                data-testid="canvas-workspace-item"
              >
                <button
                  type="button"
                  className={styles.rowButton}
                  onClick={() => handleSelect(workspace)}
                >
                  <Box className={styles.checkIconContainer}>
                    {workspace.isActive && <CheckIcon aria-label="Active" />}
                  </Box>
                  <Text size="1" className={styles.rowLabel}>
                    {workspace.label}
                  </Text>
                  <WorkspaceStatusBadge workspace={workspace} />
                  {workflowsEnabled && workspace.scheduledPublishAt && (
                    <Text size="1" className={styles.scheduledDate}>
                      {formatScheduledDate(workspace.scheduledPublishAt)}
                    </Text>
                  )}
                </button>
                {((!workspace.isDefault && workspace.access.delete) ||
                  (canChooseWorkflow && workspace.canSetReviewWorkflow) ||
                  (workflowsEnabled &&
                    workspace.scheduledPublishAt &&
                    workspace.access.publish)) && (
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      <IconButton
                        variant="ghost"
                        color="gray"
                        size="1"
                        aria-label={`More options for ${workspace.label}`}
                      >
                        <DotsVerticalIcon />
                      </IconButton>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content>
                      {workflowsEnabled &&
                        workspace.scheduledPublishAt &&
                        workspace.access.publish && (
                          <DropdownMenu.Item
                            onSelect={() => handleCancelSchedule(workspace)}
                          >
                            Cancel scheduled publish
                          </DropdownMenu.Item>
                        )}
                      {canChooseWorkflow && workspace.canSetReviewWorkflow && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            setOpen(false);
                            setCandidateWorkflow(
                              workspace.reviewWorkflow ?? null,
                            );
                            setWorkflowCandidate(workspace);
                          }}
                        >
                          Change review workflow
                        </DropdownMenu.Item>
                      )}
                      {!workspace.isDefault && workspace.access.delete && (
                        <DropdownMenu.Item
                          color="red"
                          onSelect={() => {
                            setOpen(false);
                            setDeleteCandidate(workspace);
                          }}
                        >
                          Delete workspace
                        </DropdownMenu.Item>
                      )}
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                )}
              </Flex>
            ))}
          </ScrollArea>
          {canCreate && (
            <>
              <Separator size="4" my="2" />
              <Button
                variant="ghost"
                size="1"
                data-testid="canvas-workspace-add-button"
                onClick={() => {
                  setOpen(false);
                  setAddDialogOpen(true);
                }}
              >
                <PlusIcon />
                Add workspace
              </Button>
            </>
          )}
        </Popover.Content>
      </Popover.Root>
      <Dialog
        open={addDialogOpen}
        onOpenChange={(dialogOpen) => {
          setAddDialogOpen(dialogOpen);
          if (!dialogOpen) {
            setNewLabel('');
            setCreatedWorkspaceId(null);
            setNewWorkflow(undefined);
          }
        }}
        title="Add workspace"
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Add workspace',
          onConfirm: handleAddWorkspace,
          isConfirmDisabled: !newLabel.trim(),
          isConfirmLoading: isCreating || isActivating || isSettingWorkflow,
        }}
      >
        <Flex direction="column" gap="3">
          <Flex direction="column" gap="2">
            <Text as="label" size="1" htmlFor="canvas-workspace-label">
              Label
            </Text>
            <TextField.Root
              id="canvas-workspace-label"
              data-testid="canvas-workspace-label-input"
              value={newLabel}
              onChange={(event) => {
                setNewLabel(event.target.value);
                setCreatedWorkspaceId(null);
              }}
            />
          </Flex>
          {canChooseWorkflow && (
            <ReviewWorkflowSelect
              id="canvas-workspace-review-workflow"
              workflows={reviewWorkflows?.data ?? []}
              value={selectedNewWorkflow}
              onChange={setNewWorkflow}
            />
          )}
        </Flex>
      </Dialog>
      <Dialog
        open={!!workflowCandidate}
        onOpenChange={(dialogOpen) => {
          if (!dialogOpen) {
            setWorkflowCandidate(null);
          }
        }}
        title={`Review workflow of ${workflowCandidate?.label ?? 'workspace'}`}
        description="Changing the review workflow resets the review state and cancels a scheduled publish."
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Save',
          onConfirm: handleSetReviewWorkflow,
          isConfirmDisabled:
            candidateWorkflow === (workflowCandidate?.reviewWorkflow ?? null),
          isConfirmLoading: isSettingWorkflow,
        }}
      >
        <ReviewWorkflowSelect
          id="canvas-workspace-change-review-workflow"
          workflows={reviewWorkflows?.data ?? []}
          value={candidateWorkflow}
          onChange={setCandidateWorkflow}
        />
      </Dialog>
      <Dialog
        open={!!deleteCandidate}
        onOpenChange={(dialogOpen) => {
          if (!dialogOpen) {
            setDeleteCandidate(null);
          }
        }}
        title={`Delete ${deleteCandidate?.label ?? 'workspace'}`}
        description={`This will discard ${deletePendingCount} pending ${
          deletePendingCount === 1 ? 'change' : 'changes'
        }.`}
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Delete workspace',
          onConfirm: handleDeleteWorkspace,
          isConfirmLoading: isDeleting,
          isDanger: true,
        }}
      />
    </>
  );
};

export default WorkspaceSwitcher;
