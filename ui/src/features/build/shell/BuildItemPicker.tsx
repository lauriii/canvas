import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { CheckIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Button, Flex, Skeleton, Text, TextField } from '@radix-ui/themes';

import type { KeyboardEvent, ReactNode } from 'react';
import type { BuildItem } from '@/features/build/shell/BuildItemCrumbs';

import styles from './BuildItemPicker.module.css';

// How far PageUp and PageDown move.
const PAGE = 8;

interface BuildItemPickerProps<T extends BuildItem> {
  items: T[];
  // The open item: checked, and active when the picker opens.
  currentId?: string;
  // '2' in the breadcrumb's switcher, '3' in "Search Build".
  size: '2' | '3';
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
  // Whether to group the items under their `group`, until a search.
  grouped?: boolean;
  // Shown on the right of each item, e.g. its kind.
  renderMeta?: (item: T) => ReactNode;
  // The most items listed at a time.
  limit?: number;
  // The list's height before it scrolls.
  maxHeight: string;
  // Opens an item. `alt` is set by ⌥Enter and ⌥click.
  onOpen: (item: T, alt: boolean) => void;
}

/**
 * Returns the items that match a search: names that start with it first,
 * then names and machine names that contain it.
 */
const match = <T extends BuildItem>(items: T[], query: string): T[] => {
  const term = query.trim().toLowerCase();
  if (!term) {
    return items;
  }
  return items
    .filter(
      (item) =>
        item.label.toLowerCase().includes(term) ||
        item.id.toLowerCase().includes(term),
    )
    .sort(
      (a, b) =>
        Number(b.label.toLowerCase().startsWith(term)) -
          Number(a.label.toLowerCase().startsWith(term)) ||
        a.label.localeCompare(b.label),
    );
};

/**
 * Returns the items in groups: by `group`, sorted by name, or one group
 * without a header. Items keep their order within a group.
 */
const groupItems = <T extends BuildItem>(
  items: T[],
  grouped: boolean,
): { label: string | null; items: T[] }[] => {
  if (!grouped) {
    return [{ label: null, items }];
  }
  const groups = new Map<string, T[]>();
  items.forEach((item) => {
    const key = item.group ?? '';
    groups.set(key, [...(groups.get(key) ?? []), item]);
  });
  // A single group needs no header.
  if (groups.size < 2) {
    return [{ label: null, items }];
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, groupItems]) => ({ label, items: groupItems }));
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
  const top = option.offsetTop;
  const bottom = top + option.offsetHeight;
  // Room for a group header above the first option of a group.
  const margin = 28;
  if (center) {
    list.scrollTop = top - (list.clientHeight - option.offsetHeight) / 2;
  } else if (top - margin < list.scrollTop) {
    list.scrollTop = Math.max(0, top - margin);
  } else if (bottom + 4 > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom + 4 - list.clientHeight;
  }
};

/**
 * A search field over a list of Build items: the breadcrumb's item switcher
 * and "Search Build ⌘K".
 *
 * A combobox and its listbox: focus stays in the field, and the arrow keys
 * move the active item (wrapping around), Home and End go to the first and
 * last, PageUp and PageDown move by 8. Enter opens the active item, ⌥Enter
 * its other place (see onOpen). Tab leaves the picker: items aren't
 * tabbable. Items show their kind's icon. The open item is checked and
 * active at first, scrolled into view.
 *
 * Without a search, grouped items list under their group, e.g. their folder.
 * A search lists matches flat, names that start with it first, and matches
 * machine names too.
 */
const BuildItemPicker = <T extends BuildItem>({
  items,
  currentId,
  size,
  label,
  placeholder,
  listLabel,
  isLoading = false,
  isError = false,
  errorText,
  onRetry,
  emptyText,
  grouped = false,
  renderMeta,
  limit,
  maxHeight,
  onOpen,
}: BuildItemPickerProps<T>) => {
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-option-${index}`;
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const isSearching = query.trim() !== '';

  const groups = useMemo(() => {
    const matches = match(items, query).slice(0, limit);
    return groupItems(matches, grouped && !isSearching);
  }, [items, query, limit, grouped, isSearching]);
  const options = useMemo(
    () => groups.flatMap((group) => group.items),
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

  let body: ReactNode;
  if (isLoading && items.length === 0) {
    body = (
      <Flex direction="column" gap="1" aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className={styles.skeleton} />
        ))}
      </Flex>
    );
  } else if (isError && items.length === 0) {
    body = (
      <Flex align="center" justify="between" gap="2" className={styles.note}>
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
        {isSearching ? `No matches for “${query.trim()}”.` : emptyText}
      </Text>
    );
  } else {
    let index = -1;
    body = groups.map((group, groupIndex) => {
      const groupOptions = group.items.map((item) => {
        index += 1;
        const optionIndex = index;
        const isActive = optionIndex === active;
        const isCurrent = item.id === currentId;
        const optionLabel =
          group.label !== null && item.groupLabel
            ? item.groupLabel
            : item.label;
        return (
          <div
            key={`${item.path}:${item.id}`}
            id={optionId(optionIndex)}
            data-index={optionIndex}
            role="option"
            aria-selected={isActive}
            aria-current={isCurrent || undefined}
            className={clsx(styles.option, size === '3' && styles.large)}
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
              {optionLabel}
            </Text>
            {renderMeta && (
              <span className={styles.meta}>{renderMeta(item)}</span>
            )}
            {isCurrent && <CheckIcon className={styles.check} aria-hidden />}
          </div>
        );
      });
      return group.label === null ? (
        <Fragment key="">{groupOptions}</Fragment>
      ) : (
        <div
          key={group.label}
          role="group"
          aria-labelledby={`${id}-group-${groupIndex}`}
        >
          <div
            id={`${id}-group-${groupIndex}`}
            role="presentation"
            className={styles.groupLabel}
          >
            {group.label}
          </div>
          {groupOptions}
        </div>
      );
    });
  }

  return (
    <>
      <TextField.Root
        size={size}
        autoFocus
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
        aria-activedescendant={options[active] ? optionId(active) : undefined}
      >
        <TextField.Slot>
          <MagnifyingGlassIcon />
        </TextField.Slot>
      </TextField.Root>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={listLabel}
        className={clsx(styles.list, size === '3' && styles.largeList)}
        style={{ maxHeight }}
      >
        {body}
      </div>
    </>
  );
};

export default BuildItemPicker;
