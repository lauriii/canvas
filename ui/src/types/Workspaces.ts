// The ID of Main, the workspace Canvas stages into when no named workspace is
// active. Mirrors \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace::ID.
export const MAIN_WORKSPACE_ID = 'canvas_default';

// Review workflow state ID; open-ended since sites define their own workflows.
export type WorkspaceStatus = string;

// Review workflow transition ID.
export type WorkspaceStatusTransition = string;

export interface WorkspaceTransition {
  id: WorkspaceStatusTransition;
  label: string;
}

export interface WorkspaceReviewWorkflow {
  id: string;
  label: string;
}

export interface WorkspaceAccess {
  delete: boolean;
  publish: boolean;
}

export interface Workspace {
  id: string;
  label: string;
  isDefault: boolean;
  isActive: boolean;
  pendingChangesCount: number;
  access: WorkspaceAccess;
  // Present only with the canvas_workflows module.
  // @see isWorkspaceWorkflowsEnabled()
  // Null when the workspace has no review workflow.
  status?: WorkspaceStatus | null;
  statusLabel?: string | null;
  statusIsApproved?: boolean;
  statusIsInitial?: boolean;
  // True when the workspace has a review workflow.
  requireReview?: boolean;
  // The workflow the workspace must be approved in; null means no review.
  reviewWorkflow?: string | null;
  canSetReviewWorkflow?: boolean;
  availableTransitions?: WorkspaceTransition[];
  scheduledPublishAt?: number | null;
  scheduledPublishError?: string | null;
}

export interface ActiveWorkspaceSetting {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface LockedInWorkspaceSetting {
  id: string;
  label: string;
  canSwitch: boolean;
  // Null when the time of the pending work is unknown.
  updated?: number | null;
  owner?: {
    name: string;
    avatar: string | null;
  } | null;
}

// Shape of `drupalSettings.canvas.workspaces`.
export interface WorkspacesSettings {
  activeWorkspace: ActiveWorkspaceSetting | null;
  // The workspace the server stages this session's writes into: the active
  // one, or Main. Stays accurate for the tab because switching reloads it.
  stagingWorkspaceId: string;
}
