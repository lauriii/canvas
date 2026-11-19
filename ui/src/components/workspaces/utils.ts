import { format } from 'date-fns';

import { getCanvasSettings } from '@/utils/drupal-globals';

// Whether canvas_workflows is installed, which adds review state and
// scheduled publishing to workspaces.
export const isWorkspaceWorkflowsEnabled = (): boolean =>
  getCanvasSettings()?.workflowsExtensionAvailable === true;

// Formats a Unix timestamp (seconds) for scheduled publish labels.
export const formatScheduledDate = (timestamp: number) =>
  format(new Date(timestamp * 1000), 'MMM d, yyyy h:mm a');
