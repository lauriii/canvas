import { useCallback, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  BoxModelIcon,
  CheckCircledIcon,
  CircleBackslashIcon,
  CopyIcon,
  IdCardIcon,
  InfoCircledIcon,
  LayoutIcon,
  Pencil1Icon,
  PlusIcon,
  StarIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import { Badge, Button, Flex, Switch, Text, Tooltip } from '@radix-ui/themes';

import BuildItemPage, {
  ChangesFact,
  Fact,
  HeaderBadge,
  ItemCard,
  ItemCardEmpty,
  ItemRow,
  ItemRows,
} from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  FilterToggle,
  RowName,
  StatusCell,
  useBuildListParams,
  useLeaveDeletedItem,
  usePendingChanges,
} from '@/features/build/BuildSectionPage';
import { omitActions } from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import {
  getContentTemplateItemPath,
  useContentTemplateRows,
} from '@/features/build/sections/contentTemplates';
import {
  ItemCrumb,
  usePageTemplateItems,
} from '@/features/build/shell/BuildItemCrumbs';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { count } from '@/features/build/usage';
import usePageTemplateActions, {
  SET_ANOTHER_DEFAULT_FIRST,
} from '@/hooks/usePageTemplateActions';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import { useGetComponentsQuery } from '@/services/componentAndLayout';
import {
  isMarkerComponentType,
  PAGE_CONTENT_MARKER_ID,
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { hasPermission } from '@/utils/permissions';

import type { Params } from 'react-router';
import type { BuildItemAction } from '@/features/build/itemActions';
import type { ContentTemplateRow } from '@/features/build/sections/contentTemplates';
import type { PendingChange } from '@/services/pendingChangesApi';
import type { ComponentsList } from '@/types/Component';
import type {
  PageVariant,
  PageVariantComponentTreeItemResponse,
} from '@/types/PageVariant';

import styles from '../BuildSection.module.css';

/**
 * Build's Page templates section: the list, the item page, the breadcrumb's
 * item switcher, and the actions their "⋯" menus share.
 *
 * A page template is the header, footer and sidebars around a page. Pages
 * either choose one or get the site default, and so do full content
 * templates. Which pages choose one is not known here, so "Used by" counts
 * the content templates only, and says which pages get it.
 *
 * @see build-workspace spec section 3, "Page templates"
 */

export const PAGE_TEMPLATES_PATH = `${BUILD_PATH}/page-templates`;

// Why the default can be neither disabled nor deleted.
const IS_DEFAULT = `This is the default. ${SET_ANOTHER_DEFAULT_FIRST}`;

/**
 * Returns a page template's item page.
 */
export const getPageTemplateItemPath = (id: string) =>
  `${PAGE_TEMPLATES_PATH}/${id}`;

/**
 * Returns the item page of the page template an editor route edits, or null.
 *
 * The page template editor shares its route with Edit's page editor
 * (/editor/:entityType/:entityId): other entity types have no item page.
 */
export const getPageTemplateOverviewPath = ({
  entityType,
  entityId,
}: Params) =>
  entityType === PAGE_VARIANT_ENTITY_TYPE && entityId
    ? getPageTemplateItemPath(entityId)
    : null;

/**
 * Returns a page template's editor.
 */
export const getPageTemplateEditorPath = (id: string) =>
  `/editor/${PAGE_VARIANT_ENTITY_TYPE}/${id}`;

export interface PageTemplateRow {
  id: string;
  name: string;
  variant: PageVariant;
  isDefault: boolean;
  // The enabled full content templates it wraps: those that chose it, and,
  // for the default, those that chose none.
  contentTemplates: ContentTemplateRow[];
  change: PendingChange | null;
}

/**
 * Returns the page templates as Build lists them, the default first, with
 * their actions and the dialogs those need.
 */
const usePageTemplateRows = (
  options: Parameters<typeof usePageTemplateActions>[0] = {},
) => {
  const actions = usePageTemplateActions(options);
  const { variants, variantsError, defaultId } = actions;
  const { rows: templates } = useContentTemplateRows({
    skip: !hasPermission('contentTemplates'),
  });
  const { refetch } = useGetPageVariantsQuery();
  const changes = usePendingChanges(PAGE_VARIANT_ENTITY_TYPE);
  const rows = useMemo(
    () =>
      Object.values(variants ?? {})
        .map((variant): PageTemplateRow => {
          const isDefault = variant.id === defaultId;
          return {
            id: variant.id,
            name: variant.label || variant.id,
            variant,
            isDefault,
            contentTemplates: templates.filter(
              ({ template }) =>
                template.status &&
                template.viewMode === 'full' &&
                (template.pageVariant
                  ? template.pageVariant === variant.id
                  : isDefault),
            ),
            change: changes[variant.id] ?? null,
          };
        })
        .sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            a.name.localeCompare(b.name),
        ),
    [variants, defaultId, templates, changes],
  );
  return {
    rows,
    isLoading: !variants && !variantsError,
    isError: !!variantsError,
    refetch,
    actions,
  };
};

/**
 * Says what a page template is used by, e.g. "All other pages · 2 content
 * templates".
 */
const describeUsedBy = (row: PageTemplateRow): string =>
  [
    row.isDefault ? 'All other pages' : 'Pages that choose it',
    row.contentTemplates.length
      ? count(
          row.contentTemplates.length,
          'content template',
          'content templates',
        )
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * Returns a function that lists a page template's actions: Overview · Edit
 * layout, then Rename… · Duplicate · Set as default · Enable or Disable,
 * then Delete….
 *
 * The row's "⋯", the item page's "⋯" and the editor's breadcrumb "⋯" offer
 * them, without the place the user is in. The default can be neither
 * disabled nor deleted, and needs no "Set as default". Only an enabled page
 * template can become the default.
 */
const usePageTemplateRowActions = (
  actions: ReturnType<typeof usePageTemplateActions>,
) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return useCallback(
    (
      row: PageTemplateRow,
      { overview = true, edit = true } = {},
    ): BuildItemAction[] => {
      const { variant } = row;
      const isDefaultReason = row.isDefault ? IS_DEFAULT : undefined;
      return [
        ...(overview
          ? [
              {
                id: 'overview',
                label: 'Overview',
                icon: <InfoCircledIcon />,
                group: 'go' as const,
                onSelect: () =>
                  navigate(withFrom(getPageTemplateItemPath(row.id), from)),
              },
            ]
          : []),
        ...(edit
          ? [
              {
                id: 'edit',
                label: 'Edit layout',
                icon: <Pencil1Icon />,
                group: 'go' as const,
                onSelect: () =>
                  navigate(withFrom(getPageTemplateEditorPath(row.id), from)),
              },
            ]
          : []),
        {
          // Its name and description, in a dialog: the card icon, as
          // Rename's text cursor is for a name alone.
          id: 'rename',
          label: 'Edit details…',
          icon: <IdCardIcon />,
          group: 'manage',
          onSelect: () => actions.openRename(variant),
        },
        {
          id: 'duplicate',
          label: 'Duplicate',
          icon: <CopyIcon />,
          group: 'manage',
          onSelect: () => void actions.duplicate(variant, row.name),
        },
        ...(row.isDefault
          ? []
          : [
              {
                id: 'default',
                label: 'Set as default',
                icon: <StarIcon />,
                group: 'manage' as const,
                disabled: !variant.status,
                reason: variant.status ? undefined : 'Enable it first.',
                onSelect: () => void actions.setDefault(variant),
              },
            ]),
        // The default is always enabled: it can't be disabled.
        ...(row.isDefault
          ? []
          : [
              variant.status
                ? {
                    id: 'status',
                    label: 'Disable',
                    icon: <CircleBackslashIcon />,
                    group: 'manage' as const,
                    onSelect: () => void actions.setEnabled(variant, false),
                  }
                : {
                    id: 'status',
                    label: 'Enable',
                    icon: <CheckCircledIcon />,
                    group: 'manage' as const,
                    onSelect: () => void actions.setEnabled(variant, true),
                  },
            ]),
        {
          id: 'delete',
          label: 'Delete…',
          icon: <TrashIcon />,
          group: 'danger',
          disabled: row.isDefault,
          reason: isDefaultReason,
          onSelect: () => actions.confirmDelete(variant),
        },
      ];
    },
    [actions, navigate, from],
  );
};

const getRowId = (row: PageTemplateRow) => row.id;
const getRowLabel = (row: PageTemplateRow) => row.name;
const getItemPath = (row: PageTemplateRow) => getPageTemplateItemPath(row.id);
const getEditorPath = (row: PageTemplateRow) =>
  getPageTemplateEditorPath(row.id);

/**
 * Returns a function that opens a new page template in its editor.
 */
const useOpenCreated = () => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return useCallback(
    (variant: PageVariant) =>
      navigate(withFrom(getPageTemplateEditorPath(variant.id), from)),
    [navigate, from],
  );
};

/**
 * Returns a function that opens a page template's item page, keeping the
 * page Build was entered from: the Open of the toast after Duplicate.
 */
const useOpenItemPage = () => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  return useCallback(
    (variant: PageVariant) =>
      navigate(withFrom(getPageTemplateItemPath(variant.id), from)),
    [navigate, from],
  );
};

/**
 * The Page templates list, /build/page-templates.
 *
 * The default comes first. "Used by" is worked out from the content
 * templates: no request is made per row.
 */
export const PageTemplatesSection = () => {
  const { rows, isLoading, isError, refetch, actions } = usePageTemplateRows({
    onCreated: useOpenCreated(),
    onOpenCreated: useOpenItemPage(),
  });
  const rowActions = usePageTemplateRowActions(actions);
  const { searchParams, setParam } = useBuildListParams();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const unpublishedOnly = searchParams.get('unpublished') === '1';
  const shown = rows.filter(
    (row) =>
      (!query ||
        row.name.toLowerCase().includes(query) ||
        row.id.toLowerCase().includes(query) ||
        (row.variant.description ?? '').toLowerCase().includes(query)) &&
      (!unpublishedOnly || !!row.change),
  );

  const newButton = (
    <Button
      disabled={!actions.canCreate}
      onClick={actions.openCreate}
      data-testid="canvas-page-variant-new-button"
    >
      <PlusIcon />
      New page template
    </Button>
  );

  return (
    <>
      <BuildSectionPage<PageTemplateRow>
        section="page-templates"
        description="The header, footer and sidebars around each page."
        action={
          actions.canCreate ? (
            newButton
          ) : (
            // A disabled button gets no pointer events: the tooltip is on a
            // wrapper.
            <Tooltip content="Available once components load.">
              <span className={styles.tooltipWrapper}>{newButton}</span>
            </Tooltip>
          )
        }
        searchLabel="Search page templates"
        filters={
          <FilterToggle
            label="Unpublished only"
            isOn={unpublishedOnly}
            onChange={(isOn) => setParam('unpublished', isOn ? '1' : null)}
          />
        }
        rows={shown}
        total={rows.length}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        getRowId={getRowId}
        getRowLabel={getRowLabel}
        getItemPath={getItemPath}
        getEditorPath={getEditorPath}
        // A click on the row opens the item page: no Overview.
        rowActions={(row) => rowActions(row, { overview: false })}
        itemNoun="page templates"
        empty="Make one, then set it as the default or choose it for a content template."
        columns={[
          {
            id: 'name',
            header: 'Name',
            width: '34%',
            cell: (row) => (
              <RowName
                icon={<LayoutIcon />}
                name={row.name}
                secondary={row.id}
                description={row.variant.description ?? undefined}
                badge={
                  row.isDefault && (
                    <Badge color="gray" size="1">
                      Default
                    </Badge>
                  )
                }
              />
            ),
          },
          {
            id: 'status',
            header: 'Status',
            width: '14%',
            cell: (row) => <StatusCell enabled={row.variant.status} />,
          },
          {
            id: 'used-by',
            header: 'Used by',
            width: '30%',
            cell: (row) => <Text size="2">{describeUsedBy(row)}</Text>,
          },
          {
            id: 'changes',
            header: 'Changes',
            width: '22%',
            cell: (row) => <ChangeCell change={row.change} />,
          },
        ]}
      />
      {actions.dialogs}
    </>
  );
};

export interface PageTemplateRegion {
  id: string;
  label: string;
  // How many components it holds, those in slots included. The "Page
  // content" marker is not counted.
  components: number;
  // Whether the page's content goes there.
  hasPageContent: boolean;
}

/**
 * Returns a page template's regions, with how many components each holds.
 *
 * The regions are the slots of the components at the top of its tree, such
 * as the theme's page template: those its definition names, in order, then
 * any others in use. A "Page content" marker at the top is a region of its
 * own.
 */
export const getPageTemplateRegions = (
  tree: PageVariantComponentTreeItemResponse[],
  components: ComponentsList | undefined,
): PageTemplateRegion[] => {
  const childrenOf = (uuid: string) =>
    tree.filter((item) => item.parent_uuid === uuid);
  type Count = Pick<PageTemplateRegion, 'components' | 'hasPageContent'>;
  const countIn = (items: PageVariantComponentTreeItemResponse[]): Count =>
    items.reduce<Count>(
      (sum, item) => {
        const inside = countIn(childrenOf(item.uuid));
        return {
          components:
            sum.components +
            (isMarkerComponentType(item.component_id) ? 0 : 1) +
            inside.components,
          hasPageContent:
            sum.hasPageContent ||
            item.component_id === PAGE_CONTENT_MARKER_ID ||
            inside.hasPageContent,
        };
      },
      { components: 0, hasPageContent: false },
    );

  return tree
    .filter((item) => !item.parent_uuid)
    .flatMap((root): PageTemplateRegion[] => {
      if (root.component_id === PAGE_CONTENT_MARKER_ID) {
        return [
          {
            id: root.uuid,
            label: 'Page content',
            components: 0,
            hasPageContent: true,
          },
        ];
      }
      const definitions: Record<string, { title?: string }> =
        components?.[root.component_id]?.metadata?.slots ?? {};
      const children = childrenOf(root.uuid);
      const slots = [
        ...new Set([
          ...Object.keys(definitions),
          ...children.map((item) => item.slot ?? ''),
        ]),
      ].filter(Boolean);
      return slots.map((slot) => ({
        id: `${root.uuid}/${slot}`,
        label: definitions[slot]?.title || slot,
        ...countIn(children.filter((item) => item.slot === slot)),
      }));
    });
};

/**
 * A page template's item page, /build/page-templates/:itemId.
 *
 * Whether it is the default, what uses it, its regions and the facts.
 */
export const PageTemplateItemPage = () => {
  const { itemId = '' } = useParams();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { rows, isLoading, isError, refetch, actions } = usePageTemplateRows({
    onDeleted: useLeaveDeletedItem('page-templates', false),
    onOpenCreated: useOpenItemPage(),
  });
  const rowActions = usePageTemplateRowActions(actions);
  const { data: components } = useGetComponentsQuery();
  const row = rows.find((candidate) => candidate.id === itemId);

  if (!row) {
    return (
      <BuildItemPage
        section="page-templates"
        icon={<LayoutIcon />}
        name={itemId}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        isMissing={!isLoading}
        facts={null}
      >
        {null}
      </BuildItemPage>
    );
  }

  const { variant } = row;
  const regions = getPageTemplateRegions(variant.component_tree, components);
  // The default is always enabled: its header's Default badge says why.
  let statusDescription: string | undefined;
  if (!row.isDefault) {
    statusDescription = variant.status
      ? 'Pages and content templates can choose it.'
      : "Pages that chose it keep it. Others can't choose it.";
  }

  return (
    <>
      <BuildItemPage
        section="page-templates"
        icon={<LayoutIcon />}
        name={row.name}
        machineName={row.id}
        badges={
          <>
            {row.change && <HeaderBadge color="amber">Draft</HeaderBadge>}
            {!variant.status && (
              <HeaderBadge color="gray">Disabled</HeaderBadge>
            )}
            {row.isDefault && <HeaderBadge color="gray">Default</HeaderBadge>}
          </>
        }
        action={
          <Button
            onClick={() =>
              navigate(withFrom(getPageTemplateEditorPath(row.id), from))
            }
          >
            <Pencil1Icon />
            Edit layout
          </Button>
        }
        // The page has a Status switch and "Set as default".
        actions={omitActions(
          rowActions(row, { overview: false, edit: false }),
          ['status', 'default'],
        )}
        facts={
          <>
            <ChangesFact change={row.change} />
            <Fact label="Status" description={statusDescription}>
              {row.isDefault ? (
                'Enabled'
              ) : (
                <Text as="label">
                  <Flex gap="2" align="center">
                    <Switch
                      size="1"
                      checked={variant.status}
                      onCheckedChange={(checked) =>
                        void actions.setEnabled(variant, checked)
                      }
                    />
                    {variant.status ? 'Enabled' : 'Disabled'}
                  </Flex>
                </Text>
              )}
            </Fact>
            {/* The default says so in its header badge. */}
            {!row.isDefault && (
              <Fact
                label="Default"
                actions={
                  variant.status ? (
                    <Button
                      size="1"
                      variant="soft"
                      onClick={() => void actions.setDefault(variant)}
                    >
                      Set as default
                    </Button>
                  ) : (
                    <Tooltip content="Enable it first.">
                      <span className={styles.tooltipWrapper} tabIndex={0}>
                        <Button size="1" variant="soft" disabled>
                          Set as default
                        </Button>
                      </span>
                    </Tooltip>
                  )
                }
              >
                No
              </Fact>
            )}
            {variant.description && (
              <Fact label="Description">{variant.description}</Fact>
            )}
          </>
        }
      >
        <ItemCard
          title="Used by"
          count={row.contentTemplates.length}
          description={
            row.isDefault
              ? 'These content templates use it, as does every page without its own page template.'
              : 'These content templates use it, as do pages that choose it.'
          }
          testId="canvas-build-item-used-by"
        >
          {row.contentTemplates.length > 0 ? (
            <ItemRows>
              {row.contentTemplates.map((template) => (
                <ItemRow
                  key={template.id}
                  icon={<TemplateIcon />}
                  title={template.name}
                  to={withFrom(getContentTemplateItemPath(template.id), from)}
                  label={`Open ${template.name}`}
                />
              ))}
            </ItemRows>
          ) : (
            <ItemCardEmpty>No content template uses it.</ItemCardEmpty>
          )}
        </ItemCard>
        <ItemCard
          title="Regions"
          count={regions.length}
          testId="canvas-build-item-regions"
        >
          {regions.length > 0 ? (
            <ItemRows>
              {regions.map((region) => (
                <ItemRow
                  key={region.id}
                  icon={<BoxModelIcon />}
                  title={region.label}
                  trailing={
                    <>
                      {/* A "Page content" marker at the top is named so
                          already. */}
                      {region.hasPageContent && region.id.includes('/') && (
                        <Badge size="1" variant="soft">
                          Page content
                        </Badge>
                      )}
                      {region.components > 0 ? (
                        <Text size="1" color="gray">
                          {count(region.components, 'component', 'components')}
                        </Text>
                      ) : (
                        !region.hasPageContent && (
                          <Text size="1" className={styles.quiet}>
                            Empty
                          </Text>
                        )
                      )}
                    </>
                  }
                />
              ))}
            </ItemRows>
          ) : (
            <ItemCardEmpty>No regions.</ItemCardEmpty>
          )}
        </ItemCard>
      </BuildItemPage>
      {actions.dialogs}
    </>
  );
};

/**
 * The page template in Build's breadcrumb, on its item page and in the page
 * template editor.
 *
 * Its switcher lists the page templates: to their editors from the editor,
 * to their item pages from an item page.
 */
export const PageTemplateCrumb = () => {
  const { entityType, entityId, itemId } = useParams();
  const isEditor = entityType === PAGE_VARIANT_ENTITY_TYPE && !!entityId;
  const list = usePageTemplateItems();
  return (
    <ItemCrumb
      section="page-templates"
      currentId={(isEditor ? entityId : itemId) ?? ''}
      fallbackLabel="Page template"
      list={list}
      toItemPages={!isEditor}
    />
  );
};

/**
 * The page template's "⋯" in the page template editor's top bar: Overview
 * and its actions, with the dialogs they open.
 */
export const PageTemplateEditorActions = () => {
  const { entityType, entityId = '' } = useParams();
  const { rows, actions } = usePageTemplateRows({
    onDeleted: useLeaveDeletedItem('page-templates', true),
    onOpenCreated: useOpenItemPage(),
  });
  const rowActions = usePageTemplateRowActions(actions);
  if (entityType !== PAGE_VARIANT_ENTITY_TYPE) {
    return null;
  }
  const row = rows.find((candidate) => candidate.id === entityId);
  return (
    <>
      <ItemActionsMenu
        trigger="crumb"
        label={row?.name ?? 'Page template'}
        disabled={!row}
        testId="canvas-build-item-actions"
        actions={row ? rowActions(row, { edit: false }) : []}
      />
      {actions.dialogs}
    </>
  );
};
