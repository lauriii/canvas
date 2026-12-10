import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { CheckIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import {
  Button,
  Flex,
  Kbd,
  Separator,
  Skeleton,
  Strong,
  Text,
  TextField,
} from '@radix-ui/themes';

import GroupLabel from '@/features/build/shell/GroupLabel';

import type { KeyboardEvent, ReactNode } from 'react';
import type { BuildItem } from '@/features/build/shell/BuildItemCrumbs';

import styles from './BuildItemPicker.module.css';

// How far PageUp and PageDown move.
const PAGE = 8;

/**
 * A key hint under the list, e.g. "⌥↵ Open overview".
 */
export interface PickerHint {
  // The key or keys, as a Kbd shows them, e.g. "⌥↵".
  keys: string;
  label: string;
  // Whether it acts on the active item: it shows only while there is one.
  needsItem?: boolean;
  // Whether it sits at the bar's end, e.g. "esc Close".
  end?: boolean;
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
  // Without a search, the most items each group lists: its header counts
  // them all.
  groupLimit?: number;
  // The key hints, or a function that gives them for the active item, e.g.
  // without ⌥↵ for an item that has one place to open.
  hints?: PickerHint[] | ((active: T | undefined) => PickerHint[]);
  // The most items listed at a time.
  limit?: number;
  // Opens an item. `alt` is set by ⌥Enter and ⌥click.
  onOpen: (item: T, alt: boolean) => void;
}

interface Match<T> {
  item: T;
  // Where the search is in its name, or -1 when only its machine name has
  // it.
  at: number;
}

/**
 * Returns the items that match a search: names that start with it first,
 * then names and machine names that contain it.
 */
const match = <T extends BuildItem>(items: T[], term: string): Match<T>[] => {
  if (!term) {
    return items.map((item) => ({ item, at: -1 }));
  }
  return items
    .map((item) => ({ item, at: item.label.toLowerCase().indexOf(term) }))
    .filter(({ item, at }) => at >= 0 || item.id.toLowerCase().includes(term))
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
 * Items keep their order within a group.
 */
const groupMatches = <T extends BuildItem>(
  matches: Match<T>[],
  grouped: boolean,
  groupOrder?: string[],
): Group<T>[] => {
  if (!grouped) {
    return [{ label: null, matches, count: matches.length }];
  }
  const groups = new Map<string, Match<T>[]>();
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
 * An item's name, with the part that matches the search in bold.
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
 * move the active item (wrapping around), Home and End go to the first and
 * last, PageUp and PageDown move by 8. Enter opens the active item, ⌥Enter
 * its other place (see onOpen). Items aren't tabbable: the breadcrumb's
 * switcher closes on Tab. Every row is the same: its kind's icon, its name
 * (in bold where it matches the search, with its machine name after it when
 * only that matches), and a check on the open item, which is active at
 * first, scrolled into view. The active row has the accent's fill, as in
 * Build's menus.
 *
 * Grouped items list under their group, e.g. their folder, groups after the
 * first set off by a rule. In the switcher, a search lists matches flat.
 * With a set group order, as in Search Build, a search keeps the groups, in
 * the same order, each with its count, so rows don't jump between groups.
 *
 * The palette, Search Build, is a field over a list of fixed height, so the
 * dialog keeps its size, and a bar of key hints.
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
  groupLimit,
  hints = [],
  limit,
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

  const groups = useMemo(() => {
    const keepsGroups = grouped && (!isSearching || !!groupOrder);
    const all = groupMatches(match(items, term), keepsGroups, groupOrder);
    // Without a search, each group lists its first few; with one, every
    // match, up to the limit for all.
    let room = limit ?? Infinity;
    return all.map((group) => {
      const max = isSearching || !groupLimit ? room : groupLimit;
      const shown = group.matches.slice(0, Math.max(0, max));
      room -= shown.length;
      return { ...group, matches: shown };
    });
  }, [items, term, limit, grouped, groupOrder, groupLimit, isSearching]);
  const options = useMemo(
    () => groups.flatMap((group) => group.matches.map(({ item }) => item)),
    [groups],
  );

  const currentIndex = options.findIndex((item) => item.id === currentId);
  const [active, setActive] = useState(Math.max(0, currentIndex));
  // Until the items load, the open item can't be found: it becomes active
  // once it can be.
  const hasFoundCurrent = useRef(currentIndex >= 0);
  useEffect(() => {
    if (!hasFoundCurrent.current && !isSearching && currentIndex >= 0) {
      hasFoundCurrent.current = true;
      setActive(currentIndex);
      scrollToOption(listRef.current, currentIndex, true);
    }
  }, [currentIndex, isSearching]);
  // On open, the open item shows in the middle of the list.
  useEffect(() => {
    scrollToOption(listRef.current, active, true);
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moveTo = (index: number) => {
    setActive(index);
    scrollToOption(listRef.current, index);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const last = options.length - 1;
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
    } else if (event.key === 'Enter' && options[active]) {
      event.preventDefault();
      onOpen(options[active], event.altKey);
    }
  };

  const hasActive = !!options[active];
  let body: ReactNode;
  if (isLoading && items.length === 0) {
    body = (
      <div aria-busy="true" aria-label="Loading">
        {['60%', '45%', '70%', '50%'].map((width) => (
          <div
            key={width}
            className={clsx(styles.option, styles.skeletonRow)}
            aria-hidden
          >
            <Skeleton className={styles.skeletonIcon} />
            <Skeleton className={styles.skeletonLabel} width={width} />
          </div>
        ))}
      </div>
    );
  } else if (isError && items.length === 0) {
    body = (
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
  } else if (options.length === 0) {
    body = (
      <Text as="p" size="2" color="gray" className={styles.note}>
        {isSearching ? `No results for “${query.trim()}”.` : emptyText}
      </Text>
    );
  } else {
    let index = -1;
    body = groups.map((group, groupIndex) => {
      const groupOptions = group.matches.map(({ item, at }) => {
        index += 1;
        const optionIndex = index;
        const isActive = optionIndex === active;
        const isCurrent = item.id === currentId;
        // Under a group that names it, e.g. its content type, an item
        // shows its short name, unless it was found by its full name.
        const showsShortName =
          group.label !== null && !!item.groupLabel && !isSearching;
        const optionLabel = showsShortName ? item.groupLabel! : item.label;
        const matchedIdOnly = isSearching && at < 0;
        return (
          <div
            key={`${item.path}:${item.id}`}
            id={optionId(optionIndex)}
            data-index={optionIndex}
            role="option"
            aria-selected={isActive}
            aria-current={isCurrent || undefined}
            className={styles.option}
            onMouseMove={() => setActive(optionIndex)}
            // Focus stays in the search field.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => onOpen(item, event.altKey)}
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
              <Text size="1" truncate className={styles.machineName}>
                {item.id}
              </Text>
            )}
            {isCurrent && <CheckIcon className={styles.check} aria-hidden />}
          </div>
        );
      });
      if (group.label === null) {
        return <Fragment key="">{groupOptions}</Fragment>;
      }
      const headerId = `${id}-group-${groupIndex}`;
      return (
        <div
          key={group.label}
          role="group"
          className={styles.group}
          aria-labelledby={headerId}
        >
          <Flex
            align="center"
            justify="between"
            gap="2"
            className={styles.groupLabel}
            role="presentation"
          >
            <GroupLabel id={headerId}>{group.label}</GroupLabel>
            {groupOrder && (
              <Text size="1" className={styles.groupCount} aria-hidden>
                {group.count}
              </Text>
            )}
          </Flex>
          {groupOptions}
        </div>
      );
    });
  }

  const shownHints = (
    typeof hints === 'function' ? hints(options[active]) : hints
  ).filter((hint) => !hint.needsItem || hasActive);

  return (
    <div className={clsx(styles.picker, isPalette && styles.palette)}>
      <TextField.Root
        size={isPalette ? '3' : '2'}
        autoFocus
        className={styles.field}
        placeholder={placeholder}
        aria-label={label}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          if (listRef.current) {
            listRef.current.scrollTop = 0;
          }
        }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={hasActive ? optionId(active) : undefined}
      >
        <TextField.Slot>
          <MagnifyingGlassIcon
            width={isPalette ? 16 : 15}
            height={isPalette ? 16 : 15}
          />
        </TextField.Slot>
      </TextField.Root>
      {isPalette && <Separator size="4" />}
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={listLabel}
        className={styles.list}
      >
        {body}
      </div>
      {shownHints.length > 0 && (
        <>
          {isPalette && <Separator size="4" />}
          <Flex gap="4" wrap="wrap" className={styles.hints}>
            {shownHints.map((hint) => (
              <Text
                key={hint.keys}
                size="1"
                className={clsx(styles.hint, hint.end && styles.hintEnd)}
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

export default BuildItemPicker;
