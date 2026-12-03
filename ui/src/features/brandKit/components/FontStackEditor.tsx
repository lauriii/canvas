import { useEffect, useId, useRef, useState } from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Cross2Icon,
  DragHandleDots2Icon,
  ExclamationTriangleIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import { Flex, IconButton, Text } from '@radix-ui/themes';

import {
  FONT_FAMILY_ERROR,
  isValidFontFamily,
} from '@/features/brandKit/themeTokens';

import type { ReactNode } from 'react';

import styles from './ThemeTokens.module.css';

/**
 * A font family's ordered list of families: drag to reorder, and add from a
 * menu of Brand Kit, system and generic families, each in its own face.
 */

export const FieldError = ({ children }: { children: string }) => (
  <Text size="1" color="red" role="alert" data-field-error>
    {children}
  </Text>
);

export const GENERIC_FAMILIES = [
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
];

/**
 * Common installed families, offered after the Brand Kit's own fonts.
 * ponytail: a fixed list; a font service can feed this later.
 */
const SYSTEM_FAMILIES = [
  'Arial',
  'Helvetica',
  'Verdana',
  'Tahoma',
  'Trebuchet MS',
  'Georgia',
  'Times New Roman',
  'Garamond',
  'Courier New',
];

/**
 * An ordered list of font families. Every declared entry is shown, and one
 * Canvas cannot save must be removed or replaced before the draft saves.
 * Families are dragged, or moved with the keyboard from their handle, to
 * reorder them.
 */
export const FontStackEditor = ({
  label,
  value,
  onChange,
  suggestions = [],
  addon,
  fromTheme = [],
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  /** Uploaded Brand Kit families, offered first when adding a family. */
  suggestions?: string[];
  /** Content at the end of the add row, such as a menu of stacks. */
  addon?: ReactNode;
  /** The theme's families: a name Canvas can't save is the theme's to fix. */
  fromTheme?: string[];
}) => {
  // A family is its own id: adding refuses duplicates, and a theme's
  // duplicate means nothing in a stack, so it is dropped.
  const unique = (list: string[]) => [...new Set(list)];
  const [families, setFamilies] = useState(() => unique(value));
  const serialized = value.join('\n');
  useEffect(() => setFamilies(unique(serialized.split('\n'))), [serialized]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 2 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const update = (next: string[]) => {
    setFamilies(next);
    if (next.length > 0 && next.every(isValidFontFamily)) {
      onChange(next);
    }
  };

  return (
    <Flex direction="column" gap="1">
      <div className={styles.familyList}>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={({ active, over }) => {
            if (over && active.id !== over.id) {
              update(
                arrayMove(
                  families,
                  families.indexOf(String(active.id)),
                  families.indexOf(String(over.id)),
                ),
              );
            }
          }}
        >
          <SortableContext
            items={families}
            strategy={verticalListSortingStrategy}
          >
            <ol className={styles.families} aria-label={`${label} font family`}>
              {families.map((family) => (
                <FamilyRow
                  key={family}
                  family={family}
                  fromTheme={fromTheme.includes(family)}
                  onRemove={() => update(families.filter((f) => f !== family))}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
        <FamilyAdd
          label={label}
          groups={[
            ['Brand Kit fonts', suggestions],
            ['System fonts', SYSTEM_FAMILIES],
            ['Generic families', GENERIC_FAMILIES],
          ]}
          exclude={families}
          onAdd={(family) => update([...families, family])}
          addon={addon}
        />
      </div>
      {families.length === 0 && (
        <FieldError>Add at least one family.</FieldError>
      )}
      {families.length > 0 &&
        !families.some((f) => GENERIC_FAMILIES.includes(f)) && (
          <Text size="1" color="gray">
            End with a generic family, such as sans-serif, as a fallback.
          </Text>
        )}
    </Flex>
  );
};

const FamilyRow = ({
  family,
  fromTheme,
  onRemove,
}: {
  family: string;
  fromTheme: boolean;
  onRemove: () => void;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: family });
  const valid = isValidFontFamily(family);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={styles.family}
      data-invalid={valid ? undefined : fromTheme ? 'theme' : true}
      data-dragging={isDragging ? true : undefined}
    >
      <Flex align="center" gap="1">
        <button
          ref={setActivatorNodeRef}
          type="button"
          className={styles.grip}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${family}`}
        >
          <DragHandleDots2Icon />
        </button>
        {!valid && (
          <ExclamationTriangleIcon
            color={fromTheme ? 'var(--amber-11)' : 'var(--red-9)'}
            aria-hidden
          />
        )}
        <Text
          size="2"
          className={styles.familyName}
          style={{ fontFamily: valid ? family : undefined }}
        >
          {family}
        </Text>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          className={styles.familyRemove}
          aria-label={`Remove ${family}`}
          onClick={onRemove}
        >
          <Cross2Icon />
        </IconButton>
      </Flex>
      {!valid &&
        (fromTheme ? (
          <Text size="1" color="gray">
            From the theme, and browsers can&apos;t read this name. Remove it,
            or ask the theme&apos;s developer to rename it.
          </Text>
        ) : (
          <FieldError>{FONT_FAMILY_ERROR}</FieldError>
        ))}
    </li>
  );
};

/**
 * The add row: a combobox with a menu of families, each in its own face.
 * Enter adds the highlighted family, or the typed name when none matches.
 */
const FamilyAdd = ({
  label,
  groups,
  exclude,
  onAdd,
  addon,
}: {
  label: string;
  groups: [string, string[]][];
  exclude: string[];
  onAdd: (family: string) => void;
  addon?: ReactNode;
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const q = query.trim().toLowerCase();
  // A family listed in two groups shows in the first only.
  const seen = new Set(exclude);
  const shown = groups
    .map(([name, list]): [string, string[]] => [
      name,
      list.filter((f) => {
        const show = !seen.has(f) && f.toLowerCase().includes(q);
        seen.add(f);
        return show;
      }),
    ])
    .filter(([, list]) => list.length > 0);
  const options = shown.flatMap(([, list]) => list);
  const expanded = open && options.length > 0;
  const add = (family: string) => {
    const name = family.trim();
    if (name && !exclude.includes(name)) {
      onAdd(name);
    }
    setQuery('');
    setActive(0);
    setOpen(false);
  };

  return (
    <Popover.Root open={expanded} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        {/* Not a form: it sits inside the add-value form. */}
        <div ref={rowRef} className={styles.familyAdd}>
          <PlusIcon className={styles.familyAddIcon} aria-hidden />
          <input
            className={styles.familyInput}
            placeholder="Add family"
            role="combobox"
            aria-label={`Add a family to ${label}`}
            aria-expanded={expanded}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
            value={query}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add(expanded ? options[active] : query);
                return;
              }
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              setOpen(true);
              const by = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) =>
                Math.max(0, Math.min(options.length - 1, a + by)),
              );
            }}
          />
          {addon}
        </div>
      </Popover.Anchor>
      <Popover.Portal
        container={
          document.querySelector<HTMLElement>('.radix-themes') ?? document.body
        }
      >
        <Popover.Content
          align="start"
          sideOffset={4}
          className={styles.fontMenu}
          style={{ width: 'var(--radix-popover-trigger-width)' }}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (rowRef.current?.contains(e.target as Node)) {
              e.preventDefault();
            }
          }}
        >
          <div role="listbox" id={listId} aria-label="Font families">
            {shown.map(([name, list]) => (
              <div role="group" key={name} aria-label={name}>
                <div className={styles.fontMenuLabel} aria-hidden>
                  {name}
                </div>
                {list.map((family) => {
                  const index = options.indexOf(family);
                  return (
                    <div
                      key={family}
                      id={`${listId}-${index}`}
                      role="option"
                      aria-selected={index === active}
                      className={styles.fontMenuItem}
                      style={{ fontFamily: family }}
                      onPointerEnter={() => setActive(index)}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => add(family)}
                    >
                      {family}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
