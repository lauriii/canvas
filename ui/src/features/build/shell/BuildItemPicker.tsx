import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  ArrowRightIcon,
  CheckIcon,
  ExclamationTriangleIcon,
  MagnifyingGlassIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  Flex,
  Kbd,
  Separator,
  Skeleton,
  Strong,
  Text,
  TextField,
  VisuallyHidden,
} from '@radix-ui/themes';

import GroupLabel from '@/features/build/shell/GroupLabel';

import type { KeyboardEvent, ReactNode } from 'react';
import type { BuildItem } from '@/features/build/shell/BuildItemCrumbs';

import styles from './BuildItemPicker.module.css';

// How far PageUp and PageDown move.
const PAGE = 8;
// How long typing pauses before the number of results is announced.
const ANNOUNCE_DELAY = 500;
// The placeholder rows of a group that is loading.
const PLACEHOLDER_WIDTHS = ['60%', '45%', '70%'];

/**
 * A key hint under the list, e.g. "⌥↵ Open overview".
 */
export interface PickerHint {
  // The key or keys, as a Kbd shows them, e.g. "⌥↵".
  keys: string;
  label: string;
  // Whether it acts on the active row: it shows only while there is one.
  needsItem?: boolean;
  // Whether it sits at the bar's end, e.g. "esc Close".
  end?: boolean;
}

/**
 * Whether a group's items are loading or failed to, e.g. one kind of item in
 * Search Build.
 */
export interface PickerGroupState {
  isLoading: boolean;
  isError: boolean;
  // E.g. "Couldn't load code components."
  errorText: string;
  onRetry: () => void;
}

/**
 * A row that does something other than open an item, e.g. "Show all 12 code
 * components".
 */
export interface PickerAction {
  label: string;
  // What Enter does on it, in the hint bar, e.g. "Show all".
  hint: string;
  onSelect: () => void;
}

interface BuildItemPickerProps<T extends BuildItem> {
  items: T[];
  // The open item: checked, and active when the picker opens.
  currentId?: string;
  // 'switcher' in the breadcrumb's popover, 'palette' in "Search Build".
  variant: 'switcher' | 'palette';
  // The search field's label, e.g. "Search patterns".
  label: string;
  placeholder: string;
  // What the list holds, e.g. "Patterns".
  listLabel: string;
  // Whether all the items are loading, or failed to: the list then says so
  // instead. Grouped lists with a set order say it per group: see
  // `groupStates`.
  isLoading?: boolean;
  isError?: boolean;
  // E.g. "Couldn't load patterns."
  errorText?: string;
  onRetry?: () => void;
  // Shown when there is nothing to list.
  emptyText: string;
  // Whether to group the items under their `group`. Groups are sorted by
  // name, unless `groupOrder` sets their order.
  grouped?: boolean;
  // The groups in the order they list, e.g. the kinds in the navigation's
  // order. Their order is then the same with or without a search, and a
  // search keeps the groups, each with its count of matches.
  groupOrder?: string[];
  // Whether each group of `groupOrder` is loading or failed to, by label. A
  // loading group shows placeholder rows in its place; a failed one, a row
  // that tries again.
  groupStates?: Record<string, PickerGroupState>;
  // Without a search, the most items each group lists.
  groupLimit?: number;
  // The row that ends a group cut short by `groupLimit`, e.g. "Show all 12
  // code components".
  showAll?: (group: string, count: number) => PickerAction;
  // The key hints, or a function that gives them for the active item or
  // action, e.g. without ⌥↵ for an item that has one place to open.
  hints?:
    | PickerHint[]
    | ((active: T | undefined, action?: PickerAction) => PickerHint[]);
  // The most items listed at a time.
  limit?: number;
  // Whether there is a search field. Without one, the list itself takes
  // focus and the keys, e.g. in a switcher of a few items. Defaults to true.
  searchable?: boolean;
  // Opens an item. `alt` is set by ⌥Enter and ⌥click.
  onOpen: (item: T, alt: boolean) => void;
}

/**
 * One row of the list: an item, or an action, e.g. "Show all" or "Try
 * again".
 */
type Entry<T> =
  | {
      type: 'item';
      key: string;
      item: T;
      // Where the search is in its name, or -1.
      at: number;
      // Where the search is in its machine name, or -1.
      atId: number;
    }
  | {
      type: 'action';
      key: string;
      action: PickerAction;
      icon: ReactNode;
      // A failed group's "Try again".
      isError?: boolean;
    };

interface Match<T> {
  item: T;
  at: number;
  atId: number;
}

/**
 * Returns the items that match a search: names that start with it first,
 * then names and machine names that contain it.
 */
const match = <T extends BuildItem>(items: T[], term: string): Match<T>[] => {
  if (!term) {
    return items.map((item) => ({ item, at: -1, atId: -1 }));
  }
  return items
    .map((item) => ({
      item,
      at: item.label.toLowerCase().indexOf(term),
      atId: item.id.toLowerCase().indexOf(term),
    }))
    .filter(({ at, atId }) => at >= 0 || atId >= 0)
    .sort(
      (a, b) =>
        Number(b.at === 0) - Number(a.at === 0) ||
        Number(b.at >= 0) - Number(a.at >= 0) ||
        a.item.label.localeCompare(b.item.label),
    );
};

interface Group<T> {
  label: string | null;
  matches: Match<T>[];
  // How many items it has, or matches, before `groupLimit`.
  count: number;
}

/**
 * Returns the matches in groups: by `group`, or one group without a header.
 * Items keep their order within a group. The groups named in `pending`
 * list even without matches: they are loading, or failed to.
 */
const groupMatches = <T extends BuildItem>(
  matches: Match<T>[],
  grouped: boolean,
  groupOrder?: string[],
  pending: string[] = [],
): Group<T>[] => {
  if (!grouped) {
    return [{ label: null, matches, count: matches.length }];
  }
  const groups = new Map<string, Match<T>[]>(
    pending.map((label) => [label, []]),
  );
  matches.forEach((entry) => {
    const key = entry.item.group ?? '';
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  });
  // A single group of a list that has no set groups needs no header.
  if (groups.size < 2 && !groupOrder) {
    return [{ label: null, matches, count: matches.length }];
  }
  const rank = (label: string) => {
    const index = groupOrder?.indexOf(label) ?? -1;
    return index < 0 ? Infinity : index;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([label, groupMatches]) => ({
      label,
      matches: groupMatches,
      count: groupMatches.length,
    }));
};

/**
 * Scrolls an option into view within its list, and never the page.
 */
const scrollToOption = (
  list: HTMLElement | null,
  index: number,
  center = false,
) => {
  const option = list?.querySelector<HTMLElement>(`[data-index="${index}"]`);
  if (!list || !option) {
    return;
  }
  const bottom = option.offsetTop + option.offsetHeight;
  // The first option of a group shows with its group's header.
  const group = option.parentElement;
  const top =
    group?.getAttribute('role') === 'group' &&
    group.firstChild === option.previousSibling
      ? group.offsetTop
      : option.offsetTop;
  if (center) {
    list.scrollTop = top - (list.clientHeight - option.offsetHeight) / 2;
  } else if (top - 4 < list.scrollTop) {
    list.scrollTop = Math.max(0, top - 4);
  } else if (bottom + 4 > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom + 4 - list.clientHeight;
  }
};

/**
 * A name, with the part that matches the search in bold.
 */
const Highlighted = ({
  label,
  at,
  length,
}: {
  label: string;
  at: number;
  length: number;
}) =>
  at < 0 || length === 0 ? (
    <>{label}</>
  ) : (
    <>
      {label.slice(0, at)}
      <Strong className={styles.match}>{label.slice(at, at + length)}</Strong>
      {label.slice(at + length)}
    </>
  );

/**
 * A search field over a list of Build items: the breadcrumb's item switcher
 * and "Search Build ⌘K".
 *
 * A combobox and its listbox: focus stays in the field, and the arrow keys
 * move the active row (wrapping around), Home and End go to the first and
 * last, PageUp and PageDown move by 8. Enter opens the active item, ⌥Enter
 * its other place (see onOpen). Items aren't tabbable: the breadcrumb's
 * switcher closes on Tab. Every row is the same: its kind's icon, its name
 * (in bold where it matches the search, with its machine name after it when
 * only that matches), and a check on the open item, which is active at
 * first, scrolled into view. The active row has the accent's fill, as in
 * Build's menus, and stays on the same item while more items load.
 *
 * Grouped items list under their group, e.g. their folder, groups after the
 * first set off by a rule. In the switcher, a search lists matches flat.
 * With a set group order, as in Search Build, a search keeps the groups, in
 * the same order, each with its count, so rows don't jump between groups.
 * Each group then says on its own that it is loading (placeholder rows) or
 * failed to (a row that tries again), and a group cut short ends in a row
 * that shows all of it: these rows are options too, reached with the arrow
 * keys.
 *
 * The listbox holds only options and groups: "No results", and the whole
 * list loading or failing, show in its place. A status announces the number
 * of results as a search is typed.
 *
 * The palette, Search Build, is a field over a list of fixed height, so the
 * dialog keeps its size, and a bar of key hints. A hint for the active row
 * keeps its place, dimmed, while there is none, so the bar doesn't come and
 * go.
 *
 * A switcher of a few items has no search field (see `searchable`): the
 * listbox takes focus and the same keys.
 */
const BuildItemPicker = <T extends BuildItem>({
  items,
  currentId,
  variant,
  label,
  placeholder,
  listLabel,
  isLoading = false,
  isError = false,
  errorText,
  onRetry,
  emptyText,
  grouped = false,
  groupOrder,
  groupStates,
  groupLimit,
  showAll,
  hints = [],
  limit,
  searchable = true,
  onOpen,
}: BuildItemPickerProps<T>) => {
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-option-${index}`;
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const isSearching = term !== '';
  const isPalette = variant === 'palette';

  const groupState = (groupLabel: string | null) => {
    const state = groupLabel === null ? undefined : groupStates?.[groupLabel];
    if (state?.isLoading) {
      return 'loading';
    }
    return state?.isError ? 'error' : null;
  };
  const pending = Object.keys(groupStates ?? {}).filter(
    (groupLabel) => groupState(groupLabel) !== null,
  );
  // The groups' labels, as one value the memo can compare.
  const pendingKey = pending.join('\n');

  const groups = useMemo(() => {
    const keepsGroups = grouped && (!isSearching || !!groupOrder);
    const all = groupMatches(
      match(items, term),
      keepsGroups,
      groupOrder,
      keepsGroups && pendingKey ? pendingKey.split('\n') : [],
    );
    // Without a search, each group lists its first few; with one, every
    // match, up to the limit for all.
    let room = limit ?? Infinity;
    return all.map((group) => {
      const max = isSearching || !groupLimit ? room : groupLimit;
      const shown = group.matches.slice(0, Math.max(0, max));
      room -= shown.length;
      return { ...group, matches: shown };
    });
  }, [
    items,
    term,
    limit,
    grouped,
    groupOrder,
    groupLimit,
    isSearching,
    pendingKey,
  ]);

  // Every row, in order: what the arrow keys move through.
  const groupEntries = groups.map((group): Entry<T>[] => {
    const state = groupState(group.label);
    if (state === 'error' && group.label !== null) {
      const { errorText: text, onRetry: retry } = groupStates![group.label];
      return [
        {
          type: 'action',
          key: `retry:${group.label}`,
          action: { label: text, hint: 'Try again', onSelect: retry },
          icon: <ExclamationTriangleIcon />,
          isError: true,
        },
      ];
    }
    const entries: Entry<T>[] = group.matches.map(({ item, at, atId }) => ({
      type: 'item',
      key: `${item.path}:${item.id}`,
      item,
      at,
      atId,
    }));
    if (
      showAll &&
      group.label !== null &&
      !isSearching &&
      state === null &&
      group.count > group.matches.length
    ) {
      entries.push({
        type: 'action',
        key: `all:${group.label}`,
        action: showAll(group.label, group.count),
        icon: <ArrowRightIcon />,
      });
    }
    return entries;
  });
  const entries = groupEntries.flat();
  const itemCount = entries.filter((entry) => entry.type === 'item').length;

  const currentKey = entries.find(
    (entry) => entry.type === 'item' && entry.item.id === currentId,
  )?.key;
  // The active row, by key, so it stays on its item as rows load above it.
  const [activeKey, setActiveKey] = useState<string | undefined>(currentKey);
  const foundIndex = entries.findIndex((entry) => entry.key === activeKey);
  const active = Math.max(0, foundIndex);
  // Until the items load, the open item can't be found: it becomes active
  // once it can be.
  const hasFoundCurrent = useRef(!!currentKey);
  useEffect(() => {
    if (!hasFoundCurrent.current && !isSearching && currentKey) {
      hasFoundCurrent.current = true;
      setActiveKey(currentKey);
      const index = entries.findIndex((entry) => entry.key === currentKey);
      scrollToOption(listRef.current, index, true);
    }
    // `entries` follows `currentKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, isSearching]);
  // On open, the open item shows in the middle of the list. Without one,
  // the list stays at its top, where its first row is active, as rows load.
  useEffect(() => {
    if (currentKey) {
      scrollToOption(listRef.current, active, true);
    }
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moveTo = (index: number) => {
    setActiveKey(entries[index]?.key);
    scrollToOption(listRef.current, index);
  };

  const select = (entry: Entry<T>, alt: boolean) => {
    if (entry.type === 'item') {
      onOpen(entry.item, alt);
    } else {
      entry.action.onSelect();
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const last = entries.length - 1;
    if (last < 0) {
      return;
    }
    const keys: Record<string, () => number> = {
      ArrowDown: () => (active >= last ? 0 : active + 1),
      ArrowUp: () => (active <= 0 ? last : active - 1),
      Home: () => 0,
      End: () => last,
      PageDown: () => Math.min(last, active + PAGE),
      PageUp: () => Math.max(0, active - PAGE),
    };
    if (keys[event.key]) {
      event.preventDefault();
      moveTo(keys[event.key]());
    } else if (event.key === 'Enter' && entries[active]) {
      event.preventDefault();
      select(entries[active], event.altKey);
    }
  };

  // What shows in place of the listbox, if anything.
  let note: ReactNode = null;
  const isWaiting = pending.length > 0 && grouped && !!groupOrder;
  if (isLoading && items.length === 0) {
    note = (
      <div aria-busy="true" aria-label="Loading">
        {PLACEHOLDER_WIDTHS.map((width) => (
          <PlaceholderRow key={width} width={width} />
        ))}
      </div>
    );
  } else if (isError && items.length === 0) {
    note = (
      <Flex direction="column" align="start" gap="2" className={styles.note}>
        <Text size="2" color="gray">
          {errorText}
        </Text>
        {onRetry && (
          <Button size="1" variant="ghost" onClick={onRetry}>
            Try again
          </Button>
        )}
      </Flex>
    );
  } else if (entries.length === 0 && !isWaiting) {
    note = (
      <Text as="p" size="2" color="gray" className={styles.note}>
        {isSearching ? `No results for “${query.trim()}”` : emptyText}
      </Text>
    );
  }

  // Said as a search is typed, once typing pauses.
  const announcement = !isSearching
    ? ''
    : itemCount === 0 && !isWaiting
      ? `No results for “${query.trim()}”`
      : `${itemCount} ${itemCount === 1 ? 'result' : 'results'}`;
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setAnnounced(announcement),
      ANNOUNCE_DELAY,
    );
    return () => window.clearTimeout(timeout);
  }, [announcement]);

  let index = -1;
  const renderEntry = (entry: Entry<T>, group: Group<T>) => {
    index += 1;
    const entryIndex = index;
    const isActive = entryIndex === active;
    const rowProps = {
      id: optionId(entryIndex),
      'data-index': entryIndex,
      role: 'option',
      'aria-selected': isActive,
      onMouseMove: () => setActiveKey(entry.key),
      // Focus stays in the search field.
      onMouseDown: (event: { preventDefault: () => void }) =>
        event.preventDefault(),
      onClick: (event: { altKey: boolean }) => select(entry, event.altKey),
    };
    if (entry.type === 'action') {
      return (
        <div
          key={entry.key}
          {...rowProps}
          className={clsx(
            styles.option,
            styles.actionOption,
            entry.isError && styles.errorOption,
          )}
        >
          <span className={styles.icon} aria-hidden>
            {entry.icon}
          </span>
          <Text size="2" truncate className={styles.label}>
            {entry.action.label}
          </Text>
          {entry.isError && (
            <Text size="2" className={styles.retry}>
              Try again
            </Text>
          )}
        </div>
      );
    }
    const { item, at, atId } = entry;
    const isCurrent = item.id === currentId;
    // Under a group that names it, e.g. its content type, an item shows its
    // short name, unless it was found by its full name.
    const showsShortName =
      group.label !== null && !!item.groupLabel && !isSearching;
    const optionLabel = showsShortName ? item.groupLabel! : item.label;
    const matchedIdOnly = isSearching && at < 0;
    return (
      <div
        key={entry.key}
        {...rowProps}
        aria-current={isCurrent || undefined}
        className={styles.option}
      >
        <span className={styles.icon} aria-hidden>
          {item.icon}
        </span>
        <Text
          size="2"
          truncate
          weight={isCurrent ? 'medium' : undefined}
          className={styles.label}
          title={optionLabel}
        >
          <Highlighted
            label={optionLabel}
            at={showsShortName ? -1 : at}
            length={term.length}
          />
        </Text>
        {matchedIdOnly && (
          <Text
            size="1"
            truncate
            className={styles.machineName}
            title={item.id}
          >
            <Highlighted label={item.id} at={atId} length={term.length} />
          </Text>
        )}
        {isCurrent && <CheckIcon className={styles.check} aria-hidden />}
      </div>
    );
  };

  const activeEntry = entries[active];
  const listbox = (
    <div
      id={listId}
      role="listbox"
      aria-label={listLabel}
      aria-busy={isWaiting || undefined}
      // Without a search field, the list takes focus and the keys.
      {...(!searchable && {
        tabIndex: 0,
        autoFocus: true,
        className: styles.focusList,
        onKeyDown: handleKeyDown,
        'aria-activedescendant': activeEntry ? optionId(active) : undefined,
      })}
    >
      {groups.map((group, groupIndex) => {
        const rows = groupEntries[groupIndex].map((entry) =>
          renderEntry(entry, group),
        );
        if (group.label === null) {
          return <Fragment key="">{rows}</Fragment>;
        }
        const state = groupState(group.label);
        const hasCount = !!groupOrder && state === null;
        return (
          <div
            key={group.label}
            role="group"
            className={styles.group}
            aria-label={
              hasCount ? `${group.label}, ${group.count}` : group.label
            }
            aria-busy={state === 'loading' || undefined}
          >
            <Flex
              align="center"
              justify="between"
              gap="2"
              className={styles.groupLabel}
              aria-hidden
            >
              <GroupLabel>{group.label}</GroupLabel>
              {hasCount && (
                <Text size="1" className={styles.groupCount}>
                  {group.count}
                </Text>
              )}
            </Flex>
            {state === 'loading'
              ? PLACEHOLDER_WIDTHS.map((width) => (
                  <PlaceholderRow key={width} width={width} />
                ))
              : rows}
          </div>
        );
      })}
    </div>
  );

  // A hint for the active row keeps its place, dimmed, while there is none,
  // e.g. with no results, so the picker keeps its height.
  const shownHints = (
    typeof hints === 'function'
      ? hints(
          activeEntry?.type === 'item' ? activeEntry.item : undefined,
          activeEntry?.type === 'action' ? activeEntry.action : undefined,
        )
      : hints
  ).map((hint) => ({ ...hint, isIdle: !!hint.needsItem && !activeEntry }));

  return (
    <div className={clsx(styles.picker, isPalette && styles.palette)}>
      {searchable && (
        <TextField.Root
          size={isPalette ? '3' : '2'}
          autoFocus
          className={styles.field}
          placeholder={placeholder}
          aria-label={label}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveKey(undefined);
            if (listRef.current) {
              listRef.current.scrollTop = 0;
            }
          }}
          onKeyDown={handleKeyDown}
          role="combobox"
          aria-expanded={!note}
          aria-autocomplete="list"
          aria-controls={note ? undefined : listId}
          aria-activedescendant={
            !note && activeEntry ? optionId(active) : undefined
          }
        >
          <TextField.Slot>
            <MagnifyingGlassIcon
              width={isPalette ? 16 : 15}
              height={isPalette ? 16 : 15}
            />
          </TextField.Slot>
        </TextField.Root>
      )}
      {isPalette && <Separator size="4" />}
      <div ref={listRef} className={styles.list}>
        {note ?? listbox}
      </div>
      <VisuallyHidden role="status">{announced}</VisuallyHidden>
      {shownHints.length > 0 && (
        <>
          {isPalette && <Separator size="4" />}
          <Flex gap="4" wrap="wrap" className={styles.hints}>
            {shownHints.map((hint) => (
              <Text
                key={hint.keys}
                size="1"
                aria-hidden={hint.isIdle || undefined}
                className={clsx(
                  styles.hint,
                  hint.end && styles.hintEnd,
                  hint.isIdle && styles.hintIdle,
                )}
              >
                <Kbd size="1">{hint.keys}</Kbd>
                {hint.label}
              </Text>
            ))}
          </Flex>
        </>
      )}
    </div>
  );
};

/**
 * A row shaped as an option, an icon and a name, while items load.
 */
const PlaceholderRow = ({ width }: { width: string }) => (
  <div className={clsx(styles.option, styles.skeletonRow)} aria-hidden>
    <Skeleton className={styles.skeletonIcon} />
    <Skeleton className={styles.skeletonLabel} width={width} />
  </div>
);

export default BuildItemPicker;
