import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  Cross2Icon,
  DotsHorizontalIcon,
  LockClosedIcon,
  ResetIcon,
} from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  AlertDialog,
  Badge,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import UnifiedMenu from '@/components/UnifiedMenu';
import {
  ColorEditor,
  DimensionEditor,
  FontSpecimen,
  FontStackEditor,
  FontWeightEditor,
  NumberEditor,
  SizeRuler,
  TypographyEditor,
} from '@/features/brandKit/components/ThemeTokenEditors';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  cssVariableSnippet,
  draftEffectiveValue,
  EDITABLE_TYPES,
  PX_PER_REM,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';
import {
  useDeleteSiteTokenMutation,
  useGetBrandKitQuery,
  useStageThemeTokenMutation,
} from '@/services/brandKit';

import type { ReactNode } from 'react';
import type { Measurable } from '@radix-ui/rect';
import type {
  BrandKitColorValue,
  BrandKitThemeToken,
  ThemeTokenDimension,
  ThemeTokenTypography,
} from '@/types/CodeComponent';

import styles from './ThemeTokens.module.css';

const DEBOUNCE_MS = 400;

const STATUS_HELP = {
  Draft: 'Draft: publish it from Review changes.',
  Customized: 'Customized: differs from the theme.',
};

/**
 * One theme design value: a row like a site color's, which opens an editor.
 *
 * Edits are drafts, staged after a short pause, and go live when published
 * from Review changes.
 */
const ThemeTokenRow = ({
  token,
  enabled,
}: {
  token: BrandKitThemeToken;
  enabled: boolean;
}) => {
  const [stageMutation] = useStageThemeTokenMutation();
  const [deleteSiteToken] = useDeleteSiteTokenMutation();
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = enabled && token.siteDefined;
  const rowRef = useRef<HTMLDivElement>(null);
  const canEdit =
    enabled && token.editable && EDITABLE_TYPES.includes(token.type);
  const status =
    token.draft !== null ? 'Draft' : token.overridden ? 'Customized' : null;
  // A site-defined value has no default; it is deleted instead.
  const canReset =
    enabled &&
    !token.siteDefined &&
    (token.draft?.value != null || (token.resettable && token.draft === null));

  // The latest local edit, until the draft it stages comes back: edits to
  // several typography fields within the debounce must not undo each other.
  const [local, setLocal] = useState<{ value: unknown } | null>(null);
  useEffect(() => setLocal(null), [token.draft, token.value]);
  const effective = local ? local.value : draftEffectiveValue(token);
  // Pending edits are debounced per row: a reset cancels them, and closing
  // the panel saves them.
  const { stage, cancel } = useDebouncedStage((value: unknown) =>
    stageMutation({ token, value }),
  );
  const change = (value: unknown) => {
    setLocal({ value });
    stage(value);
  };
  const reset = () => {
    cancel();
    setLocal(null);
    stageMutation({ token, value: null });
  };
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    navigator.clipboard
      ?.writeText(cssVariableSnippet(token))
      .then(() => setCopied(true));
  // Closing the editor returns focus to its row, unless a click elsewhere
  // closed it: that click moves focus itself.
  const closedByPointer = useRef(false);
  const css = tokenValueToCss(token.type, effective);

  return (
    <>
      <div
        ref={rowRef}
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={styles.row}
        data-type={token.type}
        data-popover-open={open ? true : undefined}
        data-testid="canvas-style-guide-row"
        data-token-path={token.path}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && [' ', 'Enter'].includes(e.key)) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Leading token={token} value={effective} css={css} />
        <Text
          size="1"
          className={styles.name}
          style={css === null ? undefined : nameStyle(token.type, effective)}
        >
          {token.name}
        </Text>
        {status && (
          <Tooltip content={STATUS_HELP[status]}>
            <span
              className={styles.status}
              data-status={status}
              data-testid="canvas-style-guide-status"
            >
              <span className={styles.visuallyHidden}>{status}</span>
            </span>
          </Tooltip>
        )}
        <Text size="1" className={styles.value}>
          {summary(token.type, effective, css)}
        </Text>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <button
              className={styles.dots}
              aria-label={`${token.name} options`}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <DotsHorizontalIcon />
            </button>
          </DropdownMenu.Trigger>
          <UnifiedMenu.Content menuType="dropdown">
            {canReset && (
              <UnifiedMenu.Item onClick={reset}>
                Reset to default
              </UnifiedMenu.Item>
            )}
            <UnifiedMenu.Item onClick={copy}>
              Copy CSS variable
            </UnifiedMenu.Item>
            {canDelete && (
              <UnifiedMenu.Item
                color="red"
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </UnifiedMenu.Item>
            )}
          </UnifiedMenu.Content>
        </DropdownMenu.Root>
      </div>

      <AlertDialog.Root open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialog.Content maxWidth="450px">
          <AlertDialog.Title>Delete {token.name}?</AlertDialog.Title>
          <AlertDialog.Description size="2">
            This changes your live site now. Anything that uses{' '}
            <code>var({token.cssVariable})</code> loses its value, and its draft
            is deleted too.
          </AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                Cancel
              </Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button
                color="red"
                onClick={() => {
                  cancel();
                  setOpen(false);
                  deleteSiteToken(token.path);
                }}
              >
                Delete
              </Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>

      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Anchor virtualRef={rowRef as React.RefObject<Measurable>} />
        <Popover.Portal
          container={
            document.querySelector<HTMLElement>('.radix-themes') ??
            document.body
          }
        >
          <Popover.Content
            side="right"
            align="start"
            sideOffset={16}
            collisionPadding={8}
            className={styles.popover}
            data-testid="canvas-theme-token-popover"
            aria-label={token.name}
            onOpenAutoFocus={() => {
              closedByPointer.current = false;
            }}
            onPointerDownOutside={() => {
              closedByPointer.current = true;
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (!closedByPointer.current) {
                rowRef.current?.focus();
              }
            }}
          >
            <Flex direction="column" gap="1" className={styles.popoverHeader}>
              <Flex justify="between" align="center" gap="2">
                <Flex align="center" gap="2" minWidth="0">
                  <Text size="2" weight="bold" truncate>
                    {token.name}
                  </Text>
                  {status && (
                    <Badge
                      size="1"
                      color={status === 'Draft' ? 'amber' : 'blue'}
                    >
                      {status}
                    </Badge>
                  )}
                </Flex>
                <Popover.Close asChild>
                  <IconButton variant="ghost" size="1" aria-label="Close">
                    <Cross2Icon />
                  </IconButton>
                </Popover.Close>
              </Flex>
              <Flex align="center" gap="1">
                <Text size="1" className={styles.variable}>
                  {token.cssVariable}
                </Text>
                <Tooltip content={copied ? 'Copied' : 'Copy CSS variable'}>
                  <IconButton
                    variant="ghost"
                    size="1"
                    color={copied ? 'green' : 'gray'}
                    aria-label="Copy CSS variable"
                    onClick={copy}
                  >
                    {copied ? <CheckIcon /> : <CopyIcon />}
                  </IconButton>
                </Tooltip>
                <span role="status" className={styles.visuallyHidden}>
                  {copied ? 'Copied' : ''}
                </span>
              </Flex>
              {token.description && (
                <Text size="1" color="gray">
                  {token.description}
                </Text>
              )}
            </Flex>

            <div className={styles.popoverBody}>
              {canEdit && effective !== null ? (
                <TokenEditor
                  token={token}
                  value={effective}
                  onChange={change}
                />
              ) : (
                <ReadOnlyValue token={token} enabled={enabled} css={css} />
              )}
            </div>

            {canDelete && (
              <Flex
                justify="between"
                align="center"
                className={styles.popoverFooter}
              >
                <Text size="1" color="gray">
                  Added in the Brand Kit
                </Text>
                <Button
                  size="1"
                  variant="ghost"
                  color="red"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </Button>
              </Flex>
            )}
            {canEdit && status && !token.siteDefined && (
              <ThemeDefault token={token}>
                {canReset && (
                  <Button
                    size="1"
                    variant="ghost"
                    color="gray"
                    aria-label="Reset to default"
                    onClick={reset}
                  >
                    <ResetIcon />
                    Reset
                  </Button>
                )}
              </ThemeDefault>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
};

const pxOf = (d: ThemeTokenDimension) =>
  d.unit === 'rem' ? d.value * PX_PER_REM : d.value;

/** Font values show their name in their own font, as a specimen. */
export const nameStyle = (type: string, value: unknown) => {
  if (type === 'fontFamily') {
    return { fontFamily: (value as string[]).join(', ') };
  }
  if (type === 'typography') {
    const t = value as ThemeTokenTypography;
    return { fontFamily: t.fontFamily.join(', '), fontWeight: t.fontWeight };
  }
  if (type === 'fontWeight') {
    return { fontWeight: value as number };
  }
  return undefined;
};

/** The value at the end of the row: typography leaves out its family. */
export const summary = (type: string, value: unknown, css: string | null) => {
  if (css === null) {
    return 'No value';
  }
  if (type === 'color') {
    return css.toUpperCase();
  }
  if (type === 'typography') {
    const t = value as ThemeTokenTypography;
    return `${t.fontWeight} · ${tokenValueToCss('dimension', t.fontSize)}/${t.lineHeight}`;
  }
  return css;
};

/** A 16px visual per type, in the place of the site color swatch. */
export const Leading = ({
  token,
  value,
  css,
}: {
  token: BrandKitThemeToken;
  value: unknown;
  css: string | null;
}) => {
  if (css === null || !EDITABLE_TYPES.includes(token.type)) {
    return (
      <span className={styles.glyph}>
        <LockClosedIcon color="var(--gray-9)" />
      </span>
    );
  }
  switch (token.type) {
    case 'color':
      return <span className={styles.swatch} style={{ background: css }} />;
    case 'fontFamily':
      return (
        <span className={styles.glyph} style={{ fontFamily: css }} aria-hidden>
          Aa
        </span>
      );
    case 'fontWeight':
      return (
        <span className={styles.glyph} style={{ fontWeight: css }} aria-hidden>
          Aa
        </span>
      );
    case 'typography': {
      const t = value as ThemeTokenTypography;
      return (
        <span
          className={styles.glyph}
          style={{
            fontFamily: t.fontFamily.join(', '),
            fontWeight: t.fontWeight,
          }}
          aria-hidden
        >
          Aa
        </span>
      );
    }
    case 'dimension': {
      const px = pxOf(value as ThemeTokenDimension);
      // A square-root scale keeps steps of a wide scale apart: 8px, 24px and
      // 48px get 6, 10 and 14 of 16px. ponytail: capped at 64px.
      const width = Math.max(2, Math.min(16, 2 * Math.sqrt(px)));
      return (
        <span className={styles.bar} aria-hidden>
          <span className={styles.barFill} style={{ width }} />
        </span>
      );
    }
    default:
      return (
        <span className={styles.glyph} aria-hidden>
          #
        </span>
      );
  }
};

/** What a changed value returns to, next to the action that does it. */
const ThemeDefault = ({
  token,
  children,
}: {
  token: BrandKitThemeToken;
  children: ReactNode;
}) => {
  const css = tokenValueToCss(token.type, token.declaredValue);
  return (
    <Flex
      align="center"
      justify="between"
      gap="2"
      className={styles.popoverFooter}
    >
      <Flex align="center" gap="2" minWidth="0">
        <Text size="1" color="gray" className={styles.noShrink}>
          Theme default
        </Text>
        <Leading token={token} value={token.declaredValue} css={css} />
        <Text size="1" truncate>
          {summary(token.type, token.declaredValue, css)}
        </Text>
      </Flex>
      {children}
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
          ruler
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

const ReadOnlyValue = ({
  token,
  enabled,
  css,
}: {
  token: BrandKitThemeToken;
  enabled: boolean;
  css: string | null;
}) => {
  const note = !enabled
    ? 'Turn on theme values to change this.'
    : (token.reason ??
      (EDITABLE_TYPES.includes(token.type)
        ? null
        : "Can't be edited in this version of Canvas."));
  const value = draftEffectiveValue(token);
  return (
    <Flex direction="column" gap="2">
      {css && token.type === 'fontFamily' && <FontSpecimen fontFamily={css} />}
      {css && token.type === 'typography' && (
        <FontSpecimen
          font={css}
          fontFamily={(value as ThemeTokenTypography).fontFamily.join(', ')}
          size={pxOf((value as ThemeTokenTypography).fontSize)}
        />
      )}
      {css && token.type === 'dimension' && (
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

/**
 * Debounces staging, so typing and dragging do not stage every value.
 *
 * A pending edit is staged when the row unmounts, so closing the panel never
 * loses it, and `cancel()` drops it, so it cannot overwrite a reset.
 */
const useDebouncedStage = <T,>(onChange: (value: T) => void) => {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef<{ value: T } | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next) {
      latest.current(next.value);
    }
  }, []);
  useEffect(() => flush, [flush]);
  return {
    stage: (value: T) => {
      pending.current = { value };
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, DEBOUNCE_MS);
    },
    cancel: () => {
      clearTimeout(timer.current);
      pending.current = null;
    },
  };
};

export default ThemeTokenRow;
