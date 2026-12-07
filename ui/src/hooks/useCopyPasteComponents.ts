import { useParams } from 'react-router';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  insertNodes,
  selectLayout,
  selectModel,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  findNodePathByUuid,
  findUnavailableComponentType,
  recurseNodes,
} from '@/features/layout/layoutUtils';
import useComponentSelection from '@/hooks/useComponentSelection';
import { useGetComponentsQuery } from '@/services/componentAndLayout';

import type {
  ComponentNode,
  LayoutModelPiece,
} from '@/features/layout/layoutModelSlice';
import type { ComponentsList } from '@/types/Component';

// Tells that a tree cannot be added, because it contains a component that is
// disabled, or unknown, for example when copied on another site or page.
const toastUnavailableComponent = (
  type: string,
  components: ComponentsList | undefined,
) => {
  const name = components?.[type.split('@')[0]]?.name ?? 'this component';
  toast.error(`You can't add ${name}.`);
};

interface CopyPasteFunctions {
  copySelectedComponent: (component?: string) => void;
  pasteAfterSelectedComponent: (component?: string) => void;
}
function useCopyPasteComponents(): CopyPasteFunctions {
  const dispatch = useAppDispatch();
  const { componentId: selectedComponent } = useParams();
  const model = useAppSelector(selectModel);
  const layout = useAppSelector(selectLayout);
  const { setSelectedComponent } = useComponentSelection();
  const { data: components } = useGetComponentsQuery();
  const copySelectedComponent = (component?: string) => {
    const targetComponent = component || selectedComponent;
    if (!targetComponent) {
      return;
    }
    const copiedComponent = findComponentByUuid(layout, targetComponent);
    if (!copiedComponent) {
      return;
    }
    // Copying only serves to add a copy, which is refused for disabled
    // components.
    const unavailableType = findUnavailableComponentType(
      [copiedComponent],
      components,
    );
    if (unavailableType) {
      toastUnavailableComponent(unavailableType, components);
      return;
    }
    // Recursively get ALL the model data for not just the selected component but also all of its children.
    const copiedModels = { [targetComponent]: model[targetComponent] };
    recurseNodes(copiedComponent, (node: ComponentNode) => {
      copiedModels[node.uuid] = model[node.uuid];
    });

    localStorage.setItem(
      'copiedComponent',
      JSON.stringify({
        model: copiedModels,
        layout: [copiedComponent],
      } as LayoutModelPiece),
    );
  };

  const pasteAfterSelectedComponent = (component?: string) => {
    const targetComponent = component || selectedComponent;
    if (!targetComponent) {
      return;
    }
    const destinationUUID = targetComponent;
    const serializedCopiedComponent = localStorage.getItem('copiedComponent');
    let componentFromClipboard;

    if (!serializedCopiedComponent) {
      return;
    }
    try {
      componentFromClipboard = JSON.parse(serializedCopiedComponent);
    } catch (err) {
      return;
    }
    // The clipboard may come from another page, or be older than a change to
    // the components, so check every component in it.
    const unavailableType = findUnavailableComponentType(
      Array.isArray(componentFromClipboard?.layout)
        ? componentFromClipboard.layout
        : [],
      components,
    );
    if (unavailableType) {
      toastUnavailableComponent(unavailableType, components);
      return;
    }

    const to = findNodePathByUuid(layout, destinationUUID);
    if (!to) {
      return;
    }
    to[to.length - 1]++;

    const assignedUUID = uuidv4();
    dispatch(
      insertNodes({
        to: to,
        layoutModel: componentFromClipboard,
        useUUID: assignedUUID,
      }),
    );
    setSelectedComponent(assignedUUID);
  };

  return { pasteAfterSelectedComponent, copySelectedComponent };
}

export default useCopyPasteComponents;
