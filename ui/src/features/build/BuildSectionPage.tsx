import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  Cross2Icon,
  ExclamationTriangleIcon,
  FileTextIcon,
  MagnifyingGlassIcon,
  Pencil1Icon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Box,
  Button,
  Callout,
  Flex,
  Heading,
  IconButton,
  Select,
  Skeleton,
  Spinner,
  Table,
  Text,
  TextField,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { getTimeAgo } from '@/components/review/utils';
import ItemActionsMenu from '@/features/build/ItemActionsMenu';
import {
  getBuildSection,
  getBuildSectionNoun,
  getBuildSectionPath,
} from '@/features/build/shell/buildSections';
import {
  useWorkspaceReturn,
  withFrom,
  withoutFrom,
} from '@/features/build/shell/workspaceReturn';
import useReturnTo from '@/hooks/useReturnTo';
import { useGetAllPendingChangesQuery } from '@/services/pendingChangesApi';
import { getCurrentUserId } from '@/utils/drupal-globals';

import type {
  ComponentProps,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
import type { BuildItemAction } from '@/features/build/itemActions';
import type { BuildSectionId } from '@/features/build/shell/buildSections';
import type { PendingChange } from '@/services/pendingChangesApi';

import styles from './BuildSection.module.css';

/**
 * Build's section lists: one layout for every section that lists items.
 *
 * A header (the section's name, one sentence, the primary action), a toolbar
 * (search, the section's filters, and "On <page>" when Build was entered from
 * a page) and a table. The whole row opens the item page. Its "Edit" button,
 * ⌘-click and ⌘+Enter open the item's editor instead. "⋯" opens the row's
 * menu.
 *
 * Search, filters and the "On <page>" chip live in the query string (?q=,
 * ?folder=, ?on= …), so a list is a URL: the breadcrumb's section link
 * restores it, and so does the browser's Back button, with its scroll
 * position.
 *
 * @see features/build/sections/components.tsx
 */

// The query string of each section's list, and its scroll position, for the
// breadcrumb's section link and for coming back to the list.
const listSearches = new Map<string, string>();
const listScrollTops = new Map<string, number>();

/**
 * Returns a section's list with the search and filters it last had.
 *
 * @param path
 *   The section's path, e.g. "/build/components".
 * @param from
 *   The Edit page Build was entered from, or null.
 */
export const getSectionListPath = (path: string, from: string | null) =>
  withFrom(`${path}${listSearches.get(path) ?? ''}`, from);

/**
 * Returns a function that leaves a deleted item's item page or editor.
 *
 * From an editor opened from an Edit page (?from=), it goes back to that
 * page. Otherwise it goes to the section's list: the item page is gone too.
 *
 * @param section
 *   The item's section.
 * @param isEditor
 *   Whether the item's editor is open, rather than its item page.
 */
export const useLeaveDeletedItem = (
  section: BuildSectionId,
  isEditor: boolean,
) => {
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  return useCallback(() => {
    if (from && isEditor) {
      returnToPage();
    } else {
      navigate(getSectionListPath(getBuildSectionPath(section), from));
    }
  }, [navigate, from, isEditor, returnToPage, section]);
};

// The query parameter of the "On <page>" chip: "page" when turned on, "all"
// when turned off. Without it, the chip is on when the list was opened from
// the page (?from=).
const ON_PARAM = 'on';
const ON_PAGE = 'page';
const ON_ALL = 'all';

// The query parameters of the lists' search and filters.
const FILTER_PARAMS = ['q', 'folder', 'show', 'type', 'status', 'unpublished'];

/**
 * Returns the list's query string parameters, and a function to set one.
 *
 * Changes replace the current history entry, so typing a search does not add
 * one entry per key. An empty value removes the parameter.
 */
export const useBuildListParams = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const setParam = useCallback(
    (name: string, value: string | null) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value) {
            next.set(name, value);
          } else {
            next.delete(name);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  // Clears the search and every filter. The "On <page>" chip stays as it
  // is: it is on by default when Build was entered from the page.
  const clearParams = useCallback(() => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        FILTER_PARAMS.forEach((name) => next.delete(name));
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  return { searchParams, setParam, clearParams };
};

/**
 * The page Build was entered from, as the "On <page>" chip filters by it.
 */
export interface OnPageFilter {
  entityType: string;
  entityId: string;
  label: string;
  isSelected: boolean;
  setSelected: (selected: boolean) => void;
}

/**
 * Returns the "On <page>" filter, or null when Build has no page to return to.
 *
 * The chip is selected when the list is opened from the page (?from=), and
 * stays as the user sets it (?on=page or ?on=all).
 */
export const useOnPageFilter = (): OnPageFilter | null => {
  const { from, editReturnPath, editReturnLabel } = useWorkspaceReturn();
  const { searchParams, setParam } = useBuildListParams();
  const setSelected = useCallback(
    (selected: boolean) => setParam(ON_PARAM, selected ? ON_PAGE : ON_ALL),
    [setParam],
  );
  const on = searchParams.get(ON_PARAM);
  if (!editReturnPath) {
    return null;
  }
  const [, , entityType, entityId] = editReturnPath.split('?')[0].split('/');
  if (!entityType || !entityId) {
    return null;
  }
  return {
    entityType,
    entityId,
    label: editReturnLabel ?? 'this page',
    isSelected: on === ON_PAGE || (on !== ON_ALL && !!from),
    setSelected,
  };
};

/**
 * Returns the ids of the rows that have been scrolled into view, and a
 * function to give to BuildSectionPage's onRowSeen.
 *
 * Rows stay seen once seen, so what was fetched for them is kept.
 */
export const useSeenRows = () => {
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const markSeen = useCallback((ids: string[]) => {
    setSeen((current) => {
      const added = ids.filter((id) => !current.has(id));
      return added.length ? new Set([...current, ...added]) : current;
    });
  }, []);
  return [seen, markSeen] as const;
};

/**
 * A section's header: its name, one sentence, and its primary action.
 */
export const BuildSectionHeader = ({
  section,
  description,
  action,
  mb = '5',
}: {
  section: BuildSectionId;
  description?: ReactNode;
  action?: ReactNode;
  // The space under it: none in an editor section's header band.
  mb?: '0' | '5';
}) => (
  // The action keeps to the title's line when the sentence wraps.
  <Flex justify="between" align="start" gap="4" mb={mb}>
    <Box minWidth="0">
      <Heading as="h1" size="6" mb={description ? '1' : '0'}>
        {getBuildSection(section)?.label}
      </Heading>
      {description && (
        <Text as="p" size="2" color="gray">
          {description}
        </Text>
      )}
    </Box>
    {action && <Flex flexShrink="0">{action}</Flex>}
  </Flex>
);

/**
 * A section that is its own editor, such as Brand kit or Global CSS: the
 * section's header in a band across the top, as list pages have it, over a
 * body that fills the rest of the page, e.g. an editor beside a preview.
 *
 * The header shows whether the section has unpublished changes.
 */
export const BuildEditorSection = ({
  section,
  description,
  change,
  children,
}: {
  section: BuildSectionId;
  description: ReactNode;
  // The section's unpublished change, if any.
  change?: PendingChange | null;
  children: ReactNode;
}) => (
  <Flex
    direction="column"
    height="100%"
    data-testid={`canvas-build-section-${section}`}
  >
    <Box px="6" pt="6" pb="4" className={styles.editorHeader}>
      <BuildSectionHeader
        section={section}
        description={description}
        mb="0"
        action={
          // On the title's line, whether or not there is a change, so the
          // header keeps its height when a draft appears.
          <Flex align="center" className={styles.editorHeaderAction}>
            <ChangeCell change={change} />
          </Flex>
        }
      />
    </Box>
    <Flex flexGrow="1" minHeight="0" className={styles.editorBody}>
      {children}
    </Flex>
  </Flex>
);

/**
 * A section with nothing to list, or an item page's card with nothing to
 * show: the section's icon, a title, a sentence and, if any, the action that
 * makes the first one.
 *
 * Compact, it is shorter, e.g. in the brand kit's panel. Bare, it has no
 * card and fills its container, centered, e.g. in a preview column.
 */
export const BuildEmptyState = ({
  icon,
  title,
  description,
  action,
  compact = false,
  variant = 'card',
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  variant?: 'card' | 'bare';
}) => (
  <Flex
    direction="column"
    align="center"
    justify="center"
    gap="2"
    className={clsx(styles.empty, {
      [styles.emptyCompact]: compact,
      [styles.emptyBare]: variant === 'bare',
    })}
  >
    {icon && (
      <span className={styles.emptyIcon} aria-hidden="true">
        {icon}
      </span>
    )}
    <Heading as="h2" size="3">
      {title}
    </Heading>
    {description && (
      <Text as="p" size="2" color="gray" className={styles.emptyText}>
        {description}
      </Text>
    )}
    {action && <Flex mt="2">{action}</Flex>}
  </Flex>
);

/**
 * Says that a section's items couldn't be loaded, with "Try again": in place
 * of a list, or of an item page.
 */
export const LoadError = ({
  section,
  message,
  onRetry,
}: {
  // The section that couldn't be loaded: "Couldn't load code components."
  section?: BuildSectionId;
  // What couldn't be loaded, when it isn't a section's items, e.g.
  // "Couldn't load where it's used."
  message?: ReactNode;
  // Loads the items again. Without it, there is no "Try again".
  onRetry?: () => void;
}) => (
  <Callout.Root
    color="red"
    variant="surface"
    size="1"
    role="alert"
    className={styles.loadError}
  >
    <Callout.Icon>
      <ExclamationTriangleIcon />
    </Callout.Icon>
    <Flex align="center" justify="between" gap="4">
      <Callout.Text>
        {message ?? `Couldn't load ${getBuildSectionNoun(section) ?? 'it'}.`}
      </Callout.Text>
      {onRetry && (
        <Button size="1" variant="soft" color="red" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Flex>
  </Callout.Root>
);

// How many rows a loading list shows.
const SKELETON_ROWS = 6;

/**
 * Text that truncates to one line, and shows in full in a tooltip on hover
 * when it is cut off.
 */
export const TruncatedText = ({
  children,
  tooltip,
  note,
  className,
  ...props
}: ComponentProps<typeof Text> & {
  // The full text, when children is not just that text.
  tooltip?: ReactNode;
  // More about it, e.g. a description: the tooltip shows it whether or not
  // the text is cut off.
  note?: ReactNode;
}) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isCutOff, setIsCutOff] = useState(false);
  return (
    <Tooltip
      content={
        <>
          {(isCutOff || !note) && (
            <span className={styles.tooltipLine}>{tooltip ?? children}</span>
          )}
          {note && <span className={styles.tooltipLine}>{note}</span>}
        </>
      }
      delayDuration={400}
      open={isOpen}
      onOpenChange={(open) => {
        const text = ref.current;
        const cutOff = !!text && text.scrollWidth > text.clientWidth;
        setIsCutOff(cutOff);
        setIsOpen(open && (cutOff || !!note));
      }}
    >
      <Text
        ref={ref}
        truncate
        className={clsx(styles.truncate, className)}
        {...props}
      >
        {children}
      </Text>
    </Tooltip>
  );
};

/**
 * A list's search field, in its toolbar: the search is in the query string
 * (?q=), or, given a value, in the caller's state, e.g. for each of the
 * brand kit's tabs. "×" and Escape clear it.
 */
export const BuildSearchField = ({
  label,
  disabled = false,
  value,
  onValueChange,
  className,
}: {
  // Its accessible name, and its placeholder with "…": "Search patterns".
  label: string;
  disabled?: boolean;
  // The search, when the caller keeps it, and the way to change it.
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}) => {
  const { searchParams, setParam } = useBuildListParams();
  const ref = useRef<HTMLInputElement>(null);
  const query = value ?? searchParams.get('q') ?? '';
  const setQuery = (next: string) =>
    onValueChange ? onValueChange(next) : setParam('q', next || null);
  return (
    <TextField.Root
      ref={ref}
      size="2"
      placeholder={`${label}…`}
      aria-label={label}
      value={query}
      disabled={disabled}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        // Escape clears the search, then leaves it to others.
        if (event.key === 'Escape' && query) {
          event.preventDefault();
          setQuery('');
        }
      }}
      className={clsx(styles.search, className)}
    >
      <TextField.Slot>
        <MagnifyingGlassIcon aria-hidden />
      </TextField.Slot>
      {query && (
        <TextField.Slot side="right">
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              ref.current?.focus();
            }}
          >
            <Cross2Icon />
          </IconButton>
        </TextField.Slot>
      )}
    </TextField.Root>
  );
};

/**
 * What a list shows when its search or filters match nothing, in place of
 * its rows: "No patterns match", a hint, and the way out, by default
 * "Clear filters" or "Clear search".
 */
export const NoMatch = ({
  itemNoun,
  hint,
  action,
}: {
  // E.g. "patterns".
  itemNoun: string;
  // Defaults to a hint for the search and filters that are set.
  hint?: string;
  // Defaults to clearing the search and filters.
  action?: { label: string; onClick: () => void };
}) => {
  const { searchParams, clearParams } = useBuildListParams();
  const query = searchParams.get('q') ?? '';
  const hasFilters = FILTER_PARAMS.some(
    (name) => name !== 'q' && searchParams.get(name),
  );
  return (
    <Flex
      direction="column"
      align="center"
      justify="center"
      gap="2"
      className={styles.noMatch}
    >
      <MagnifyingGlassIcon width="20" height="20" aria-hidden="true" />
      <Text size="2" weight="medium">
        No {itemNoun} match
      </Text>
      <Text size="2" color="gray">
        {hint ??
          (hasFilters
            ? `Try ${query ? 'another search or ' : ''}fewer filters.`
            : 'Check the spelling, or try another name.')}
      </Text>
      <Button
        size="1"
        variant="soft"
        color="gray"
        mt="1"
        onClick={action?.onClick ?? clearParams}
      >
        {action?.label ?? (hasFilters ? 'Clear filters' : 'Clear search')}
      </Button>
    </Flex>
  );
};

// Whether the toolbar is disabled, while the list loads: the toolbar's
// fieldset disables its native controls, and toggles read this to look it.
const ToolbarDisabledContext = createContext(false);

// The filter value that filters nothing: a select item can't have an empty
// value.
const ALL = '_all';

/**
 * A toolbar filter: a select whose trigger names the filter, e.g. "Folder:
 * All". Set, it turns the accent color, as a pressed FilterToggle does.
 *
 * With fewer than two options there is nothing to choose: the filter doesn't
 * show, unless it is set, e.g. from a link.
 */
export const FilterSelect = ({
  label,
  value,
  options,
  allLabel,
  onChange,
}: {
  // E.g. "Folder".
  label: string;
  // The chosen value, or null for all.
  value: string | null;
  options: { value: string; label: string }[];
  // The first option, which filters nothing, e.g. "All folders".
  allLabel: string;
  onChange: (value: string | null) => void;
}) => {
  const isDisabled = useContext(ToolbarDisabledContext);
  if (!value && options.length < 2) {
    return null;
  }
  const selected = value
    ? (options.find((option) => option.value === value)?.label ?? value)
    : 'All';
  return (
    <Select.Root
      size="2"
      value={value ?? ALL}
      disabled={isDisabled}
      onValueChange={(next) => onChange(next === ALL ? null : next)}
    >
      <Select.Trigger
        variant={value ? 'soft' : 'surface'}
        color={value ? undefined : 'gray'}
        aria-label={label}
        className={clsx(styles.filterSelect, value && styles.isSet)}
      >
        <Text color={value ? undefined : 'gray'}>{label}:</Text> {selected}
      </Select.Trigger>
      <Select.Content position="popper">
        <Select.Item value={ALL}>{allLabel}</Select.Item>
        {options.length > 0 && <Select.Separator />}
        {options.map((option) => (
          <Select.Item key={option.value} value={option.value}>
            {option.label}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
  );
};

/**
 * A toolbar toggle, e.g. "Unpublished only" or "On <page>": an outlined
 * button, gray when off and tinted with the accent when on, as tall as the
 * selects beside it. Every toggle is this one control. Its icon, if any,
 * stays the same either way, so pressing it moves nothing.
 */
export const FilterToggle = ({
  label,
  isOn,
  onChange,
  icon,
  count,
  testId,
}: {
  label: ReactNode;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  // An icon before the label.
  icon?: ReactNode;
  // Quiet text after the label, e.g. a count.
  count?: ReactNode;
  testId?: string;
}) => {
  const isDisabled = useContext(ToolbarDisabledContext);
  return (
    <Button
      size="2"
      disabled={isDisabled}
      variant="surface"
      color={isOn ? undefined : 'gray'}
      aria-pressed={isOn}
      onClick={() => onChange(!isOn)}
      className={styles.filterToggle}
      data-testid={testId}
    >
      {icon}
      {label}
      {/* A space, so the count is read apart from the label. */}
      {count !== undefined && (
        <>
          {' '}
          <span className={styles.count}>{count}</span>
        </>
      )}
    </Button>
  );
};

/**
 * The "On <page>" chip: narrows the list to the items the page uses. Its
 * count is in a slot of its own, a spinner while counting, so the chip
 * keeps its width.
 */
export const OnPageChip = ({
  filter,
  count,
  isCounting,
}: {
  filter: OnPageFilter;
  count: number;
  isCounting: boolean;
}) => (
  <FilterToggle
    label={
      <TruncatedText className={styles.onPageLabel}>
        On {filter.label}
      </TruncatedText>
    }
    isOn={filter.isSelected}
    onChange={filter.setSelected}
    icon={<FileTextIcon aria-hidden />}
    count={isCounting ? <Spinner size="1" /> : count}
    testId="canvas-build-on-page"
  />
);

export interface BuildSectionColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  // A share of the table's width, e.g. "26%". The table's layout is fixed:
  // columns keep their widths whatever the rows hold, or while they load.
  width: string;
  // Hides the column when the list is narrower than this, in pixels. Only
  // the widths in BuildSection.module.css's container queries work: 760, 820
  // and 860.
  hideBelow?: 760 | 820 | 860;
}

interface BuildSectionPageProps<T> {
  section: BuildSectionId;
  description: ReactNode;
  // The primary action, e.g. "New code component". It shows while the list
  // loads too, and in the empty state when there is nothing to list.
  action?: ReactNode;
  searchLabel: string;
  // The section's filters, after the search field.
  filters?: ReactNode;
  // The rows to show, filtered, and how many there are in all.
  rows: T[];
  total: number;
  // While loading, the table shows skeleton rows in its columns.
  isLoading?: boolean;
  // Set when the items couldn't be loaded: the header stays, without the
  // action, above the error.
  isError?: boolean;
  // Loads the items again, after an error.
  onRetry?: () => void;
  // Whether rows are still being added, e.g. while counting what a page uses.
  // The scroll position is restored once they are all there.
  isSettling?: boolean;
  columns: BuildSectionColumn<T>[];
  getRowId: (row: T) => string;
  getRowLabel: (row: T) => string;
  // The group of a row, e.g. "Content" for content templates. Rows of a group
  // follow each other, under a row that names the group.
  getRowGroup?: (row: T) => string;
  // The item page, and the item's editor (null when it has none). A row with
  // neither opens nothing, and is not focusable.
  getItemPath: (row: T) => string | null;
  getEditorPath: (row: T) => string | null;
  // The icon of the row's "Edit" button, e.g. code for code components.
  editorIcon?: ReactNode;
  // The actions of the row's "⋯" menu. Rows without any have no menu.
  rowActions?: (row: T) => BuildItemAction[];
  // Called with the ids of rows as they scroll into view.
  onRowSeen?: (ids: string[]) => void;
  // What the section lists, in the plural, e.g. "code components": "No code
  // components yet", "No code components match".
  itemNoun: string;
  // Shown when the section has no items: one sentence the header's doesn't
  // say, e.g. how to make the first one.
  empty: ReactNode;
  // The empty state's title and icon, instead of "No <items> yet" and the
  // section's icon.
  emptyTitle?: string;
  emptyIcon?: ReactNode;
  // A last row, e.g. "Not on Services · 8 more · Show all".
  footer?: ReactNode;
}

// The controls in a row that are tab stops in the tab stop row only.
const ROW_CONTROLS = 'a[href], button, input, select, [role="switch"]';

// What a click on these leaves to them, instead of opening the row (or, in
// Editors' library, the folder).
export const INTERACTIVE = 'a, button, input, label, select, [role="menuitem"]';

/**
 * A Build section's list page.
 */
const BuildSectionPage = <T,>({
  section,
  description,
  action,
  searchLabel,
  filters,
  rows,
  total,
  isLoading = false,
  isError = false,
  onRetry,
  isSettling = false,
  columns,
  getRowId,
  getRowLabel,
  getRowGroup,
  getItemPath,
  getEditorPath,
  editorIcon = <Pencil1Icon />,
  rowActions,
  onRowSeen,
  itemNoun,
  empty,
  emptyTitle,
  emptyIcon,
  footer,
}: BuildSectionPageProps<T>) => {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { from } = useWorkspaceReturn();
  const { searchParams } = useBuildListParams();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableSectionElement>(null);
  const rowHintId = useId();
  const sectionLabel = getBuildSection(section)?.label;
  const query = searchParams.get('q') ?? '';
  const isFiltered = FILTER_PARAMS.some((name) => searchParams.get(name));
  const hasFilters = FILTER_PARAMS.some(
    (name) => name !== 'q' && searchParams.get(name),
  );
  const onPage = useOnPageFilter();

  // Remember the list's query string for the breadcrumb.
  useEffect(() => {
    listSearches.set(pathname, withoutFrom(search));
  }, [pathname, search]);

  // Restore the list's scroll position once its rows are all there, and
  // remember it from then on.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || isLoading || isSettling) {
      return;
    }
    scroller.scrollTop = listScrollTops.get(pathname) ?? 0;
    const remember = () => listScrollTops.set(pathname, scroller.scrollTop);
    scroller.addEventListener('scroll', remember, { passive: true });
    return () => scroller.removeEventListener('scroll', remember);
  }, [pathname, isLoading, isSettling]);

  // Tell which rows are in view. The rows are often a new array with the
  // same rows: watch them by id.
  const rowIds = rows.map(getRowId).join('\n');
  useEffect(() => {
    const body = tableRef.current;
    if (!onRowSeen || !body) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      onRowSeen(rowIds ? rowIds.split('\n') : []);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const ids = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => (entry.target as HTMLElement).dataset.rowId ?? '')
          .filter(Boolean);
        if (ids.length) {
          onRowSeen(ids);
        }
      },
      { root: scrollRef.current },
    );
    body
      .querySelectorAll('[data-row-id]')
      .forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [rowIds, onRowSeen]);

  const open = (row: T, toEditor: boolean) => {
    const editorPath = getEditorPath(row);
    const path =
      toEditor && editorPath ? editorPath : (getItemPath(row) ?? editorPath);
    if (path) {
      navigate(withFrom(path, from));
    }
  };
  const handleClick = (event: MouseEvent, row: T) => {
    const target = event.target as HTMLElement;
    // React passes clicks in the row's menu up to the row, though the menu
    // is rendered elsewhere in the document: only the row's own count.
    if (!event.currentTarget.contains(target) || target.closest(INTERACTIVE)) {
      return;
    }
    open(row, event.metaKey || event.ctrlKey);
  };
  // One row is a tab stop, with its buttons: the last one focused, or the
  // first. The arrow keys move between rows.
  const openableIds = rows
    .filter((row) => getEditorPath(row) || getItemPath(row))
    .map(getRowId);
  const tabRowId =
    activeRowId && openableIds.includes(activeRowId)
      ? activeRowId
      : (openableIds[0] ?? null);

  // The controls in a row, e.g. "Edit", "⋯" and switches, are tab stops in
  // the tab stop row only. They are rendered by cells and menus that don't
  // know of rows, so this sets their tabindex after each render.
  useEffect(() => {
    tableRef.current
      ?.querySelectorAll<HTMLElement>('[data-row-id]')
      .forEach((rowElement) => {
        const isTabRow = rowElement.dataset.rowId === tabRowId;
        rowElement
          .querySelectorAll<HTMLElement>(ROW_CONTROLS)
          .forEach((control) =>
            isTabRow
              ? control.removeAttribute('tabindex')
              : control.setAttribute('tabindex', '-1'),
          );
      });
  });

  const handleKeyDown = (event: KeyboardEvent, row: T) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const rowElement = event.currentTarget as HTMLElement;
    const rowElements = [
      ...(tableRef.current?.querySelectorAll<HTMLElement>(
        'tr[data-row-id][tabindex]',
      ) ?? []),
    ];
    const index = rowElements.indexOf(rowElement);
    const focusRow = (next: HTMLElement | undefined) => {
      if (next) {
        event.preventDefault();
        next.focus();
      }
    };
    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        open(row, event.metaKey || event.ctrlKey);
        break;
      case 'ArrowDown':
        focusRow(rowElements[index + 1]);
        break;
      case 'ArrowUp':
        focusRow(rowElements[index - 1]);
        break;
      case 'Home':
        focusRow(rowElements[0]);
        break;
      case 'End':
        focusRow(rowElements.at(-1));
        break;
      case 'F10':
      case 'ContextMenu': {
        if (event.key === 'F10' && !event.shiftKey) {
          break;
        }
        // Opens the row's "⋯" menu as the keyboard does, on its first item.
        const more = rowElement.querySelector<HTMLElement>(
          'button[aria-label^="More for "]',
        );
        if (more) {
          event.preventDefault();
          more.focus();
          more.dispatchEvent(
            new window.KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
            }),
          );
        }
        break;
      }
    }
  };

  // Rows are grouped only when they span two groups or more.
  const groupCounts = new Map<string, number>();
  rows.forEach((row) => {
    const group = getRowGroup?.(row);
    if (group) {
      groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
    }
  });

  const columnHeaders = (
    <Table.Header>
      <Table.Row>
        {columns.map((column) => (
          <Table.ColumnHeaderCell
            key={column.id}
            width={column.width}
            data-hide-below={column.hideBelow}
          >
            {column.header}
          </Table.ColumnHeaderCell>
        ))}
        <Table.ColumnHeaderCell className={styles.actionsCell}>
          <VisuallyHidden>Actions</VisuallyHidden>
        </Table.ColumnHeaderCell>
      </Table.Row>
    </Table.Header>
  );

  // Names the table for screen readers.
  const caption = (
    <VisuallyHidden asChild>
      <caption>{sectionLabel}</caption>
    </VisuallyHidden>
  );

  // The toolbar and the table, or what shows in their place: an error, or
  // the empty state.
  const hasList = !isError && (isLoading || total > 0);

  let body: ReactNode;
  if (isError) {
    body = <LoadError section={section} onRetry={onRetry} />;
  } else if (isLoading) {
    // The table as it will be, with rows of bars: nothing moves when the
    // rows arrive.
    body = (
      <Table.Root
        size="1"
        variant="surface"
        className={clsx(styles.table, styles.fixedTable)}
        aria-busy="true"
      >
        {caption}
        {columnHeaders}
        <Table.Body>
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <Table.Row key={index} className={styles.dataRow} align="center">
              {columns.map((column, columnIndex) => (
                <Table.Cell key={column.id} data-hide-below={column.hideBelow}>
                  {columnIndex === 0 ? (
                    <Flex align="center" gap="2">
                      <Skeleton width="16px" height="16px" />
                      <Flex direction="column" gap="1" flexGrow="1">
                        <Skeleton height="12px" width="45%" />
                        <Skeleton height="12px" width="30%" />
                      </Flex>
                    </Flex>
                  ) : (
                    <Skeleton height="12px" width="60%" />
                  )}
                </Table.Cell>
              ))}
              <Table.Cell className={styles.actionsCell} />
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    );
  } else if (total === 0) {
    body = (
      <BuildEmptyState
        icon={emptyIcon ?? getBuildSection(section)?.icon}
        title={emptyTitle ?? `No ${itemNoun} yet`}
        description={empty}
        action={action}
      />
    );
  } else {
    body = (
      <Table.Root
        size="1"
        variant="surface"
        className={clsx(styles.table, styles.fixedTable)}
      >
        {caption}
        {columnHeaders}
        <Table.Body ref={tableRef}>
          {rows.map((row, index) => {
            const id = getRowId(row);
            const label = getRowLabel(row);
            const editorPath = getEditorPath(row);
            // A row that leads nowhere is not a control.
            const opens = !!(editorPath || getItemPath(row));
            const group = getRowGroup?.(row);
            const isNewGroup =
              !!group &&
              (index === 0 || getRowGroup?.(rows[index - 1]) !== group);
            return (
              <Fragment key={id}>
                {isNewGroup && groupCounts.size > 1 && (
                  <Table.Row className={styles.groupRow}>
                    {/* A header, so the group is announced as one. */}
                    <Table.RowHeaderCell colSpan={columns.length + 1}>
                      <Text size="1" weight="medium">
                        {group}
                        <span className={styles.groupCount}>
                          {' · '}
                          {groupCounts.get(group)}
                        </span>
                      </Text>
                    </Table.RowHeaderCell>
                  </Table.Row>
                )}
                <Table.Row
                  data-row-id={id}
                  tabIndex={opens ? (id === tabRowId ? 0 : -1) : undefined}
                  onFocus={opens ? () => setActiveRowId(id) : undefined}
                  align="center"
                  className={clsx(styles.dataRow, opens && styles.row)}
                  aria-label={label}
                  aria-describedby={opens ? rowHintId : undefined}
                  onClick={
                    opens ? (event) => handleClick(event, row) : undefined
                  }
                  onKeyDown={
                    opens ? (event) => handleKeyDown(event, row) : undefined
                  }
                >
                  {columns.map((column) => (
                    <Table.Cell
                      key={column.id}
                      data-hide-below={column.hideBelow}
                    >
                      {column.cell(row)}
                    </Table.Cell>
                  ))}
                  <Table.Cell className={styles.actionsCell}>
                    <Flex align="center" justify="end" gap="2">
                      {editorPath && (
                        <Button
                          size="1"
                          variant="soft"
                          className={styles.rowEdit}
                          onClick={() => open(row, true)}
                          aria-label={`Edit ${label}`}
                        >
                          {editorIcon}
                          Edit
                        </Button>
                      )}
                      {rowActions && (
                        <ItemActionsMenu
                          trigger="row"
                          label={label}
                          actions={rowActions(row)}
                        />
                      )}
                    </Flex>
                  </Table.Cell>
                </Table.Row>
              </Fragment>
            );
          })}
          {/* Not while rows are still being added: they may match. */}
          {rows.length === 0 && !isSettling && (
            <Table.Row>
              <Table.Cell colSpan={columns.length + 1}>
                {/* The way out names what hides the rows: filters, the
                    search, or else only the "On <page>" chip. */}
                {hasFilters || query ? (
                  <NoMatch itemNoun={itemNoun} />
                ) : (
                  <NoMatch
                    itemNoun={itemNoun}
                    hint={`None are on ${onPage?.label ?? 'this page'}.`}
                    action={{
                      label: `Show all ${total}`,
                      onClick: () => onPage?.setSelected(false),
                    }}
                  />
                )}
              </Table.Cell>
            </Table.Row>
          )}
          {footer && (
            <Table.Row className={styles.footerRow}>
              <Table.Cell colSpan={columns.length + 1}>{footer}</Table.Cell>
            </Table.Row>
          )}
        </Table.Body>
      </Table.Root>
    );
  }

  return (
    <Box
      ref={scrollRef}
      className={styles.page}
      data-testid={`canvas-build-section-${section}`}
    >
      <Box className={styles.content}>
        <BuildSectionHeader
          section={section}
          description={description}
          action={hasList ? action : undefined}
        />
        {hasList && (
          // Disabled while the list loads, in its place.
          <Flex asChild align="center" gap="2" mb="3">
            <fieldset
              disabled={isLoading}
              aria-label="Filters"
              className={styles.toolbar}
            >
              <BuildSearchField label={searchLabel} disabled={isLoading} />
              <ToolbarDisabledContext.Provider value={isLoading}>
                {filters}
              </ToolbarDisabledContext.Provider>
              {/* How many show, when a search or filter hides some; the
                  "On <page>" chip counts its own. Mounted while empty too,
                  so screen readers announce the count as it changes. */}
              <Text
                size="1"
                color="gray"
                role="status"
                className={styles.shown}
              >
                {!isLoading &&
                  isFiltered &&
                  rows.length < total &&
                  `${rows.length} of ${total}`}
              </Text>
            </fieldset>
          </Flex>
        )}
        {body}
        {/* How to use a row, read after its name. */}
        <span id={rowHintId} hidden>
          {rowActions
            ? 'Press Enter to open, or Shift+F10 for more actions.'
            : 'Press Enter to open.'}
        </span>
      </Box>
    </Box>
  );
};

/**
 * A row's name: its icon, the item's name and a badge on the first line, and
 * a second line in gray, e.g. its machine name in monospace. Long names
 * truncate, and show in full on hover.
 */
export const RowName = ({
  icon,
  name,
  qualifier,
  secondary,
  mono = true,
  badge,
  description,
}: {
  // The section's icon, or the item's kind's.
  icon?: ReactNode;
  name: string;
  // Follows the name in regular gray, e.g. the view mode of a content
  // template: "Article · Full content".
  qualifier?: string;
  // The second line, e.g. the machine name.
  secondary?: string;
  // Whether the second line is code, in monospace.
  mono?: boolean;
  // E.g. "Default", after the name.
  badge?: ReactNode;
  // Shown in the name's tooltip, e.g. a page template's description.
  description?: string;
}) => (
  <Flex align="center" gap="2" className={styles.rowName}>
    {icon && (
      <span className={styles.rowIcon} aria-hidden="true">
        {icon}
      </span>
    )}
    <Flex direction="column" minWidth="0">
      <Flex align="center" gap="2" minWidth="0">
        <TruncatedText
          size="2"
          weight="medium"
          tooltip={qualifier ? `${name} · ${qualifier}` : name}
          note={description || undefined}
        >
          {name}
          {qualifier && (
            <Text weight="regular" color="gray">
              {' · '}
              {qualifier}
            </Text>
          )}
        </TruncatedText>
        {badge}
      </Flex>
      {secondary && (
        <TruncatedText
          size="1"
          color="gray"
          className={clsx(mono && styles.mono)}
        >
          {secondary}
        </TruncatedText>
      )}
    </Flex>
  </Flex>
);

/**
 * An empty cell: a gray em dash, with why in a tooltip, and for screen
 * readers.
 */
export const QuietDash = ({ reason }: { reason: string }) => (
  <Tooltip content={reason} delayDuration={400}>
    <Text size="2" color="gray">
      <span aria-hidden="true">—</span>
      <VisuallyHidden>{reason}</VisuallyHidden>
    </Text>
  </Tooltip>
);

/**
 * Whether a template can be used, in a list: "Enabled" in words, as most
 * are, and "Disabled", the exception, as a badge.
 */
export const StatusCell = ({ enabled }: { enabled: boolean }) =>
  enabled ? (
    <Text size="2">Enabled</Text>
  ) : (
    <Badge color="gray" size="1">
      Disabled
    </Badge>
  );

/**
 * Returns the unpublished changes to items of an entity type, by item id.
 *
 * From the list the top bar's review button polls.
 */
export const usePendingChanges = (
  entityType: string,
): Record<string, PendingChange> => {
  const { data: changes } = useGetAllPendingChangesQuery();
  return useMemo(
    () =>
      Object.fromEntries(
        Object.values(changes ?? {})
          .filter((change) => change.entity_type === entityType)
          .map((change) => [String(change.entity_id), change]),
      ),
    [changes, entityType],
  );
};

/**
 * Describes who changed an item and when, e.g. "You · 4m ago".
 */
export const describeChange = (change: PendingChange): string => {
  const isOwn = String(change.owner.id) === String(getCurrentUserId());
  return `${isOwn ? 'You' : change.owner.name} · ${getTimeAgo(change.updated)}`;
};

/**
 * The state of an item's changes: "Draft · You · 4m ago", or "Published".
 */
export const ChangeCell = ({ change }: { change?: PendingChange | null }) =>
  change ? (
    <Flex align="center" gap="2">
      <Badge color="amber" size="1">
        Draft
      </Badge>
      <TruncatedText size="2" color="gray">
        {describeChange(change)}
      </TruncatedText>
    </Flex>
  ) : (
    <Text size="2" color="gray">
      Published
    </Text>
  );

export default BuildSectionPage;
