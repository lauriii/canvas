// The ID of Main, the workspace Canvas stages into when no named workspace is
// active. Mirrors \Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace::ID.
export const MAIN_WORKSPACE_ID = 'canvas_default';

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
