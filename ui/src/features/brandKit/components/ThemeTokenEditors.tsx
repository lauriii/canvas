import { useEffect, useId, useState } from 'react';
import {
  ChevronDownIcon,
  FontSizeIcon,
  LineHeightIcon,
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
  FieldError,
  FontStackEditor,
} from '@/features/brandKit/components/FontStackEditor';
import { pxOf, summary } from '@/features/brandKit/components/tokenDisplay';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  convertDimension,
  draftEffectiveValue,
  EDITABLE_TYPES,
  FONT_WEIGHTS,
  hasUploadedWeight,
  hasValueShape,
  isValidFontWeight,
  parseNumberInput,
  PX_PER_REM,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';
import { useGetBrandKitQuery } from '@/services/brandKit';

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
              {/* A weight off the list is shown, and checked, first. */}
              {!name && (
                <DropdownMenu.RadioItem value={String(value)}>
                  <span style={{ fontWeight: value, fontFamily: family }}>
                    Custom
                  </span>
                  <span className={styles.menuHint}>{value}</span>
                </DropdownMenu.RadioItem>
              )}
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
    // Shown with its error, like a typed number, but not saved.
    if (!error?.(rounded)) {
      onChange(rounded);
    }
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
          fromTheme={
            (token.declaredValue as ThemeTokenTypography | null)?.fontFamily
          }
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
                    const stack = draftEffectiveValue(preset) as string[];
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

export const TokenEditor = ({
  token,
  value,
  onChange,
}: {
  token: BrandKitThemeToken;
  value: unknown;
  onChange: (value: unknown) => void;
}) => {
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const fonts = brandKit?.fonts;
  const uploadedFamilies = [...new Set((fonts ?? []).map((f) => f.family))];
  switch (token.type) {
    case 'color':
      return (
        <ColorEditor value={value as BrandKitColorValue} onChange={onChange} />
      );
    case 'fontFamily':
      return (
        <>
          <FontSpecimen fontFamily={(value as string[]).join(', ')} />
          <FontStackEditor
            label={token.name}
            value={value as string[]}
            fromTheme={(token.declaredValue as string[] | null) ?? []}
            onChange={onChange}
            suggestions={uploadedFamilies}
          />
        </>
      );
    case 'fontWeight':
      return (
        <FontWeightEditor
          label={token.name}
          value={value as number}
          onChange={onChange}
        />
      );
    case 'dimension':
      return (
        <DimensionEditor
          label={token.name}
          value={value as ThemeTokenDimension}
          onChange={onChange}
        />
      );
    case 'number':
      return (
        <NumberEditor
          label={token.name}
          value={value as number}
          onChange={onChange}
        />
      );
    case 'typography':
      return (
        <TypographyEditor
          token={token}
          value={value as ThemeTokenTypography}
          onChange={onChange}
          fontStacks={(brandKit?.themeTokens ?? []).filter(
            (t) =>
              t.type === 'fontFamily' &&
              t.provider !== null &&
              t.path !== token.path,
          )}
          fonts={fonts}
        />
      );
    default:
      return null;
  }
};

export const ReadOnlyValue = ({
  token,
  enabled,
  css,
}: {
  token: BrandKitThemeToken;
  enabled: boolean;
  css: string | null;
}) => {
  const note = !enabled
    ? 'Turn on design values to change this.'
    : (token.reason ??
      (EDITABLE_TYPES.includes(token.type)
        ? null
        : "Can't be edited in this version of Canvas."));
  const value = draftEffectiveValue(token);
  // Specimens need the type's shape.
  const shaped = !!css && hasValueShape(token.type, value);
  return (
    <Flex direction="column" gap="2">
      {css && token.type === 'fontFamily' && <FontSpecimen fontFamily={css} />}
      {shaped && token.type === 'typography' && (
        <FontSpecimen
          font={css}
          fontFamily={(value as ThemeTokenTypography).fontFamily.join(', ')}
          size={pxOf((value as ThemeTokenTypography).fontSize)}
        />
      )}
      {shaped && token.type === 'dimension' && (
        <SizeRuler px={pxOf(value as ThemeTokenDimension)} />
      )}
      <div className={styles.readOnly}>
        {token.type === 'color' && css && (
          <span className={styles.swatch} style={{ background: css }} />
        )}
        <Text size="1" data-testid="canvas-style-guide-value">
          {summary(token.type, value, css)}
        </Text>
      </div>
      {note && (
        <Text size="1" color="gray">
          {note}
        </Text>
      )}
    </Flex>
  );
};
