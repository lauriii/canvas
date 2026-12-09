import { useContext, useState } from 'react';
import clsx from 'clsx';
import { useParams } from 'react-router';
import { useDraggable } from '@dnd-kit/core';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Theme } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ComponentPreview from '@/components/ComponentPreview';
import HeadlessComponentPreview from '@/components/HeadlessComponentPreview';
import CodeComponentItem from '@/components/list/CodeComponentItem';
import ComponentItem from '@/components/list/ComponentItem';
import {
  EditModeVisibilityMenuItem,
  ItemInEditModeStatus,
} from '@/components/list/EditModeVisibility';
import PatternItem from '@/components/list/PatternItem';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import UnifiedMenu from '@/components/UnifiedMenu';
import {
  findExposedSlotEntry,
  isInheritedSlotRegion,
} from '@/features/layout/exposedSlots';
import {
  _addNewComponentToLayout,
  addNewPatternToLayout,
  selectExposedSlots,
  selectLayout,
  selectSlotDefaults,
  selectSlotOverrides,
} from '@/features/layout/layoutModelSlice';
import { findNodePathByUuid } from '@/features/layout/layoutUtils';
import { selectActivePanel } from '@/features/ui/primaryPanelSlice';
import { selectSelection } from '@/features/ui/uiSlice';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import useComponentSelection from '@/hooks/useComponentSelection';
import { PreviewAsEditorScope } from '@/hooks/usePreviewAsEditor';

import type React from 'react';
import type { ItemInEditMode } from '@/features/build/editModeKit';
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
  // Edit's Library ("Add"): the row menu only inserts, plus one "Change for
  // all pages" link for users who may change the item.
  insertOnly?: boolean;
  // Where the Edit-mode kit is chosen (Build's Library, and Edit's for users
  // who choose it there): whether Edit offers the item, which the row shows
  // and its menu changes.
  // @see choosesEditModeKitInEdit()
  inEditMode?: ItemInEditMode;
}> = (props) => {
  const { item, type, insertOnly = false, inEditMode } = props;
  const itemId = 'id' in item ? item.id : item.machineName;
  const dispatch = useAppDispatch();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const layout = useAppSelector(selectLayout);
  const [previewingComponent, setPreviewingComponent] = useState<
    CanvasComponent | Pattern
  >();
  const { componentId: selectedComponent } = useParams();
  const { setSelectedComponent } = useComponentSelection();
  const activePanel = useAppSelector(selectActivePanel);
  const selection = useAppSelector(selectSelection);
  const exposedSlots = useAppSelector(selectExposedSlots);
  const slotOverrides = useAppSelector(selectSlotOverrides);
  const slotDefaults = useAppSelector(selectSlotDefaults);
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

  // Build's "See as editors" only shows what editors get: there is no layout
  // to add to, so rows can't be dragged and have no menu.
  // @see PreviewAsEditorScope
  const isPreviewOnly = useContext(PreviewAsEditorScope);

  // Disable drag for broken components
  const isDraggable = () =>
    !isPreviewOnly && ('broken' in item ? !item.broken : true);

  // Resolves where Insert places the item: relative to the current selection,
  // or into the content region. Returns `inherited` when the target is an
  // inherited exposed slot, which rejects content changes until overridden,
  // and null when there is no target.
  const resolveInsertPath = (): number[] | 'inherited' | null => {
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
        return 'inherited';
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
    // editable (non-inherited) slot region instead. Elsewhere this is the
    // content region at index 0.
    const regionIndex = layout.findIndex(
      (region) =>
        !isInheritedSlotRegion(
          region.id,
          exposedSlots,
          slotOverrides,
          slotDefaults,
        ),
    );
    if (regionIndex !== -1) {
      return [regionIndex, 0];
    }
    return layout.length ? 'inherited' : null;
  };

  const handleInsertClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const path = resolveInsertPath();
    if (Array.isArray(path)) {
      const newPath = [...path];
      newPath[newPath.length - 1] += 1;

      if (type === 'component' || type === 'dynamicComponent') {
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
    // While the layout (re)loads the model has no regions to insert into, and
    // an inherited slot rejects content until overridden. A click then would
    // be silently dropped, so disable Insert and, for an inherited slot, say
    // why.
    const target = layout.length === 0 ? null : resolveInsertPath();
    return (
      <UnifiedMenu.Item
        onClick={handleInsertClick}
        disabled={!Array.isArray(target)}
      >
        {target === 'inherited' ? 'Insert (override the slot first)' : 'Insert'}
      </UnifiedMenu.Item>
    );
  };

  // Build's Library chooses what Edit's Library offers: the Edit-mode kit.
  // Users who can't reach Build choose it in Edit's. Code panel rows are code
  // components, whose Library item is chosen in the Library.
  const editModeMenuItem =
    inEditMode && type !== 'code' && 'id' in item ? (
      <EditModeVisibilityMenuItem
        kind={type === 'pattern' ? 'pattern' : 'component'}
        id={item.id}
        inEditMode={inEditMode}
      />
    ) : null;
  const trailingContent =
    inEditMode && type !== 'code' ? (
      <ItemInEditModeStatus inEditMode={inEditMode} />
    ) : undefined;

  const menuTitleItems = () => (
    <>
      <UnifiedMenu.Label>{item.name}</UnifiedMenu.Label>
      <UnifiedMenu.Separator />
    </>
  );

  const renderItem = () => {
    if (isPreviewOnly) {
      return (
        <SidebarNode
          title={item.name}
          variant={
            type === 'pattern'
              ? 'pattern'
              : type === 'dynamicComponent' ||
                  (item as CanvasComponent).source === 'Blocks'
                ? 'dynamicComponent'
                : 'component'
          }
          broken={'broken' in item && item.broken}
          trailingContent={trailingContent}
        />
      );
    }
    if (type === 'pattern') {
      return (
        <PatternItem
          pattern={item as Pattern}
          onMenuOpenChange={setIsMenuOpen}
          disabled={isDragging}
          insertMenuItem={insertMenuItem()}
          menuTitleItems={menuTitleItems()}
          insertOnly={insertOnly}
          editModeMenuItem={editModeMenuItem}
          trailingContent={trailingContent}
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
          insertOnly={insertOnly}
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
          insertOnly={insertOnly}
          editModeMenuItem={editModeMenuItem}
          trailingContent={trailingContent}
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
          editModeMenuItem={editModeMenuItem}
          trailingContent={trailingContent}
        />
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
