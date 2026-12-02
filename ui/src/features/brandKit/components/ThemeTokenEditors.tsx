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
  ChevronDownIcon,
  Cross2Icon,
  DragHandleDots2Icon,
  ExclamationTriangleIcon,
  FontSizeIcon,
  LineHeightIcon,
  PlusIcon,
  StackIcon,
  WidthIcon,
} from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  DropdownMenu,
  Flex,
  IconButton,
  Select,
  Text,
  TextField,
  Tooltip,
} from '@radix-ui/themes';

import ColorPicker from '@/components/ColorPicker';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import {
  convertDimension,
  FONT_FAMILY_ERROR,
  FONT_WEIGHTS,
  hasUploadedWeight,
  isValidFontFamily,
  isValidFontWeight,
  parseNumberInput,
  PX_PER_REM,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';

import type { ReactNode } from 'react';
import type {
  BrandKitColorValue,
  BrandKitFont,
  BrandKitThemeToken,
  ThemeTokenDimension,
  ThemeTokenTypography,
} from '@/types/CodeComponent';

import styles from './ThemeTokens.module.css';

/**
 * Editors for each theme token type, shown in the value's popover.
 *
 * Every editor keeps invalid input in its field with an inline error, and
 * calls `onChange` only with a valid value in stored form, so the previews keep
 * the last valid value and nothing invalid is staged.
 */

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

const FieldError = ({ children }: { children: string }) => (
  <Text size="1" color="red" role="alert">
    {children}
  </Text>
);

/** A labeled field, in the style of the site color form. */
export const Field = ({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) => (
  <Flex direction="column" gap="1" minWidth="0">
    {htmlFor ? (
      <label htmlFor={htmlFor} className={styles.fieldLabel}>
        {label}
      </label>
    ) : (
      <span className={styles.fieldLabel}>{label}</span>
    )}
    {children}
  </Flex>
);

/** Sample text in a font family or a `font` shorthand. */
export const FontSpecimen = ({
  fontFamily,
  font,
  size,
}: {
  fontFamily?: string;
  font?: string;
  /** The style's size in px: the specimen shows up to 28px of it. */
  size?: number;
}) => (
  <div className={styles.specimen} aria-hidden>
    {/* Remounts when the shorthand changes: updating only `font` would reset
        the capped size. */}
    <div
      key={font}
      className={styles.specimenLarge}
      style={
        font
          ? { font, fontSize: size ? Math.min(size, 28) : undefined }
          : { fontFamily }
      }
    >
      Aa Bb Cc 123
    </div>
    {/* A text style's large line already shows its family. */}
    {!font && (
      <div className={styles.specimenSmall} style={{ fontFamily }}>
        The quick brown fox jumps over the lazy dog.
      </div>
    )}
  </div>
);

/** The site color picker. */
export const ColorEditor = ({
  value,
  onChange,
}: {
  value: BrandKitColorValue;
  onChange: (value: BrandKitColorValue) => void;
}) => (
  <ErrorBoundary title="Color picker unavailable" variant="card">
    <ColorPicker value={value} onChange={(next) => onChange(next)} />
  </ErrorBoundary>
);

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
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  /** Uploaded Brand Kit families, offered first when adding a family. */
  suggestions?: string[];
  /** Content at the end of the add row, such as a menu of stacks. */
  addon?: ReactNode;
}) => {
  const [families, setFamilies] = useState(value);
  const serialized = value.join('\n');
  useEffect(() => setFamilies(serialized.split('\n')), [serialized]);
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
          {/* Adding refuses duplicates, so a family is its own id. */}
          <SortableContext
            items={families}
            strategy={verticalListSortingStrategy}
          >
            <ol className={styles.families} aria-label={`${label} font family`}>
              {families.map((family) => (
                <FamilyRow
                  key={family}
                  family={family}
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
  onRemove,
}: {
  family: string;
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
      data-invalid={valid ? undefined : true}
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
        {!valid && <ExclamationTriangleIcon color="var(--red-9)" aria-hidden />}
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
      {!valid && <FieldError>{FONT_FAMILY_ERROR}</FieldError>}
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
  const shown = groups
    .map(([name, list]): [string, string[]] => [
      name,
      [...new Set(list)].filter(
        (f) => !exclude.includes(f) && f.toLowerCase().includes(q),
      ),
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

/**
 * A weight: any whole number from 1 to 1000, stepped by 100 with the arrow
 * keys, with the named weights in a menu.
 *
 * When `family` is an uploaded Brand Kit font, weights without a file are
 * marked, because browsers then imitate them.
 */
export const FontWeightEditor = ({
  label,
  value,
  onChange,
  fonts,
  family,
  id,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  fonts?: BrandKitFont[] | null;
  family?: string;
  id?: string;
}) => {
  const missing = (weight: number) =>
    hasUploadedWeight(fonts, family, weight) === false;
  const name = FONT_WEIGHTS.find((w) => w.value === value)?.label;

  return (
    <Flex direction="column" gap="1">
      <NumberEditor
        id={id}
        label={`${label} weight`}
        value={value}
        onChange={onChange}
        step={100}
        min={1}
        max={1000}
        error={(weight) =>
          isValidFontWeight(weight)
            ? null
            : 'Enter a whole number from 1 to 1000.'
        }
      >
        {name && (
          <Text size="1" className={styles.fieldHint}>
            {name}
          </Text>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              aria-label={`${label} named weights`}
            >
              <ChevronDownIcon />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content size="1" align="end">
            <DropdownMenu.RadioGroup
              value={String(value)}
              onValueChange={(next) => onChange(Number(next))}
            >
              {FONT_WEIGHTS.map((weight) => (
                <DropdownMenu.RadioItem
                  key={weight.value}
                  value={String(weight.value)}
                >
                  <span
                    style={{ fontWeight: weight.value, fontFamily: family }}
                  >
                    {weight.label}
                  </span>
                  <span className={styles.menuHint}>
                    {missing(weight.value) ? 'Not uploaded · ' : ''}
                    {weight.value}
                  </span>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </NumberEditor>
      {missing(value) && (
        <Text size="1" color="gray">
          Not uploaded. Browsers will imitate it.
        </Text>
      )}
    </Flex>
  );
};

/**
 * A number field that also steps: ArrowUp and ArrowDown add or subtract
 * `step` (Shift: ten steps), and dragging the icon left or right scrubs.
 */
export const NumberEditor = ({
  label,
  value,
  onChange,
  id,
  step = 1,
  min,
  max,
  error,
  icon,
  children,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  id?: string;
  step?: number;
  min?: number;
  max?: number;
  /** An error for a number the field cannot take, which is not saved. */
  error?: (value: number) => string | null;
  /** A drag handle inside the field, before the number. */
  icon?: ReactNode;
  /** Content at the end of the field, such as a unit. */
  children?: ReactNode;
}) => {
  const [input, setInput] = useState(String(value));
  // Resync only to a value the field doesn't already say, so "1." stays.
  useEffect(() => {
    setInput((current) =>
      parseNumberInput(current) === value ? current : String(value),
    );
  }, [value]);
  const parsed = parseNumberInput(input);
  const message =
    parsed === null ? 'Enter a number.' : (error?.(parsed) ?? null);
  const commit = (next: number) => {
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next));
    const rounded = Math.round(clamped * 10_000) / 10_000;
    setInput(String(rounded));
    onChange(rounded);
  };
  const scrub = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const start = parseNumberInput(input) ?? value;
    // One step per 2px dragged.
    const move = (event: PointerEvent) =>
      commit(
        start +
          Math.round((event.clientX - startX) / 2) *
            step *
            (event.shiftKey ? 10 : 1),
      );
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  return (
    <Flex direction="column" gap="1">
      <Flex align="center" gap="2">
        <TextField.Root
          variant="soft"
          color="gray"
          id={id}
          size="1"
          inputMode="decimal"
          aria-label={label}
          aria-invalid={message !== null}
          value={input}
          style={{ flexGrow: 1, minWidth: 0 }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            const by = (e.shiftKey ? 10 : 1) * step;
            commit(
              (parseNumberInput(input) ?? value) +
                (e.key === 'ArrowUp' ? by : -by),
            );
          }}
          onChange={(e) => {
            setInput(e.target.value);
            const next = parseNumberInput(e.target.value);
            if (next !== null && !error?.(next)) {
              onChange(next);
            }
          }}
        >
          {icon && (
            <TextField.Slot
              className={styles.scrub}
              onPointerDown={scrub}
              title="Drag to change"
              aria-hidden
            >
              {icon}
            </TextField.Slot>
          )}
          {children && <TextField.Slot side="right">{children}</TextField.Slot>}
        </TextField.Root>
      </Flex>
      {message && <FieldError>{message}</FieldError>}
    </Flex>
  );
};

/** A size as a bar, up to the editor's width. */
export const SizeRuler = ({ px }: { px: number }) => (
  <div className={styles.ruler} aria-hidden>
    <div style={{ width: `min(${px}px, 100%)` }} />
  </div>
);

/** A number and a px or rem unit. Switching the unit converts the number. */
export const DimensionEditor = ({
  label,
  value,
  onChange,
  id,
  min,
  icon,
}: {
  label: string;
  value: ThemeTokenDimension;
  onChange: (value: ThemeTokenDimension) => void;
  id?: string;
  min?: number;
  icon?: ReactNode;
}) => {
  const px = value.unit === 'rem' ? value.value * PX_PER_REM : value.value;
  return (
    <NumberEditor
      id={id}
      label={`${label} value`}
      value={value.value}
      step={value.unit === 'rem' ? 0.125 : 1}
      min={min}
      icon={icon ?? <WidthIcon />}
      onChange={(number) => onChange({ value: number, unit: value.unit })}
    >
      {value.unit === 'rem' && (
        <Text size="1" className={styles.fieldHint} title="At 16px per rem">
          {+px.toFixed(2)}px
        </Text>
      )}
      <Select.Root
        size="1"
        value={value.unit}
        onValueChange={(unit) =>
          onChange(convertDimension(value, unit as ThemeTokenDimension['unit']))
        }
      >
        <Select.Trigger
          variant="ghost"
          color="gray"
          aria-label={`${label} unit`}
          className={styles.unit}
        />
        <Select.Content position="popper">
          <Select.Item value="px">px</Select.Item>
          <Select.Item value="rem">rem</Select.Item>
        </Select.Content>
      </Select.Root>
    </NumberEditor>
  );
};

/**
 * Typography properties. Letter spacing is not shown: core's `font` shorthand
 * does not output it, and the declared value is kept as it is.
 */
export const TypographyEditor = ({
  token,
  value,
  onChange,
  fontStacks,
  fonts,
}: {
  token: BrandKitThemeToken;
  value: ThemeTokenTypography;
  onChange: (value: ThemeTokenTypography) => void;
  fontStacks: BrandKitThemeToken[];
  fonts?: BrandKitFont[] | null;
}) => {
  const set = <K extends keyof ThemeTokenTypography>(
    key: K,
    next: ThemeTokenTypography[K],
  ) => onChange({ ...value, [key]: next });
  const id = useId();

  return (
    <Flex direction="column" gap="3" aria-label={`${token.name} typography`}>
      <FontSpecimen
        font={tokenValueToCss('typography', value) ?? undefined}
        fontFamily={value.fontFamily.join(', ')}
        size={
          value.fontSize.unit === 'rem'
            ? value.fontSize.value * PX_PER_REM
            : value.fontSize.value
        }
      />
      <div className={styles.props}>
        <span className={styles.fieldLabel}>Font</span>
        <FontStackEditor
          label={`${token.name} family`}
          value={value.fontFamily}
          onChange={(families) => set('fontFamily', families)}
          suggestions={[...new Set((fonts ?? []).map((f) => f.family))]}
          addon={
            fontStacks.length > 0 && (
              <DropdownMenu.Root>
                <Tooltip content="Use a theme font family">
                  <DropdownMenu.Trigger>
                    <IconButton
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Use a theme font family for ${token.name}`}
                    >
                      <StackIcon />
                    </IconButton>
                  </DropdownMenu.Trigger>
                </Tooltip>
                <DropdownMenu.Content size="1" align="end">
                  {fontStacks.map((preset) => {
                    const stack = (preset.draft?.value ??
                      preset.value) as string[];
                    return (
                      <DropdownMenu.Item
                        key={preset.path}
                        onSelect={() => set('fontFamily', stack)}
                      >
                        <span style={{ fontFamily: stack.join(', ') }}>
                          {preset.name}
                        </span>
                        <span className={styles.menuHint}>
                          {stack.join(', ')}
                        </span>
                      </DropdownMenu.Item>
                    );
                  })}
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            )
          }
        />
        <label htmlFor={`${id}-size`} className={styles.fieldLabel}>
          Size
        </label>
        <DimensionEditor
          id={`${id}-size`}
          label={`${token.name} size`}
          value={value.fontSize}
          onChange={(size) => set('fontSize', size)}
          min={0}
          icon={<FontSizeIcon />}
        />
        <label htmlFor={`${id}-weight`} className={styles.fieldLabel}>
          Weight
        </label>
        <FontWeightEditor
          id={`${id}-weight`}
          label={token.name}
          value={value.fontWeight}
          onChange={(weight) => set('fontWeight', weight)}
          fonts={fonts}
          family={value.fontFamily[0]}
        />
        <label htmlFor={`${id}-line-height`} className={styles.fieldLabel}>
          Line height
        </label>
        <NumberEditor
          id={`${id}-line-height`}
          label={`${token.name} line height`}
          value={value.lineHeight}
          onChange={(lineHeight) => set('lineHeight', lineHeight)}
          step={0.05}
          min={0}
          icon={<LineHeightIcon />}
        />
      </div>
    </Flex>
  );
};
