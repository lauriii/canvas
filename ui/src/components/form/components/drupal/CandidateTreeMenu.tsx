import { DropdownMenu } from '@radix-ui/themes';

import { buildCandidateTree } from './adapterSource';

import type { CandidateTreeNode, SlotCandidate } from './adapterSource';

// Renders one node of the field-candidate tree: a submenu when it has
// children, a selectable leaf otherwise. A node with both a candidate and
// children exposes the candidate as its own item inside the submenu (the same
// convention the field linker uses for a selectable parent).
// A disabled node can be neither opened nor picked.
const renderNode = (
  node: CandidateTreeNode,
  onSelect: (candidate: SlotCandidate) => void,
  keyPath: string,
  disabled: boolean,
) => {
  const select = () => {
    if (!disabled && node.candidate) {
      onSelect(node.candidate);
    }
  };
  if (node.children && node.children.length > 0) {
    return (
      <DropdownMenu.Sub key={keyPath}>
        <DropdownMenu.SubTrigger disabled={disabled}>
          {node.label}
        </DropdownMenu.SubTrigger>
        <DropdownMenu.SubContent>
          {node.candidate && (
            <DropdownMenu.Item disabled={disabled} onClick={select}>
              {node.label}
            </DropdownMenu.Item>
          )}
          {node.children.map((child, index) =>
            renderNode(child, onSelect, `${keyPath}-${index}`, disabled),
          )}
        </DropdownMenu.SubContent>
      </DropdownMenu.Sub>
    );
  }
  return (
    <DropdownMenu.Item key={keyPath} disabled={disabled} onClick={select}>
      {node.label}
    </DropdownMenu.Item>
  );
};

/**
 * Renders a flat list of shape-matched field candidates as a nested set of
 * Radix Themes DropdownMenu items, splitting each candidate's arrow-path label
 * into submenus so shared prefixes collapse into shared branches instead of
 * repeating the path text.
 *
 * Must be rendered inside a DropdownMenu.Content or DropdownMenu.SubContent.
 * With `disabled`, the items are shown and cannot be picked: the caller says
 * why.
 */
const CandidateTreeMenuItems = ({
  candidates,
  onSelect,
  disabled = false,
}: {
  candidates: SlotCandidate[];
  onSelect: (candidate: SlotCandidate) => void;
  disabled?: boolean;
}) => (
  <>
    {buildCandidateTree(candidates).map((node, index) =>
      renderNode(node, onSelect, `${index}`, disabled),
    )}
  </>
);

export default CandidateTreeMenuItems;
