import { cloneElement, isValidElement, useId, useRef } from 'react';
import { Cross2Icon, ExclamationTriangleIcon } from '@radix-ui/react-icons';
import {
  Box,
  Button,
  Callout,
  Flex,
  IconButton,
  Text,
  AlertDialog as ThemedAlertDialog,
  Dialog as ThemedDialog,
} from '@radix-ui/themes';

import DraggableDialogWrapper from '@/components/DraggableDialogWrapper';
import { getFocusReturnTarget, returnFocus } from '@/utils/focusReturn';

import type React from 'react';

import styles from './Dialog.module.css';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string | React.ReactNode;
  modal?: boolean;
  description?: React.ReactNode;
  children?: React.ReactNode;
  // A request that failed, shown in a red callout above the buttons. The
  // confirm button tries again.
  error?: {
    // One sentence, e.g. "Couldn't rename it. Try again." The dialog
    // already names the item: a toast, which doesn't, names it.
    title: string;
    // (optional) What the server said, when people can act on it, e.g. a
    // validation message.
    message?: React.ReactNode;
  };
  headerClose?: boolean;
  // Defaults to DIALOG_WIDTH, never wider than the window.
  width?: string;
  // What takes focus when the dialog closes. Without it, what had focus as
  // it opened takes it back, or the trigger of the menu it was opened from.
  returnFocusTo?: HTMLElement | null;
  footer?: {
    cancelText?: string;
    confirmText?: string;
    onConfirm?: () => void;
    isConfirmDisabled?: boolean;
    hidden?: boolean;
    isConfirmLoading?: boolean;
    isDanger?: boolean;
    onCancel?: () => void;
  };
}

const DialogWrap = ({
  open,
  handleOpenChange,
  children,
  description,
  width,
  isAlert,
  returnFocusTo,
}: any) => {
  // A destructive dialog is an alert dialog: Cancel has focus at first, and
  // a click outside doesn't close it.
  const Parts = isAlert ? ThemedAlertDialog : ThemedDialog;
  // What takes focus back on close, and the row it was in: see
  // getFocusReturnTarget().
  const opener = useRef<{ target: HTMLElement | null; rowId?: string | null }>({
    target: null,
  });
  return (
    <Parts.Root open={open} onOpenChange={handleOpenChange}>
      <Parts.Content
        width={width ?? DIALOG_WIDTH}
        maxWidth={width ?? 'calc(100vw - 32px)'}
        className={styles.dialogContent}
        onOpenAutoFocus={() => {
          // Focus is still where it was: Radix moves it after this.
          const target = getFocusReturnTarget(document.activeElement);
          opener.current = {
            target,
            rowId: target
              ?.closest('[data-row-id]')
              ?.getAttribute('data-row-id'),
          };
        }}
        onCloseAutoFocus={(event: Event) => {
          const { target, rowId } = opener.current;
          opener.current = { target: null };
          if (
            returnFocus(
              returnFocusTo?.isConnected ? returnFocusTo : target,
              rowId,
            )
          ) {
            event.preventDefault();
          }
        }}
        {...(!description && { 'aria-describedby': undefined })}
      >
        {children}
      </Parts.Content>
    </Parts.Root>
  );
};

// Wide enough for a name and a sentence about it on one or two lines.
export const DIALOG_WIDTH = '400px';

const DraggableDialogWrap = ({
  handleOpenChange,
  open,
  description,
  children,
}: any) => (
  <DraggableDialogWrapper
    open={open}
    onOpenChange={handleOpenChange}
    description={description}
  >
    {children}
  </DraggableDialogWrapper>
);

/**
 * Canvas's dialog: a title, an optional description and fields, then Cancel
 * and a confirm button.
 *
 * Cancel is soft gray. The confirm button takes the theme's accent (blue in
 * Edit, violet in Build), or red when `footer.isDanger` is set. A dangerous
 * dialog is an alert dialog. Fields go in DialogField, 12px apart. A failed
 * request shows as a red callout, and the confirm button tries again.
 */
const Dialog = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  error,
  headerClose,
  modal = true,
  width,
  returnFocusTo,
  footer = {
    cancelText: 'Cancel',
    confirmText: 'Confirm',
  },
}: DialogProps) => {
  const handleOpenChange = (isOpen: boolean) => {
    onOpenChange(isOpen);
  };

  const Wrapper = modal ? DialogWrap : DraggableDialogWrap;
  const isAlert = modal && !!footer.isDanger;
  const Parts = isAlert ? ThemedAlertDialog : ThemedDialog;
  const Close = isAlert ? ThemedAlertDialog.Cancel : ThemedDialog.Close;

  return (
    <Wrapper
      open={open}
      handleOpenChange={handleOpenChange}
      description={description}
      width={width}
      isAlert={isAlert}
      returnFocusTo={returnFocusTo}
    >
      {headerClose && (
        <Box className={styles.headerCloseButton}>
          <ThemedDialog.Close>
            <IconButton
              variant="ghost"
              size="1"
              color="gray"
              aria-label="Close"
              onClick={(e) => handleOpenChange(false)}
            >
              <Cross2Icon />
            </IconButton>
          </ThemedDialog.Close>
        </Box>
      )}
      <Parts.Title className={styles.title}>
        <Text size="2" weight="bold">
          {title}
        </Text>
      </Parts.Title>

      <Box className={styles.dialogScrollableInner}>
        {description && (
          <Parts.Description
            size="2"
            mb={children ? '3' : undefined}
            className={styles.prose}
          >
            {description}
          </Parts.Description>
        )}

        {children && (
          <Flex direction="column" gap="3">
            {children}
          </Flex>
        )}

        {error && (
          <Callout.Root size="1" color="red" mt="3" role="alert">
            <Callout.Icon>
              <ExclamationTriangleIcon />
            </Callout.Icon>
            <Callout.Text className={styles.prose}>{error.title}</Callout.Text>
            {error.message && (
              <Callout.Text size="1" className={styles.prose}>
                {error.message}
              </Callout.Text>
            )}
          </Callout.Root>
        )}
      </Box>

      {footer.hidden ? null : (
        <Flex gap="2" justify="end" mt="4">
          <Close>
            <Button
              data-testid="dialog-cancel-button"
              variant="soft"
              color="gray"
              size="1"
              onClick={() => {
                if (footer?.onCancel) {
                  footer.onCancel();
                } else {
                  handleOpenChange(false);
                }
              }}
            >
              {footer.cancelText}
            </Button>
          </Close>
          {footer.onConfirm && (
            <Button
              data-testid="dialog-confirm-button"
              onClick={footer.onConfirm}
              disabled={footer.isConfirmDisabled}
              loading={footer.isConfirmLoading}
              size="1"
              // The theme's accent: blue in Edit, violet in Build.
              color={footer.isDanger ? 'red' : undefined}
            >
              {footer.confirmText}
            </Button>
          )}
        </Flex>
      )}
    </Wrapper>
  );
};

const DialogFieldLabel = ({
  children,
  htmlFor,
}: {
  children: React.ReactNode;
  htmlFor: string;
}) => {
  return (
    <Text
      as="label"
      size="1"
      weight="bold"
      className={styles.fieldLabel}
      htmlFor={htmlFor}
    >
      {children}
    </Text>
  );
};

/**
 * A dialog field: its label 4px above the control, and its validation
 * message, if any, in red under it. Dialog stacks fields 12px apart.
 *
 * An invalid control is marked so (aria-invalid), described by its message,
 * and red.
 *
 * @param optional
 *   Whether to mark the field "(optional)" after its label. It has no
 *   placeholder: the label says what it is.
 */
const DialogField = ({
  label,
  htmlFor,
  optional = false,
  error,
  children,
}: {
  label: React.ReactNode;
  htmlFor: string;
  optional?: boolean;
  error?: React.ReactNode;
  children: React.ReactNode;
}) => {
  const errorId = `${useId()}-error`;
  const control =
    error && isValidElement<Record<string, unknown>>(children)
      ? cloneElement(children, {
          'aria-invalid': true,
          'aria-describedby': errorId,
          color: 'red',
        })
      : children;
  return (
    <Flex direction="column" gap="1">
      <DialogFieldLabel htmlFor={htmlFor}>
        {label}
        {optional && (
          <Text size="1" weight="regular" color="gray">
            {' '}
            (optional)
          </Text>
        )}
      </DialogFieldLabel>
      {control}
      {error && (
        <Text id={errorId} size="1" color="red" className={styles.fieldError}>
          {error}
        </Text>
      )}
    </Flex>
  );
};

export { DialogField, DialogFieldLabel };
export default Dialog;
