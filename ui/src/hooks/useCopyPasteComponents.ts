import { useParams } from 'react-router';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import {
  insertNodes,
  selectLayout,
  selectModel,
  unlinkComponentPropSources,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  findNodePathByUuid,
  recurseNodes,
} from '@/features/layout/layoutUtils';
import {
  findNoCodeComponent,
  getPatternsContainingComponent,
} from '@/features/pattern/noCodeComponentId';
import useComponentSelection from '@/hooks/useComponentSelection';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import { useGetPatternsQuery } from '@/services/patterns';
import { waitForComponentUpdates } from '@/services/preview';

import type {
  ComponentNode,
  LayoutModelPiece,
} from '@/features/layout/layoutModelSlice';

interface Clipboard extends LayoutModelPiece {
  // The pattern the copy comes from, if any. Inputs linked to its props only
  // work inside it.
  patternId?: string;
}

interface CopyPasteFunctions {
  copySelectedComponent: (component?: string) => Promise<void>;
  pasteAfterSelectedComponent: (component?: string) => void;
}
function useCopyPasteComponents(): CopyPasteFunctions {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const { componentId: selectedComponent, patternId } = useParams();
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !patternId,
  });
  const layout = useAppSelector(selectLayout);
  const { data: components } = useGetComponentsQuery();
  const { setSelectedComponent } = useComponentSelection();
  const copySelectedComponent = async (component?: string) => {
    const targetComponent = component || selectedComponent;
    if (!targetComponent) {
      return;
    }
    // Copy what the form shows, including a change it has not saved yet.
    await waitForComponentUpdates();
    const state = store.getState();
    const model = selectModel(state);
    const copiedComponent = findComponentByUuid(
      selectLayout(state),
      targetComponent,
    );
    if (!copiedComponent) {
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
        patternId,
      } satisfies Clipboard),
    );
  };

  const pasteAfterSelectedComponent = (component?: string) => {
    const targetComponent = component || selectedComponent;
    if (!targetComponent) {
      return;
    }
    const destinationUUID = targetComponent;
    const serializedCopiedComponent = localStorage.getItem('copiedComponent');
    let componentFromClipboard: Clipboard;

    if (!serializedCopiedComponent) {
      return;
    }
    try {
      componentFromClipboard = JSON.parse(serializedCopiedComponent);
    } catch (err) {
      return;
    }

    const containingPatternId = patternId
      ? findNoCodeComponent(
          componentFromClipboard.layout ?? [],
          getPatternsContainingComponent(patternId, patterns ?? {}),
        )
      : null;
    if (containingPatternId) {
      // Name the pasted component that contains this one, as the server does.
      // @see \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraint::$indirectSelfMessage
      const containingName =
        containingPatternId !== patternId
          ? patterns?.[containingPatternId]?.name
          : undefined;
      // The default toast width fits only short status messages.
      toast.error(
        containingName
          ? `A component cannot contain itself. "${containingName}" contains this component.`
          : 'A component cannot contain itself.',
        { style: { width: 'auto', paddingInline: 'var(--space-3)' } },
      );
      return;
    }

    const to = findNodePathByUuid(layout, destinationUUID);
    if (!to) {
      return;
    }
    to[to.length - 1]++;

    const { layout: copiedLayout, patternId: copiedFrom } =
      componentFromClipboard;
    let copiedModels = componentFromClipboard.model;
    if (copiedFrom !== patternId) {
      copiedModels = unlinkComponentPropSources(
        copiedLayout,
        copiedModels,
        components,
      );
    }

    const assignedUUID = uuidv4();
    dispatch(
      insertNodes({
        to: to,
        layoutModel: { layout: copiedLayout, model: copiedModels },
        useUUID: assignedUUID,
      }),
    );
    setSelectedComponent(assignedUUID);
  };

  return { pasteAfterSelectedComponent, copySelectedComponent };
}

export default useCopyPasteComponents;
