import { Flex, Select, Text } from '@radix-ui/themes';

import type { WorkspaceReviewWorkflow } from '@/types/Workspaces';

// Radix Select items cannot have an empty value, so "no review" needs one.
const NO_REVIEW = '__none__';

interface ReviewWorkflowSelectProps {
  id: string;
  workflows: WorkspaceReviewWorkflow[];
  // The selected workflow ID; null means the workspace needs no review.
  value: string | null;
  onChange: (workflow: string | null) => void;
}

// Chooses the workflow a workspace must be approved in before it can be
// published, or "None" to publish without review.
const ReviewWorkflowSelect = ({
  id,
  workflows,
  value,
  onChange,
}: ReviewWorkflowSelectProps) => (
  <Flex direction="column" gap="2">
    <Text as="label" size="1" htmlFor={id}>
      Review workflow
    </Text>
    <Select.Root
      size="1"
      value={value ?? NO_REVIEW}
      onValueChange={(selected) =>
        onChange(selected === NO_REVIEW ? null : selected)
      }
    >
      <Select.Trigger
        id={id}
        data-testid="canvas-workspace-review-workflow-select"
        // Shown when the stored workflow no longer exists.
        placeholder="Select a workflow"
      />
      <Select.Content>
        <Select.Item value={NO_REVIEW}>None</Select.Item>
        {workflows.map((workflow) => (
          <Select.Item key={workflow.id} value={workflow.id}>
            {workflow.label}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
    <Text size="1" color="gray">
      The workspace must be approved in this workflow before it can be
      published. Select "None" to publish without review.
    </Text>
  </Flex>
);

export default ReviewWorkflowSelect;
