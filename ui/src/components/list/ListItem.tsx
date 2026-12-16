import { useState } from 'react';
import clsx from 'clsx';
import { useParams } from 'react-router';
import { useDraggable } from '@dnd-kit/core';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Theme } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import ComponentPreview from '@/components/ComponentPreview';
import HeadlessComponentPreview from '@/components/HeadlessComponentPreview';
import CodeComponentItem from '@/components/list/CodeComponentItem';
import ComponentItem from '@/components/list/ComponentItem';
import PatternItem from '@/components/list/PatternItem';
import UnifiedMenu from '@/components/UnifiedMenu';
import {
  findExposedSlotEntry,
  isInheritedSlotRegion,
} from '@/features/layout/exposedSlots';
import {
  _addNewComponentToLayout,
  addLinkedPatternToLayout,
  addNewPatternToLayout,
  hasLinkedPattern,
  selectExposedSlots,
  selectLayout,
  selectPathStructure,
  selectPatternLinkCapability,
  selectRegionStructure,
  selectSlotDefaults,
  selectSlotOverrides,
} from '@/features/layout/layoutModelSlice';
import {
  componentSubtreeMatchesType,
  findNodePathByUuid,
} from '@/features/layout/layoutUtils';
import { selectActivePanel } from '@/features/ui/primaryPanelSlice';
import { selectSelection } from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useComponentSelection from '@/hooks/useComponentSelection';

import type React from 'react';
import type { LayoutItemType } from '@/features/ui/primaryPanelSlice';
import type { CodeComponentSerialized } from '@/types/CodeComponent';
import type { CanvasComponent, JSComponent } from '@/types/Component';
import type { Pattern } from '@/types/Pattern';

import styles from '@/components/list/List.module.css';

export type LibraryItem = CanvasComponent | Pattern | CodeComponentSerialized;

// Does this item support preview thumbnail rendering? (requires default_markup)
function supportsPreview(item: LibraryItem): item is CanvasComponent | Pattern {
  return 'default_markup' in item && !!item.default_markup;
}

// Patterns preview through the headless frontend's preview document.
function isPattern(item: LibraryItem): item is Pattern {
  return 'layoutModel' in item;
}

function supportsHeadlessPreview(item: LibraryItem): item is JSComponent {
  return (
    'source' in item &&
    item.source === 'Code component' &&
    'type' in item &&
    item.type === 'external'
  );
}

// Checks the source to see if this component is a JS (code) component.
function isJSComponent(item: LibraryItem): item is JSComponent {
  return 'source' in item && (item as JSComponent).source === 'Code component';
}

const ListItem: React.FC<{
  item: LibraryItem;
  type:
    | LayoutItemType.COMPONENT
    | LayoutItemType.PATTERN
    | LayoutItemType.DYNAMIC
    | LayoutItemType.CODE;
}> = (props) => {
  const { item, type } = props;
  const itemId = 'id' in item ? item.id : item.machineName;
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const layout = useAppSelector(selectLayout);
  const [previewingComponent, setPreviewingComponent] = useState<
    CanvasComponent | Pattern
  >();
  // `patternId` is set in the pattern editor only.
  const { componentId: selectedComponent, patternId: editedPatternId } =
    useParams();
  const { setSelectedComponent } = useComponentSelection();
  const activePanel = useAppSelector(selectActivePanel);
  const selection = useAppSelector(selectSelection);
  const exposedSlots = useAppSelector(selectExposedSlots);
  const slotOverrides = useAppSelector(selectSlotOverrides);
  const slotDefaults = useAppSelector(selectSlotDefaults);
  const canLink = useAppSelector(selectPatternLinkCapability);
  const headlessSettings = useCanvasHeadlessSettings();
  const canPreview =
    supportsPreview(item) ||
    (headlessSettings !== undefined &&
      (supportsHeadlessPreview(item) || isPattern(item)));

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: itemId,
    data: {
      origin: activePanel,
      type,
      item: item,
      name: item.name,
    },
  });

  // Why the server would refuse a copy of this pattern, if it would. A copy
  // keeps the linked patterns inside the pattern, which translatable content
  // may not hold, and a pattern may not link to itself, even through a copy.
  const patternTree = type === 'pattern' ? (item as Pattern).layoutModel : null;
  const linksToEditedPattern =
    !!editedPatternId &&
    !!patternTree?.layout.some((component) =>
      componentSubtreeMatchesType(
        component,
        (componentType) =>
          componentType.split('@')[0] === `pattern.${editedPatternId}`,
      ),
    );
  const copyRefusal =
    patternTree && !canLink && hasLinkedPattern(patternTree)
      ? 'contains linked patterns'
      : linksToEditedPattern
        ? 'links to this pattern'
        : null;

  // Disable drag for broken components, and for patterns whose copy the
  // server would refuse.
  const isDraggable = () =>
    ('broken' in item ? !item.broken : true) && !copyRefusal;

  // Whether the server allows changing a region's structure. It locks an
  // exposed slot whose layout all translations share, in a non-default
  // translation, whether the slot is inherited or overridden.
  const isStructureAllowed = (regionId: string) =>
    selectRegionStructure(store.getState(), regionId);

  // Resolves where Insert places the item: relative to the current selection,
  // or into the content region. Returns `inherited` when the target is an
  // inherited exposed slot, which rejects content changes until overridden,
  // `locked` when the server locks the structure of the target's region (an
  // inherited slot can then not be overridden either), and null when there is
  // no target.
  const resolveTargetPath = (): number[] | 'inherited' | 'locked' | null => {
    if (selectedComponent) {
      return findNodePathByUuid(layout, selectedComponent);
    }
    if (selection.items.length === 1) {
      // A non-routed selection: a slot's `${hostUuid}/${slotName}` (template
      // editor slot node, or a per-content exposed slot).
      const selectedId = selection.items[0];
      const [hostUuid, slotName] = selectedId.split('/');
      const exposedEntry = slotName
        ? findExposedSlotEntry(exposedSlots, hostUuid, slotName)
        : null;
      if (
        exposedEntry &&
        isInheritedSlotRegion(
          exposedEntry.fieldName,
          exposedSlots,
          slotOverrides,
          slotDefaults,
        )
      ) {
        return isStructureAllowed(exposedEntry.fieldName)
          ? 'inherited'
          : 'locked';
      }
      const nodePath = findNodePathByUuid(layout, selectedId);
      if (nodePath) {
        // A slot node: insert into it (the +1 below lands on index 0).
        return slotName ? [...nodePath, -1] : nodePath;
      }
      if (exposedEntry) {
        // Per-content: the exposed slot presents as a top-level region keyed
        // by its field name.
        const regionIndex = layout.findIndex(
          (region) => region.id === exposedEntry.fieldName,
        );
        return regionIndex === -1 ? null : [regionIndex, -1];
      }
      return null;
    }
    // Per-content layouts have no single content region: target the first
    // editable (non-inherited) slot region instead, preferring one whose
    // structure is not locked. Elsewhere this is the content region at index 0.
    const isEditable = (regionId: string) =>
      !isInheritedSlotRegion(
        regionId,
        exposedSlots,
        slotOverrides,
        slotDefaults,
      );
    const unlockedIndex = layout.findIndex(
      (region) => isEditable(region.id) && isStructureAllowed(region.id),
    );
    const regionIndex =
      unlockedIndex !== -1
        ? unlockedIndex
        : layout.findIndex((region) => isEditable(region.id));
    if (regionIndex !== -1) {
      return [regionIndex, 0];
    }
    // Every region is inherited: overriding one is the way in, unless the
    // server locks them all.
    if (!layout.length) {
      return null;
    }
    return layout.some((region) => isStructureAllowed(region.id))
      ? 'inherited'
      : 'locked';
  };

  // As resolveTargetPath(), but also returns `locked` when the server locks the
  // structure of the region a path points into.
  const resolveInsertPath = (): number[] | 'inherited' | 'locked' | null => {
    const target = resolveTargetPath();
    return Array.isArray(target) &&
      !selectPathStructure(store.getState(), target)
      ? 'locked'
      : target;
  };

  // `linked` inserts a pattern by reference instead of copying its tree.
  const handleInsertClick = (
    e: React.MouseEvent<HTMLDivElement>,
    linked = false,
  ) => {
    e.stopPropagation();
    const path = resolveInsertPath();
    if (Array.isArray(path)) {
      const newPath = [...path];
      newPath[newPath.length - 1] += 1;

      if (type === 'pattern' && linked) {
        dispatch(
          addLinkedPatternToLayout(
            { to: newPath, patternId: (item as Pattern).id },
            setSelectedComponent,
          ),
        );
      } else if (type === 'component' || type === 'dynamicComponent') {
        dispatch(
          _addNewComponentToLayout(
            {
              to: newPath,
              component: item as CanvasComponent,
            },
            setSelectedComponent,
          ),
        );
      } else if (type === 'pattern') {
        dispatch(
          addNewPatternToLayout(
            {
              to: newPath,
              layoutModel: (item as Pattern).layoutModel,
            },
            setSelectedComponent,
          ),
        );
      }
    }
  };

  const handleMouseEnter = (maybePreviewItem: LibraryItem) => {
    if (
      !isMenuOpen &&
      (supportsPreview(maybePreviewItem) ||
        (headlessSettings !== undefined &&
          (supportsHeadlessPreview(maybePreviewItem) ||
            isPattern(maybePreviewItem))))
    ) {
      setPreviewingComponent(maybePreviewItem);
    }
  };

  const insertMenuItem = () => {
    // While the layout (re)loads the model has no regions to insert into, an
    // inherited slot rejects content until overridden, and a region whose
    // structure is locked rejects it always. A click then would be silently
    // dropped or refused, so disable Insert and, for a slot, say why.
    const target = layout.length === 0 ? null : resolveInsertPath();
    return (
      <UnifiedMenu.Item
        onClick={handleInsertClick}
        disabled={!!copyRefusal || !Array.isArray(target)}
      >
        {copyRefusal
          ? `Insert (${copyRefusal})`
          : target === 'inherited'
            ? 'Insert (override the slot first)'
            : target === 'locked'
              ? 'Insert (the layout is shared by all languages)'
              : 'Insert'}
      </UnifiedMenu.Item>
    );
  };

  // A pattern can also be inserted linked: it then renders the pattern's
  // current tree. The server refuses linked patterns in translatable content,
  // and a pattern that links to itself, so say why when it does. Deeper
  // cycles are left to the server.
  const insertLinkedMenuItem = () => {
    const target = layout.length === 0 ? null : resolveInsertPath();
    const isEditedPattern = !!editedPatternId && editedPatternId === itemId;
    return (
      <UnifiedMenu.Item
        onClick={(e) => handleInsertClick(e, true)}
        disabled={
          !canLink ||
          isEditedPattern ||
          linksToEditedPattern ||
          !Array.isArray(target)
        }
      >
        {!canLink
          ? 'Insert linked (not in translatable content)'
          : isEditedPattern
            ? 'Insert linked (this pattern)'
            : linksToEditedPattern
              ? 'Insert linked (links to this pattern)'
              : target === 'inherited'
                ? 'Insert linked (override the slot first)'
                : target === 'locked'
                  ? 'Insert linked (the layout is shared by all languages)'
                  : 'Insert linked'}
      </UnifiedMenu.Item>
    );
  };

  const menuTitleItems = () => (
    <>
      <UnifiedMenu.Label>{item.name}</UnifiedMenu.Label>
      <UnifiedMenu.Separator />
    </>
  );

  const renderItem = () => {
    if (type === 'pattern') {
      return (
        <PatternItem
          pattern={item as Pattern}
          onMenuOpenChange={setIsMenuOpen}
          disabled={isDragging}
          insertMenuItem={insertMenuItem()}
          insertLinkedMenuItem={insertLinkedMenuItem()}
          menuTitleItems={menuTitleItems()}
        />
      );
    }

    // Code (exposed or not) being rendered in the code tab.
    if (type === 'code') {
      return (
        <CodeComponentItem
          component={item as CodeComponentSerialized}
          exposed={(item as CodeComponentSerialized).status}
          onMenuOpenChange={setIsMenuOpen}
          disabled={isDragging}
          insertMenuItem={insertMenuItem()}
          menuTitleItems={menuTitleItems()}
        />
      );
    }

    // Exposed JS component being rendered in the Library tab.
    if (type === 'component' && isJSComponent(item)) {
      return (
        <CodeComponentItem
          component={item as JSComponent}
          exposed={true}
          onMenuOpenChange={setIsMenuOpen}
          disabled={isDragging}
          insertMenuItem={insertMenuItem()}
          menuTitleItems={menuTitleItems()}
        />
      );
    }

    // Generic component item
    if (type === 'component' || type === 'dynamicComponent') {
      return (
        <ComponentItem
          component={item as CanvasComponent}
          onMenuOpenChange={setIsMenuOpen}
          disabled={isDragging}
          insertMenuItem={insertMenuItem()}
          menuTitleItems={menuTitleItems()}
        ></ComponentItem>
      );
    }
    return null;
  };

  let wrapperProps: React.HTMLAttributes<HTMLDivElement> &
    React.RefAttributes<HTMLDivElement> & {
      'data-canvas-component-id': string;
      'data-canvas-name': string;
      'data-canvas-type':
        | LayoutItemType.PATTERN
        | LayoutItemType.COMPONENT
        | LayoutItemType.DYNAMIC
        | LayoutItemType.CODE;
    } = {
    role: 'listitem',
    'data-canvas-component-id': itemId,
    'data-canvas-name': item.name,
    'data-canvas-type': type,
    className: clsx(styles.listItem),
  };

  wrapperProps = {
    ...wrapperProps,
    onMouseEnter: () => handleMouseEnter(item),
  };
  if (isDraggable()) {
    wrapperProps = {
      ...attributes,
      ...wrapperProps,
      ...listeners,
      ref: setNodeRef,
    };
  }

  return (
    <div key={itemId} {...wrapperProps}>
      <Tooltip.Provider>
        <Tooltip.Root delayDuration={0}>
          <Tooltip.Trigger asChild={true} style={{ width: '100%' }}>
            <div>{renderItem()}</div>
          </Tooltip.Trigger>
          {canPreview && (
            <Tooltip.Portal>
              <Tooltip.Content
                side="right"
                sideOffset={24}
                align="start"
                className={styles.componentPreviewTooltipContent}
                onClick={(e) => e.stopPropagation()}
                style={{ pointerEvents: 'none' }}
                aria-label={`${item.name} preview thumbnail`}
              >
                <Theme>
                  {previewingComponent &&
                    !isMenuOpen &&
                    (headlessSettings &&
                    supportsHeadlessPreview(previewingComponent) ? (
                      <HeadlessComponentPreview
                        component={previewingComponent}
                        settings={headlessSettings}
                      />
                    ) : headlessSettings && isPattern(previewingComponent) ? (
                      <HeadlessComponentPreview
                        component={previewingComponent}
                        settings={headlessSettings}
                        previewType="pattern"
                      />
                    ) : supportsPreview(previewingComponent) ? (
                      <ComponentPreview
                        componentListItem={previewingComponent}
                      />
                    ) : null)}
                </Theme>
              </Tooltip.Content>
            </Tooltip.Portal>
          )}
        </Tooltip.Root>
      </Tooltip.Provider>
    </div>
  );
};

export default ListItem;
