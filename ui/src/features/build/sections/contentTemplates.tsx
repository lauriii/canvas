import { useCallback, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  BoxIcon,
  CheckCircledIcon,
  CircleBackslashIcon,
  ExternalLinkIcon,
  FileTextIcon,
  InfoCircledIcon,
  LayoutIcon,
  MixerHorizontalIcon,
  Pencil1Icon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  DropdownMenu,
  Flex,
  Link,
  Skeleton,
  Switch,
  Text,
  VisuallyHidden,
} from '@radix-ui/themes';

import { AddTemplateButton } from '@/components/templates/AddTemplateButton';
import BuildItemPage, {
  ChangesFact,
  Fact,
  HeaderBadge,
  ItemCard,
  ItemCardEmpty,
  ItemRow,
  ItemRows,
  ItemRowsSkeleton,
} from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  FilterSelect,
  FilterToggle,
  LoadError,
  QuietDash,
  RowName,
  StatusCell,
  TruncatedText,
  useBuildListParams,
  useLeaveDeletedItem,
  usePendingChanges,
  useSeenRows,
} from '@/features/build/BuildSectionPage';
import { omitActions } from '@/features/build/itemActions';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import { getPageTemplateItemPath } from '@/features/build/sections/pageTemplates';
import {
  ItemCrumb,
  useContentTemplateItems,
} from '@/features/build/shell/BuildItemCrumbs';
import { useBuildSectionAccess } from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import { summarizeTemplateUsage } from '@/features/build/usage';
import useContentTemplateActions from '@/hooks/useContentTemplateActions';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import { BUILD_PATH } from '@/hooks/useWorkspaceMode';
import {
  useGetContentTemplatesQuery,
  useGetContentTemplateUsageQuery,
} from '@/services/componentAndLayout';
import {
  useGetDefaultPageVariantQuery,
  useGetPageVariantsQuery,
} from '@/services/pageVariants';
import { hasPermission } from '@/utils/permissions';

import type { Params } from 'react-router';
import type {
  BuildItemAction,
  BuildItemChoice,
} from '@/features/build/itemActions';
import type { TemplateViewMode } from '@/services/componentAndLayout';
import type { PendingChange } from '@/services/pendingChangesApi';
import type { PageVariant } from '@/types/PageVariant';

import styles from '../BuildSection.module.css';

/**
 * Build's Content templates section: the list, the item page, the
 * breadcrumb's item switcher, and the actions their "⋯" menus share.
 *
 * A content template lays out every item of a bundle shown in a view mode,
 * e.g. every Article shown as Full content. Full content is shown as a page,
 * so its template also has a page template around it: its own, or the site
 * default.
 *
 * @see build-workspace spec section 3, "Content templates"
 */

export const CONTENT_TEMPLATES_PATH = `${BUILD_PATH}/content-templates`;

/**
 * Returns a content template's item page.
 *
 * @param id
 *   The template's id, e.g. "node.article.full".
 */
export const getContentTemplateItemPath = (id: string) =>
  `${CONTENT_TEMPLATES_PATH}/${id}`;

/**
 * Returns the item page of the content template an editor route edits, or
 * null.
 */
export const getContentTemplateOverviewPath = ({
  entityType,
  bundle,
  viewMode,
}: Params) =>
  entityType && bundle && viewMode
    ? getContentTemplateItemPath(`${entityType}.${bundle}.${viewMode}`)
    : null;

// The page template select's value for the site default: a select item can't
// have an empty value.
const SITE_DEFAULT = '_default';

export interface ContentTemplateRow {
  // E.g. "node.article.full".
  id: string;
  template: TemplateViewMode;
  // The entity type's label, e.g. "Content": rows are grouped by it.
  entityTypeLabel: string;
  bundleLabel: string;
  // E.g. "Article · Full content".
  name: string;
  editFieldsUrl: string | null;
  change: PendingChange | null;
}

/**
 * Returns the content templates as Build lists them: by entity type, then by
 * name.
 *
 * @param options.skip
 *   Whether to leave them unloaded, e.g. for users who may not see them.
 */
export const useContentTemplateRows = ({ skip = false } = {}) => {
  const { data, isLoading, isError, refetch } = useGetContentTemplatesQuery(
    undefined,
    { skip },
  );
  const changes = usePendingChanges('content_template');
  const rows = useMemo(
    () =>
      Object.values(data ?? {}).flatMap((entityType) =>
        Object.values(entityType.bundles)
          .flatMap((bundle) =>
            Object.values(bundle.viewModes).map(
              (template): ContentTemplateRow => {
                const bundleLabel = bundle.label || template.bundle;
                return {
                  id: template.id,
                  template,
                  entityTypeLabel: entityType.entityTypeLabel,
                  bundleLabel,
                  name: `${bundleLabel} · ${template.viewModeLabel}`,
                  editFieldsUrl: bundle.editFieldsUrl ?? null,
                  change: changes[template.id] ?? null,
                };
              },
            ),
          )
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    [data, changes],
  );
  return { rows, isLoading, isError, refetch };
};

/**
 * Returns the names of page templates: `labelOf(id)`, and `siteDefault`,
 * "Site default (Stark theme)", which says which one the site default is.
 */
const usePageTemplateLabels = () => {
  const canSeePageTemplates = hasPermission('pageVariants');
  const { data: variants } = useGetPageVariantsQuery(undefined, {
    skip: !canSeePageTemplates,
  });
  const { data: defaultVariant } = useGetDefaultPageVariantQuery(undefined, {
    skip: !canSeePageTemplates,
  });
  const defaultId = defaultVariant?.default_page_variant ?? null;
  const labelOf = useCallback(
    (id: string) => variants?.[id]?.label || id,
    [variants],
  );
  const siteDefault = defaultId
    ? `Site default (${labelOf(defaultId)})`
    : 'Site default';
  return { labelOf, siteDefault, defaultId };
};

/**
 * Returns the name of the page template around a content template, e.g.
 * "Stark theme", or "Site default (Stark theme)" when it has the site
 * default: the same names as the page template select and submenu.
 *
 * Only full content is shown as a page: other templates have none (null).
 */
const usePageTemplateName = () => {
  const { labelOf, siteDefault } = usePageTemplateLabels();
  return useCallback(
    (template: TemplateViewMode): string | null => {
      if (template.viewMode !== 'full') {
        return null;
      }
      return template.pageVariant ? labelOf(template.pageVariant) : siteDefault;
    },
    [labelOf, siteDefault],
  );
};

/**
 * Returns the page templates a content template may choose, by name.
 */
const sortedPageTemplateOptions = (variants: PageVariant[]) =>
  [...variants].sort((a, b) =>
    (a.label || a.id).localeCompare(b.label || b.id),
  );

/**
 * Returns a function that gives a full content template's page template
 * choice: the site default or one of the enabled page templates, the
 * current one checked. The "⋯" menu's Page template submenu and the item
 * page's "Change" menu offer it.
 */
const usePageTemplateChoice = (
  actions: ReturnType<typeof useContentTemplateActions>,
) => {
  const pageTemplateName = usePageTemplateName();
  const { siteDefault } = usePageTemplateLabels();
  const { pageTemplateOptions, setPageTemplate } = actions;
  return useCallback(
    (template: TemplateViewMode): BuildItemChoice => ({
      label: template.pageVariant
        ? (pageTemplateName(template) ?? template.pageVariant)
        : 'Site default',
      value: template.pageVariant || SITE_DEFAULT,
      options: [
        { value: SITE_DEFAULT, label: siteDefault },
        ...sortedPageTemplateOptions(pageTemplateOptions(template)).map(
          (variant) => ({
            value: variant.id,
            label: variant.label || variant.id,
          }),
        ),
      ],
      onChange: (value) =>
        void setPageTemplate(
          template,
          !value || value === SITE_DEFAULT ? null : value,
        ),
    }),
    [pageTemplateName, siteDefault, pageTemplateOptions, setPageTemplate],
  );
};

/**
 * "Change": a menu of the page templates a full content template may
 * choose, the current one checked.
 */
const PageTemplateMenu = ({ choice }: { choice: BuildItemChoice }) => (
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      <Button size="1" variant="soft" aria-label="Change page template">
        Change
        <DropdownMenu.TriggerIcon />
      </Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content size="2" align="end" sideOffset={4}>
      <DropdownMenu.RadioGroup
        value={choice.value ?? ''}
        onValueChange={choice.onChange}
      >
        {choice.options.map((option) => (
          <DropdownMenu.RadioItem key={option.value} value={option.value}>
            {option.label}
          </DropdownMenu.RadioItem>
        ))}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
);

/**
 * Returns a function that lists a content template's actions: Overview ·
 * Edit layout, then Page template · Enable or Disable · Edit fields ↗, then
 * Delete….
 *
 * The row's "⋯", the item page's "⋯" and the editor's breadcrumb "⋯" offer
 * them, without the place the user is in, with the dialog that `actions`
 * renders. Only full content templates choose a page template.
 */
const useTemplateRowActions = (
  actions: ReturnType<typeof useContentTemplateActions>,
) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { urlForTemplateEditor } = useEditorNavigation();
  const pageTemplateChoice = usePageTemplateChoice(actions);
  const { canChoosePageTemplate } = actions;
  return useCallback(
    (
      row: ContentTemplateRow,
      { overview = true, edit = true } = {},
    ): BuildItemAction[] => {
      const { template } = row;
      return [
        ...(overview
          ? [
              {
                id: 'overview',
                label: 'Overview',
                icon: <InfoCircledIcon />,
                group: 'go' as const,
                onSelect: () =>
                  navigate(withFrom(getContentTemplateItemPath(row.id), from)),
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
                  navigate(withFrom(urlForTemplateEditor(template), from)),
              },
            ]
          : []),
        ...(canChoosePageTemplate(template)
          ? [
              {
                id: 'page-template',
                label: 'Page template',
                icon: <LayoutIcon />,
                group: 'manage' as const,
                choice: pageTemplateChoice(template),
              },
            ]
          : []),
        template.status
          ? {
              id: 'status',
              label: 'Disable',
              icon: <CircleBackslashIcon />,
              group: 'manage',
              onSelect: () =>
                void actions.setEnabled(template, false, row.name),
            }
          : {
              id: 'status',
              label: 'Enable',
              icon: <CheckCircledIcon />,
              group: 'manage',
              onSelect: () => void actions.setEnabled(template, true, row.name),
            },
        ...(row.editFieldsUrl
          ? [
              {
                id: 'fields',
                label: 'Edit fields',
                icon: <MixerHorizontalIcon />,
                group: 'manage' as const,
                external: true,
                onSelect: () =>
                  window.open(row.editFieldsUrl!, '_blank', 'noopener'),
              },
            ]
          : []),
        {
          id: 'delete',
          label: 'Delete…',
          icon: <TrashIcon />,
          group: 'danger',
          onSelect: () => actions.confirmDelete(template, row.name),
        },
      ];
    },
    [
      actions,
      canChoosePageTemplate,
      pageTemplateChoice,
      navigate,
      urlForTemplateEditor,
      from,
    ],
  );
};

/**
 * What a content template applies to, e.g. "12 Article content items".
 *
 * Fetched once the row is in view, and cached by bundle.
 */
const UsedByCell = ({
  row,
  isSeen,
}: {
  row: ContentTemplateRow;
  isSeen: boolean;
}) => {
  const { template } = row;
  const { data: usage, isError } = useGetContentTemplateUsageQuery(
    { entityTypeId: template.entityType, bundle: template.bundle },
    { skip: !isSeen || !template.status },
  );
  if (!template.status) {
    return <QuietDash reason="Not used while disabled." />;
  }
  if (isError) {
    return <QuietDash reason="Couldn't check where it's used." />;
  }
  if (!usage) {
    return <Skeleton width="72px" height="12px" />;
  }
  return (
    <TruncatedText size="2" color={usage.count ? undefined : 'gray'}>
      {summarizeTemplateUsage(usage)}
    </TruncatedText>
  );
};

const getRowId = (row: ContentTemplateRow) => row.id;
const getRowLabel = (row: ContentTemplateRow) => row.name;
const getRowGroup = (row: ContentTemplateRow) => row.entityTypeLabel;
const getItemPath = (row: ContentTemplateRow) =>
  getContentTemplateItemPath(row.id);

type StatusFilter = 'enabled' | 'disabled';

/**
 * The Content templates list, /build/content-templates.
 *
 * Grouped by entity type. Its toolbar filters by name, entity type, status
 * and unpublished changes. "Used by" is fetched for the rows in view, once
 * per bundle.
 */
export const ContentTemplatesSection = () => {
  const { rows, isLoading, isError, refetch } = useContentTemplateRows();
  const { searchParams, setParam } = useBuildListParams();
  const [seen, markSeen] = useSeenRows();
  const actions = useContentTemplateActions();
  const rowActions = useTemplateRowActions(actions);
  const pageTemplateName = usePageTemplateName();
  const { urlForTemplateEditor } = useEditorNavigation();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const type = searchParams.get('type');
  // An unknown ?status= filters nothing.
  const rawStatus = searchParams.get('status');
  const status: StatusFilter | null =
    rawStatus === 'enabled' || rawStatus === 'disabled' ? rawStatus : null;
  const unpublishedOnly = searchParams.get('unpublished') === '1';

  const types = useMemo(
    () => [...new Set(rows.map((row) => row.entityTypeLabel))],
    [rows],
  );
  const shown = rows.filter(
    (row) =>
      (!query ||
        row.name.toLowerCase().includes(query) ||
        row.id.toLowerCase().includes(query)) &&
      (!type || row.entityTypeLabel === type) &&
      (!status || (status === 'enabled') === row.template.status) &&
      (!unpublishedOnly || !!row.change),
  );

  return (
    <>
      <BuildSectionPage<ContentTemplateRow>
        section="content-templates"
        description="How each type of content is laid out. A change shows on every item of that type."
        action={
          hasPermission('contentTemplates') && <AddTemplateButton isPrimary />
        }
        searchLabel="Search content templates"
        filters={
          <>
            <FilterSelect
              label="Type"
              value={type}
              options={types.map((label) => ({ value: label, label }))}
              allLabel="All types"
              onChange={(value) => setParam('type', value)}
            />
            <FilterSelect
              label="Status"
              value={status}
              options={[
                { value: 'enabled', label: 'Enabled' },
                { value: 'disabled', label: 'Disabled' },
              ]}
              allLabel="All statuses"
              onChange={(value) => setParam('status', value)}
            />
            <FilterToggle
              label="Unpublished only"
              isOn={unpublishedOnly}
              onChange={(isOn) => setParam('unpublished', isOn ? '1' : null)}
            />
          </>
        }
        rows={shown}
        total={rows.length}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        getRowId={getRowId}
        getRowLabel={getRowLabel}
        getRowGroup={getRowGroup}
        getItemPath={getItemPath}
        getEditorPath={(row) => urlForTemplateEditor(row.template)}
        onRowSeen={markSeen}
        // A click on the row opens the item page: no Overview.
        rowActions={(row) => rowActions(row, { overview: false })}
        itemNoun="content templates"
        empty="Make one to choose how a type of content, such as Article, looks."
        columns={[
          {
            id: 'name',
            header: 'Name',
            width: '26%',
            cell: (row) => (
              <RowName
                icon={<TemplateIcon />}
                name={row.bundleLabel}
                qualifier={row.template.viewModeLabel}
                secondary={row.id}
              />
            ),
          },
          {
            id: 'status',
            header: 'Status',
            width: '12%',
            cell: (row) => <StatusCell enabled={row.template.status} />,
          },
          {
            id: 'page-template',
            header: 'Page template',
            width: '20%',
            hideBelow: 820,
            cell: (row) => {
              // Kept while disabled: it is used again once enabled.
              const name = pageTemplateName(row.template);
              return name ? (
                <TruncatedText
                  size="2"
                  color={row.template.status ? undefined : 'gray'}
                >
                  {name}
                </TruncatedText>
              ) : (
                <QuietDash reason="Only full content has a page template." />
              );
            },
          },
          {
            id: 'used-by',
            header: 'Used by',
            width: '22%',
            cell: (row) => <UsedByCell row={row} isSeen={seen.has(row.id)} />,
          },
          {
            id: 'changes',
            header: 'Changes',
            width: '20%',
            cell: (row) => <ChangeCell change={row.change} />,
          },
        ]}
      />
      {actions.dialogs}
    </>
  );
};

/**
 * What a content template applies to: one row, e.g. "12 Article content
 * items", shown as Full content.
 */
const AppliesTo = ({ row }: { row: ContentTemplateRow }) => {
  const { template } = row;
  const {
    data: usage,
    isFetching,
    isError,
    refetch,
  } = useGetContentTemplateUsageQuery(
    { entityTypeId: template.entityType, bundle: template.bundle },
    // A disabled template shows nothing, as in the list.
    { skip: !template.status },
  );
  if (!template.status) {
    return <ItemCardEmpty>Not used while disabled.</ItemCardEmpty>;
  }
  if (isError) {
    return (
      <Box px="4" py="3">
        <LoadError
          message="Couldn't load what it applies to."
          onRetry={() => void refetch()}
        />
      </Box>
    );
  }
  if (!usage || isFetching) {
    return <ItemRowsSkeleton />;
  }
  return (
    <ItemRows>
      <ItemRow
        icon={<FileTextIcon />}
        title={summarizeTemplateUsage(usage)}
        trailing={
          <Text size="1" color="gray">
            Shown as {template.viewModeLabel}
          </Text>
        }
      />
    </ItemRows>
  );
};

/**
 * A content template's item page, /build/content-templates/:itemId.
 *
 * What it applies to, its page template, the slots editors fill per item,
 * and the facts: changes, whether it is enabled, and its fields.
 */
export const ContentTemplateItemPage = () => {
  const { itemId = '' } = useParams();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { rows, isLoading, isError, refetch } = useContentTemplateRows();
  const actions = useContentTemplateActions({
    onDeleted: useLeaveDeletedItem('content-templates', false),
  });
  const rowActions = useTemplateRowActions(actions);
  const pageTemplateChoice = usePageTemplateChoice(actions);
  const { labelOf, defaultId } = usePageTemplateLabels();
  const { urlForTemplateEditor } = useEditorNavigation();
  // Without access to Page templates, the page template is named, not linked.
  const canOpenPageTemplates = useBuildSectionAccess()('page-templates');
  const row = rows.find((candidate) => candidate.id === itemId);

  if (!row) {
    return (
      <BuildItemPage
        section="content-templates"
        icon={<TemplateIcon />}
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

  const { template } = row;
  const slots = Object.entries(template.exposed_slots ?? {});
  const isFull = template.viewMode === 'full';
  // Its own page template, or the site default's.
  const pageTemplateId = template.pageVariant || defaultId;
  const pageTemplate = pageTemplateId
    ? labelOf(pageTemplateId)
    : 'Site default';

  return (
    <>
      <BuildItemPage
        section="content-templates"
        icon={<TemplateIcon />}
        name={row.name}
        machineName={row.id}
        badges={
          <>
            {row.change && <HeaderBadge color="amber">Draft</HeaderBadge>}
            {!template.status && (
              <HeaderBadge color="gray">Disabled</HeaderBadge>
            )}
          </>
        }
        action={
          <Button
            onClick={() =>
              navigate(withFrom(urlForTemplateEditor(template), from))
            }
          >
            <Pencil1Icon />
            Edit layout
          </Button>
        }
        // The page has a Status switch, Page template's Change menu and an
        // Edit fields link.
        actions={omitActions(
          rowActions(row, { overview: false, edit: false }),
          ['status', 'page-template', 'fields'],
        )}
        facts={
          <>
            <ChangesFact change={row.change} />
            <Fact
              label="Status"
              description={
                template.status ? undefined : 'Not used to show content.'
              }
            >
              <Text as="label">
                <Flex gap="2" align="center">
                  <Switch
                    size="1"
                    checked={template.status}
                    onCheckedChange={(checked) =>
                      void actions.setEnabled(template, checked, row.name)
                    }
                  />
                  {template.status ? 'Enabled' : 'Disabled'}
                </Flex>
              </Text>
            </Fact>
            {row.editFieldsUrl && (
              <Fact label="Fields">
                <Link
                  size="2"
                  underline="hover"
                  href={row.editFieldsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Edit fields
                  <ExternalLinkIcon className={styles.externalIcon} />
                  <VisuallyHidden> (opens in a new tab)</VisuallyHidden>
                </Link>
              </Fact>
            )}
          </>
        }
      >
        <ItemCard title="Applies to" testId="canvas-build-item-applies-to">
          <AppliesTo row={row} />
        </ItemCard>
        <ItemCard
          title="Page template"
          action={
            actions.canChoosePageTemplate(template) && (
              <PageTemplateMenu choice={pageTemplateChoice(template)} />
            )
          }
          testId="canvas-build-item-page-template"
        >
          {isFull ? (
            <ItemRows>
              <ItemRow
                icon={<LayoutIcon />}
                title={pageTemplate}
                trailing={
                  !template.pageVariant && (
                    <Badge size="1" color="gray" variant="soft">
                      Site default
                    </Badge>
                  )
                }
                to={
                  canOpenPageTemplates && pageTemplateId
                    ? withFrom(getPageTemplateItemPath(pageTemplateId), from)
                    : undefined
                }
                label={`Open ${pageTemplate}`}
              />
            </ItemRows>
          ) : (
            <ItemCardEmpty>
              None. Only full content is shown as a page.
            </ItemCardEmpty>
          )}
        </ItemCard>
        <ItemCard
          title="Slots editors fill"
          count={slots.length}
          testId="canvas-build-item-slots"
        >
          {slots.length > 0 ? (
            <ItemRows>
              {slots.map(([name, slot]) => (
                <ItemRow
                  key={name}
                  icon={<BoxIcon />}
                  title={slot.label || name}
                  meta={slot.slot_name}
                />
              ))}
            </ItemRows>
          ) : (
            <ItemCardEmpty>
              No slots. Every item is laid out the same way.
            </ItemCardEmpty>
          )}
        </ItemCard>
      </BuildItemPage>
      {actions.dialogs}
    </>
  );
};

/**
 * The content template in Build's breadcrumb, on its item page and in the
 * template editor.
 *
 * Its switcher lists the content templates by bundle: to their editors from
 * the editor, to their item pages from an item page.
 */
export const ContentTemplateCrumb = () => {
  const { entityType, bundle, viewMode, itemId } = useParams();
  const isEditor = !!(entityType && bundle && viewMode);
  const list = useContentTemplateItems();
  return (
    <ItemCrumb
      section="content-templates"
      currentId={
        isEditor ? `${entityType}.${bundle}.${viewMode}` : (itemId ?? '')
      }
      fallbackLabel={bundle ?? itemId ?? ''}
      list={list}
      toItemPages={!isEditor}
      grouped
    />
  );
};

/**
 * The content template's "⋯" in the template editor's top bar: Overview and
 * its actions, with the dialogs they open.
 */
export const ContentTemplateEditorActions = () => {
  const { entityType, bundle, viewMode } = useParams();
  const id = `${entityType}.${bundle}.${viewMode}`;
  const { rows } = useContentTemplateRows();
  const actions = useContentTemplateActions({
    onDeleted: useLeaveDeletedItem('content-templates', true),
  });
  const rowActions = useTemplateRowActions(actions);
  const row = rows.find((candidate) => candidate.id === id);
  return (
    <>
      <ItemActionsMenu
        trigger="crumb"
        label={row?.name ?? bundle ?? id}
        disabled={!row}
        testId="canvas-build-item-actions"
        actions={row ? rowActions(row, { edit: false }) : []}
      />
      {actions.dialogs}
    </>
  );
};
