import { useEffect, useId, useState } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Cross2Icon,
  ExclamationTriangleIcon,
  FontSizeIcon,
  LineHeightIcon,
  PlusIcon,
  StackIcon,
  WidthIcon,
} from '@radix-ui/react-icons';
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

/** Sample text in a font stack or a `font` shorthand. */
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
    <div
      className={styles.specimenLarge}
      style={
        font
          ? { font, fontSize: size ? Math.min(size, 28) : undefined }
          : { fontFamily }
      }
    >
      Aa Bb Cc 123
    </div>
    {/* A type style's large line already shows its family. */}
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
 * An ordered list of font families. Every declared entry is shown, and one
 * Canvas cannot save must be removed or replaced before the draft saves.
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
  const [newFamily, setNewFamily] = useState('');
  const listId = useId();

  const update = (next: string[]) => {
    setFamilies(next);
    if (next.length > 0 && next.every(isValidFontFamily)) {
      onChange(next);
    }
  };
  const move = (index: number, by: number) => {
    const next = [...families];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    update(next);
  };
  const add = () => {
    const family = newFamily.trim();
    if (family && !families.includes(family)) {
      update([...families, family]);
    }
    setNewFamily('');
  };

  return (
    <Flex direction="column" gap="1">
      <div className={styles.familyList}>
        <ol className={styles.families} aria-label={`${label} font stack`}>
          {families.map((family, index) => {
            const valid = isValidFontFamily(family);
            return (
              <li
                key={`${family}-${index}`}
                className={styles.family}
                data-invalid={valid ? undefined : true}
              >
                <Flex align="center" gap="1">
                  {!valid && (
                    <ExclamationTriangleIcon color="var(--red-9)" aria-hidden />
                  )}
                  <Text
                    size="2"
                    className={styles.familyName}
                    style={{ fontFamily: valid ? family : undefined }}
                  >
                    {family}
                  </Text>
                  <span className={styles.familyActions}>
                    <IconButton
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Move ${family} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUpIcon />
                    </IconButton>
                    <IconButton
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Move ${family} down`}
                      disabled={index === families.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDownIcon />
                    </IconButton>
                    <IconButton
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Remove ${family}`}
                      onClick={() =>
                        update(families.filter((_, i) => i !== index))
                      }
                    >
                      <Cross2Icon />
                    </IconButton>
                  </span>
                </Flex>
                {!valid && <FieldError>{FONT_FAMILY_ERROR}</FieldError>}
              </li>
            );
          })}
        </ol>
        <form
          className={styles.familyAdd}
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <PlusIcon className={styles.familyAddIcon} aria-hidden />
          <input
            className={styles.familyInput}
            placeholder="Add family"
            aria-label={`Add a family to ${label}`}
            list={listId}
            value={newFamily}
            onChange={(e) => setNewFamily(e.target.value)}
          />
          {addon}
          <datalist id={listId}>
            {[...suggestions, ...GENERIC_FAMILIES]
              .filter((family) => !families.includes(family))
              .map((family) => (
                <option key={family} value={family} />
              ))}
          </datalist>
        </form>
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

const CUSTOM_WEIGHT = 'custom';

/**
 * Named weights, plus "Custom" for any whole weight from 1 to 1000.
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
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  fonts?: BrandKitFont[] | null;
  family?: string;
}) => {
  const named = FONT_WEIGHTS.some((w) => w.value === value);
  const [custom, setCustom] = useState(!named);
  const [input, setInput] = useState(String(value));
  useEffect(() => setInput(String(value)), [value]);
  const parsed = parseNumberInput(input);
  const valid = parsed !== null && isValidFontWeight(parsed);
  const missing = (weight: number) =>
    hasUploadedWeight(fonts, family, weight) === false;

  return (
    <Flex direction="column" gap="1">
      <Select.Root
        size="1"
        value={custom ? CUSTOM_WEIGHT : String(value)}
        onValueChange={(next) => {
          if (next === CUSTOM_WEIGHT) {
            setCustom(true);
            return;
          }
          setCustom(false);
          onChange(Number(next));
        }}
      >
        {/* The items show each weight as a specimen; the trigger is a label. */}
        <Select.Trigger
          variant="soft"
          color="gray"
          aria-label={`${label} weight`}
        >
          {custom
            ? 'Custom'
            : `${value} ${FONT_WEIGHTS.find((w) => w.value === value)?.label ?? ''}`}
        </Select.Trigger>
        <Select.Content position="popper">
          {FONT_WEIGHTS.map((weight) => (
            <Select.Item key={weight.value} value={String(weight.value)}>
              <span style={{ fontWeight: weight.value, fontFamily: family }}>
                {weight.value} {weight.label}
              </span>
              {missing(weight.value) ? ' (not uploaded)' : ''}
            </Select.Item>
          ))}
          <Select.Separator />
          <Select.Item value={CUSTOM_WEIGHT}>Custom</Select.Item>
        </Select.Content>
      </Select.Root>
      {custom && (
        <TextField.Root
          variant="soft"
          color="gray"
          size="1"
          inputMode="numeric"
          aria-label={`${label} custom weight`}
          aria-invalid={!valid}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            const next = parseNumberInput(e.target.value);
            if (next !== null && isValidFontWeight(next)) {
              onChange(next);
            }
          }}
        />
      )}
      {custom && !valid && (
        <FieldError>Enter a whole number from 1 to 1000.</FieldError>
      )}
      {!custom && missing(value) && (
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
  icon,
  children,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  id?: string;
  step?: number;
  min?: number;
  /** A drag handle inside the field, before the number. */
  icon?: ReactNode;
  /** Content at the end of the field, such as a unit. */
  children?: ReactNode;
}) => {
  const [input, setInput] = useState(String(value));
  useEffect(() => setInput(String(value)), [value]);
  const valid = parseNumberInput(input) !== null;
  const commit = (next: number) => {
    const rounded =
      Math.round(Math.max(min ?? -Infinity, next) * 10_000) / 10_000;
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
          aria-invalid={!valid}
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
            if (next !== null) {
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
      {!valid && <FieldError>Enter a number.</FieldError>}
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
                <Tooltip content="Use a theme font stack">
                  <DropdownMenu.Trigger>
                    <IconButton
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Use a theme font stack for ${token.name}`}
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
        <span className={styles.fieldLabel}>Weight</span>
        <FontWeightEditor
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
