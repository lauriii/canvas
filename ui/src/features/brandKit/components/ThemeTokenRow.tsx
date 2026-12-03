import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  Cross2Icon,
  DotsHorizontalIcon,
  ResetIcon,
} from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  AlertDialog,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import UnifiedMenu from '@/components/UnifiedMenu';
import {
  ReadOnlyValue,
  TokenEditor,
} from '@/features/brandKit/components/ThemeTokenEditors';
import {
  Leading,
  nameStyle,
  pxOf,
  summary,
} from '@/features/brandKit/components/tokenDisplay';
import {
  cssVariableSnippet,
  draftEffectiveValue,
  EDITABLE_TYPES,
  hasValueShape,
  tokenStatus,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';
import {
  useDeleteSiteTokenMutation,
  useGetSiteTokenUsageQuery,
  useStageThemeTokenMutation,
} from '@/services/brandKit';

import type { ReactNode } from 'react';
import type { Measurable } from '@radix-ui/rect';
import type { TokenStatus } from '@/features/brandKit/themeTokens';
import type {
  BrandKitThemeToken,
  ThemeTokenDimension,
  ThemeTokenTypography,
} from '@/types/CodeComponent';

import styles from './ThemeTokens.module.css';

const DEBOUNCE_MS = 400;

export const STATUS_HELP: Record<TokenStatus, string> = {
  Draft: 'Draft: publish it from Review changes.',
  Customized: 'Customized: differs from the theme.',
  Deleted: 'Deleted when you publish from Review changes.',
  New: 'New: added when you publish from Review changes.',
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
  scaleMax,
}: {
  token: BrandKitThemeToken;
  enabled: boolean;
  /** For sizes: the largest in the list, in px, which a full bar shows. */
  scaleMax?: number;
}) => {
  const [stageMutation] = useStageThemeTokenMutation();
  const [deleteSiteToken] = useDeleteSiteTokenMutation();
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = enabled && token.siteDefined;
  const rowRef = useRef<HTMLButtonElement>(null);
  const canEdit =
    enabled &&
    token.editable &&
    EDITABLE_TYPES.includes(token.type) &&
    hasValueShape(token.type, draftEffectiveValue(token));
  const status = tokenStatus(token);
  const deleted = status === 'Deleted';
  // A site-defined value has no default; it is deleted instead.
  const canReset =
    enabled &&
    !token.siteDefined &&
    (token.draft?.value != null || (token.resettable && token.draft === null));

  // Pending edits are debounced per row: a reset cancels them, and closing
  // the editor or the panel saves them.
  const { stage, cancel, flush, isPending } = useDebouncedStage(
    (value: unknown) => stageMutation({ token, value }),
  );
  // Closing the editor stages a pending edit at once, so a publish right
  // after it includes the edit.
  const openEditor = (next: boolean) => {
    if (!next) {
      flush();
    }
    setOpen(next);
  };
  // The latest local edit, until the draft it stages comes back: edits to
  // several fields within the debounce must not undo each other, and the
  // reply to an earlier edit must not undo a pending one.
  const [local, setLocal] = useState<{ value: unknown } | null>(null);
  useEffect(() => {
    if (!isPending()) {
      setLocal(null);
    }
    // Only when the server's value changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token.draft, token.value]);
  const effective = local ? local.value : draftEffectiveValue(token);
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
  // Sizes draw a bar between name and value, against the largest in the list.
  const scale =
    token.type === 'dimension' && scaleMax && effective !== null ? (
      <span className={styles.scale} aria-hidden>
        <span
          style={{
            width: `${Math.max(2, (100 * pxOf(effective as ThemeTokenDimension)) / scaleMax)}%`,
          }}
        />
      </span>
    ) : null;

  return (
    <>
      {/* The row opens the editor; its options are a separate button. */}
      <div
        className={styles.row}
        data-type={token.type}
        data-popover-open={open ? true : undefined}
        data-deleted={deleted || undefined}
        data-testid="canvas-style-guide-row"
        data-token-path={token.path}
      >
        <button
          ref={rowRef}
          type="button"
          className={styles.rowButton}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => openEditor(true)}
        >
          <Leading token={token} value={effective} css={css} />
          <Text
            size="1"
            className={styles.name}
            style={nameStyle(token.type, effective, css)}
          >
            {token.name}
          </Text>
          {scale}
          <Text size="1" className={styles.value}>
            {summary(token.type, effective, css)}
          </Text>
          {status && <span className={styles.visuallyHidden}>{status}</span>}
        </button>
        {/* The status dot and the options share a fixed slot, so dots line
            up whatever the value's width. */}
        <span className={styles.trailing}>
          {status && (
            <Tooltip content={STATUS_HELP[status]}>
              <span
                className={styles.status}
                data-status={status}
                data-testid="canvas-style-guide-status"
                aria-hidden
              />
            </Tooltip>
          )}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <button
                type="button"
                className={styles.dots}
                aria-label={`${token.name} options`}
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
              {canDelete && deleted && (
                <UnifiedMenu.Item
                  onClick={() => stageMutation({ token, value: token.value })}
                >
                  Undo delete
                </UnifiedMenu.Item>
              )}
              {canDelete && !deleted && (
                <UnifiedMenu.Item
                  color="red"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </UnifiedMenu.Item>
              )}
            </UnifiedMenu.Content>
          </DropdownMenu.Root>
        </span>
      </div>

      <AlertDialog.Root open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialog.Content maxWidth="450px">
          <AlertDialog.Title>Delete {token.name}?</AlertDialog.Title>
          <AlertDialog.Description size="2">
            <DeleteImpact token={token} />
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
                  openEditor(false);
                  deleteSiteToken(token.path);
                }}
              >
                Delete
              </Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>

      <Popover.Root open={open} onOpenChange={openEditor}>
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
                  <Text size="2" weight="medium" truncate>
                    {token.name}
                  </Text>
                  {[
                    status,
                    status === 'Draft' && token.overridden
                      ? 'Customized'
                      : null,
                  ]
                    .filter((s): s is NonNullable<typeof status> => !!s)
                    .map((s) => (
                      <Text key={s} size="1" className={styles.headerStatus}>
                        <span className={styles.status} data-status={s} />
                        {s}
                      </Text>
                    ))}
                </Flex>
                <Popover.Close asChild>
                  <IconButton
                    variant="ghost"
                    color="gray"
                    size="1"
                    aria-label="Close"
                  >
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
                {deleted ? (
                  <Button
                    size="1"
                    variant="ghost"
                    color="gray"
                    onClick={() => stageMutation({ token, value: token.value })}
                  >
                    Undo delete
                  </Button>
                ) : (
                  <Button
                    size="1"
                    variant="ghost"
                    color="red"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </Button>
                )}
              </Flex>
            )}
            {canEdit && status && !token.siteDefined && (
              <ThemeDefault token={token} value={effective}>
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

/** What deleting a site-defined value does, and what uses it. */
const DeleteImpact = ({ token }: { token: BrandKitThemeToken }) => {
  const { data } = useGetSiteTokenUsageQuery(token.path);
  const count = data?.count;
  return (
    <>
      {token.isNew
        ? 'It was never published, so it is removed now. '
        : 'It is deleted when you publish from Review changes. '}
      {count === undefined
        ? 'Checking where it is used…'
        : count === 0
          ? 'Nothing uses it.'
          : `${count === 1 ? 'One page, template or pattern uses' : `${count} pages, templates or patterns use`} it, through var(${token.cssVariable}): they lose this value.`}
    </>
  );
};

/** What a changed value returns to, next to the action that does it. */
const ThemeDefault = ({
  token,
  value,
  children,
}: {
  token: BrandKitThemeToken;
  value: unknown;
  children: ReactNode;
}) => {
  const css = tokenValueToCss(token.type, token.declaredValue);
  // A text style's summary leaves out its family: show the theme's when the
  // value's differs, so Reset never looks like it does nothing.
  const declaredFamily = (token.declaredValue as ThemeTokenTypography | null)
    ?.fontFamily;
  const family =
    token.type === 'typography' &&
    declaredFamily &&
    declaredFamily.join() !==
      (value as ThemeTokenTypography | null)?.fontFamily?.join()
      ? ` · ${declaredFamily.join(', ')}`
      : '';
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
        <Text size="1" truncate>
          {summary(token.type, token.declaredValue, css)}
          {family}
        </Text>
      </Flex>
      {children}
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
    flush,
    isPending: () => pending.current !== null,
  };
};

export default ThemeTokenRow;
