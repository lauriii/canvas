import { ExclamationTriangleIcon } from '@radix-ui/react-icons';
import { Badge, Flex, Tooltip } from '@radix-ui/themes';

import { isWorkspaceWorkflowsEnabled } from '@/components/workspaces/utils';

import type { Workspace } from '@/types/Workspaces';

// The drupalSettings fallback only carries isDefault, so the rest is optional.
export type WorkspaceStatusInfo = Pick<Workspace, 'isDefault'> &
  Partial<
    Pick<
      Workspace,
      | 'statusLabel'
      | 'statusIsApproved'
      | 'statusIsInitial'
      | 'scheduledPublishAt'
      | 'scheduledPublishError'
    >
  >;

interface WorkspaceStatusBadgeProps {
  workspace: WorkspaceStatusInfo;
}

const WorkspaceStatusBadge = ({ workspace }: WorkspaceStatusBadgeProps) => {
  // Review state and schedule exist only with the canvas_workflows module.
  if (!isWorkspaceWorkflowsEnabled()) {
    return null;
  }
  // Color keys off what the state means for publishing, since state IDs are
  // workflow-specific: green approved, amber in progress, gray initial.
  let badge = null;
  if (workspace.scheduledPublishAt) {
    badge = (
      <Badge size="1" variant="solid" color="blue">
        Scheduled
      </Badge>
    );
  } else if (workspace.statusLabel) {
    if (workspace.statusIsApproved) {
      badge = (
        <Badge size="1" variant="solid" color="green">
          {workspace.statusLabel}
        </Badge>
      );
    } else if (!workspace.statusIsInitial) {
      badge = (
        <Badge size="1" variant="solid" color="amber">
          {workspace.statusLabel}
        </Badge>
      );
    } else if (!workspace.isDefault) {
      badge = (
        <Badge size="1" variant="solid" color="gray">
          {workspace.statusLabel}
        </Badge>
      );
    }
  }

  const errorIcon = workspace.scheduledPublishError ? (
    <Tooltip content={workspace.scheduledPublishError}>
      <ExclamationTriangleIcon
        color="var(--red-9)"
        data-testid="canvas-workspace-schedule-error"
      />
    </Tooltip>
  ) : null;

  if (!badge && !errorIcon) {
    return null;
  }

  return (
    <Flex align="center" gap="1" data-testid="canvas-workspace-status-badge">
      {badge}
      {errorIcon}
    </Flex>
  );
};

export default WorkspaceStatusBadge;
