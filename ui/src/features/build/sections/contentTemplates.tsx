import { useCallback, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  CheckCircledIcon,
  CircleBackslashIcon,
  ExternalLinkIcon,
  InfoCircledIcon,
  LayoutIcon,
  MixerHorizontalIcon,
  Pencil1Icon,
  TrashIcon,
} from '@radix-ui/react-icons';
import { Badge, Button, Flex, Select, Switch, Text } from '@radix-ui/themes';

import { AddTemplateButton } from '@/components/templates/AddTemplateButton';
import BuildItemPage, {
  Fact,
  ItemCard,
  StatusBadge,
  StatusFact,
} from '@/features/build/BuildItemPage';
import BuildSectionPage, {
  ChangeCell,
  ToolbarToggle,
  useBuildListParams,
  useLeaveDeletedItem,
  usePendingChanges,
  useSeenRows,
} from '@/features/build/BuildSectionPage';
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
import {
  describeTemplateUsage,
  summarizeTemplateUsage,
} from '@/features/build/usage';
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
import type { BuildItemAction } from '@/features/build/itemActions';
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
  return { labelOf, siteDefault };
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
 * The page template select of a full content template: the site default or
 * one of the enabled page templates.
 */
const PageTemplateSelect = ({
  template,
  size = '1',
}: {
  template: TemplateViewMode;
  size?: '1' | '2';
}) => {
  const { pageTemplateOptions, setPageTemplate } = useContentTemplateActions();
  const { siteDefault } = usePageTemplateLabels();
  return (
    <Select.Root
      size={size}
      value={template.pageVariant || SITE_DEFAULT}
      onValueChange={(value) =>
        void setPageTemplate(template, value === SITE_DEFAULT ? null : value)
      }
    >
      <Select.Trigger aria-label="Page template" />
      <Select.Content>
        <Select.Item value={SITE_DEFAULT}>{siteDefault}</Select.Item>
        {sortedPageTemplateOptions(pageTemplateOptions(template)).map(
          (variant) => (
            <Select.Item key={variant.id} value={variant.id}>
              {variant.label || variant.id}
            </Select.Item>
          ),
        )}
      </Select.Content>
    </Select.Root>
  );
};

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
  const pageTemplateName = usePageTemplateName();
  const { siteDefault } = usePageTemplateLabels();
  const { canChoosePageTemplate, pageTemplateOptions, setPageTemplate } =
    actions;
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
                choice: {
                  label: template.pageVariant
                    ? (pageTemplateName(template) ?? template.pageVariant)
                    : 'Site default',
                  value: template.pageVariant || SITE_DEFAULT,
                  options: [
                    { value: SITE_DEFAULT, label: siteDefault },
                    ...sortedPageTemplateOptions(
                      pageTemplateOptions(template),
                    ).map((variant) => ({
                      value: variant.id,
                      label: variant.label || variant.id,
                    })),
                  ],
                  onChange: (value: string) =>
                    void setPageTemplate(
                      template,
                      value === SITE_DEFAULT ? null : value,
                    ),
                },
              },
            ]
          : []),
        template.status
          ? {
              id: 'status',
              label: 'Disable',
              icon: <CircleBackslashIcon />,
              group: 'manage',
              onSelect: () => void actions.setEnabled(template, false),
            }
          : {
              id: 'status',
              label: 'Enable',
              icon: <CheckCircledIcon />,
              group: 'manage',
              onSelect: () => void actions.setEnabled(template, true),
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
      pageTemplateOptions,
      setPageTemplate,
      pageTemplateName,
      siteDefault,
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
    return (
      <Text size="2" color="gray">
        Not shown while disabled
      </Text>
    );
  }
  if (isError) {
    return (
      <Text size="2" color="gray">
        Could not check
      </Text>
    );
  }
  return (
    <Text size="2" color={usage?.count ? undefined : 'gray'}>
      {usage ? summarizeTemplateUsage(usage) : '…'}
    </Text>
  );
};

const getRowId = (row: ContentTemplateRow) => row.id;
const getRowLabel = (row: ContentTemplateRow) => row.name;
const getRowGroup = (row: ContentTemplateRow) => row.entityTypeLabel;
const getItemPath = (row: ContentTemplateRow) =>
  getContentTemplateItemPath(row.id);

/**
 * A content template's name: its bundle, then its view mode in gray.
 */
const TemplateName = ({ row }: { row: ContentTemplateRow }) => (
  <Flex align="center" gap="2" className={styles.rowName}>
    <span className={styles.rowIcon}>
      <TemplateIcon width="15" height="15" />
    </span>
    <Text size="2" weight="medium" truncate>
      {row.bundleLabel}{' '}
      <Text weight="regular" color="gray">
        · {row.template.viewModeLabel}
      </Text>
    </Text>
  </Flex>
);

type StatusFilter = 'enabled' | 'disabled';

/**
 * The Content templates list, /build/content-templates.
 *
 * Grouped by entity type. Its toolbar filters by name, entity type, status
 * and unpublished changes. "Used by" is fetched for the rows in view, once
 * per bundle.
 */
export const ContentTemplatesSection = () => {
  const { rows, isLoading, isError } = useContentTemplateRows();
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

  if (isError) {
    return (
      <Text as="p" size="2" color="red" m="5">
        Could not load the content templates. Reload the page to try again.
      </Text>
    );
  }

  return (
    <>
      <BuildSectionPage<ContentTemplateRow>
        section="content-templates"
        description="How each type of content is laid out. A change shows on every item of that type."
        action={
          hasPermission('contentTemplates') && <AddTemplateButton isPrimary />
        }
        searchLabel="Search templates"
        filters={
          <>
            <Select.Root
              size="2"
              value={type ?? 'all'}
              onValueChange={(value) =>
                setParam('type', value === 'all' ? null : value)
              }
            >
              <Select.Trigger aria-label="Type" />
              <Select.Content>
                <Select.Item value="all">Type: All</Select.Item>
                {types.map((label) => (
                  <Select.Item key={label} value={label}>
                    Type: {label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
            <Select.Root
              size="2"
              value={status ?? 'all'}
              onValueChange={(value) =>
                setParam('status', value === 'all' ? null : value)
              }
            >
              <Select.Trigger aria-label="Status" />
              <Select.Content>
                <Select.Item value="all">Status: All</Select.Item>
                <Select.Item value="enabled">Status: Enabled</Select.Item>
                <Select.Item value="disabled">Status: Disabled</Select.Item>
              </Select.Content>
            </Select.Root>
            <ToolbarToggle
              label="Unpublished only"
              isOn={unpublishedOnly}
              onChange={(isOn) => setParam('unpublished', isOn ? '1' : null)}
            />
          </>
        }
        rows={shown}
        total={rows.length}
        isLoading={isLoading}
        getRowId={getRowId}
        getRowLabel={getRowLabel}
        getRowGroup={getRowGroup}
        getItemPath={getItemPath}
        getEditorPath={(row) => urlForTemplateEditor(row.template)}
        onRowSeen={markSeen}
        rowActions={rowActions}
        empty="Content templates lay out each type of content, such as every Article. Make one to choose how its items look."
        columns={[
          {
            id: 'name',
            header: 'Template',
            width: '30%',
            cell: (row) => <TemplateName row={row} />,
          },
          {
            id: 'status',
            header: 'Status',
            width: '12%',
            cell: (row) => <StatusBadge enabled={row.template.status} />,
          },
          {
            id: 'page-template',
            header: 'Page template',
            width: '20%',
            hideBelow: 820,
            cell: (row) => {
              // Kept while disabled: it is used again once enabled.
              const name = pageTemplateName(row.template);
              return (
                <Text
                  size="2"
                  color={name && row.template.status ? undefined : 'gray'}
                >
                  {name ?? '—'}
                </Text>
              );
            },
          },
          {
            id: 'used-by',
            header: 'Used by',
            width: '18%',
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
 * A content template's item page, /build/content-templates/:itemId.
 *
 * What it applies to, its page template, the slots editors fill per item,
 * and the facts: status, whether it is enabled, and its machine name.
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
  const pageTemplateName = usePageTemplateName();
  const { urlForTemplateEditor } = useEditorNavigation();
  // Without access to Page templates, the page template is named, not linked.
  const canOpenPageTemplates = useBuildSectionAccess()('page-templates');
  const { data: defaultVariant } = useGetDefaultPageVariantQuery(undefined, {
    skip: !canOpenPageTemplates,
  });
  const defaultId = defaultVariant?.default_page_variant ?? null;
  const row = rows.find((candidate) => candidate.id === itemId);
  const { data: usage } = useGetContentTemplateUsageQuery(
    {
      entityTypeId: row?.template.entityType ?? '',
      bundle: row?.template.bundle ?? '',
    },
    // A disabled template shows nothing, as in the list.
    { skip: !row || !row.template.status },
  );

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
  const pageTemplate = pageTemplateName(template);

  return (
    <>
      <BuildItemPage
        section="content-templates"
        icon={<TemplateIcon />}
        name={row.name}
        machineName={row.id}
        badges={
          <>
            <StatusBadge enabled={template.status} />
            {row.change && <Badge color="amber">Draft</Badge>}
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
        actions={rowActions(row, { overview: false, edit: false })}
        facts={
          <>
            <StatusFact change={row.change} />
            <Fact label="Enabled">
              <Flex direction="column" gap="1">
                <Text as="label" size="2">
                  <Flex gap="2" align="center">
                    <Switch
                      size="1"
                      checked={template.status}
                      onCheckedChange={(checked) =>
                        void actions.setEnabled(template, checked)
                      }
                    />
                    {template.status ? 'Enabled' : 'Disabled'}
                  </Flex>
                </Text>
                <Text size="1" color="gray">
                  {template.status
                    ? `Lays out each ${row.bundleLabel} shown as ${template.viewModeLabel}`
                    : 'Not used to show content while disabled'}
                </Text>
              </Flex>
            </Fact>
            {row.editFieldsUrl && (
              <Fact label="Fields">
                <a
                  href={row.editFieldsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.outlineLink}
                >
                  Edit fields{' '}
                  <ExternalLinkIcon aria-label="Opens in a new tab" />
                </a>
              </Fact>
            )}
            <Fact label="Machine name">
              <Text className={styles.mono}>{row.id}</Text>
            </Fact>
          </>
        }
      >
        <ItemCard
          title="Applies to"
          aside={template.status && usage && summarizeTemplateUsage(usage)}
          testId="canvas-build-item-applies-to"
        >
          {template.status ? (
            <Text as="p" size="2">
              {describeTemplateUsage(
                row.bundleLabel,
                template.viewModeLabel,
                usage,
              )}
              .
            </Text>
          ) : (
            <Text as="p" size="2" color="gray">
              Not shown while disabled. Once enabled, it lays out every{' '}
              {row.bundleLabel} shown as {template.viewModeLabel}.
            </Text>
          )}
        </ItemCard>
        <ItemCard
          title="Page template"
          testId="canvas-build-item-page-template"
        >
          {pageTemplate ? (
            <Flex align="center" justify="between" gap="3" wrap="wrap">
              {canOpenPageTemplates && (template.pageVariant || defaultId) ? (
                <Link
                  to={withFrom(
                    getPageTemplateItemPath(
                      template.pageVariant || defaultId || '',
                    ),
                    from,
                  )}
                  className={styles.outlineLink}
                >
                  {pageTemplate}
                </Link>
              ) : (
                <Text size="2">{pageTemplate}</Text>
              )}
              {actions.canChoosePageTemplate(template) && (
                <PageTemplateSelect template={template} />
              )}
            </Flex>
          ) : (
            <Text as="p" size="2" color="gray">
              None. Only full content is shown as a page.
            </Text>
          )}
        </ItemCard>
        <ItemCard
          title="Slots editors fill"
          aside={slots.length || 'None'}
          testId="canvas-build-item-slots"
        >
          {slots.length > 0 ? (
            <Flex direction="column" gap="1">
              {slots.map(([name, slot]) => (
                <Text key={name} size="2">
                  {slot.label || name}{' '}
                  <Text color="gray" className={styles.mono} size="1">
                    {slot.slot_name}
                  </Text>
                </Text>
              ))}
            </Flex>
          ) : (
            <Text as="p" size="2" color="gray">
              Every {row.bundleLabel} shown as {template.viewModeLabel} is laid
              out the same way.
            </Text>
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
