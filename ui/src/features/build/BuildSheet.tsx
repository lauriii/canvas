import { useRef } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Box, Dialog, Flex, IconButton, Tooltip } from '@radix-ui/themes';

import type { ReactNode } from 'react';

import styles from './BuildSection.module.css';

interface BuildSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  // One line under the title, in gray.
  description?: ReactNode;
  // Buttons before Close, e.g. "Overview".
  actions?: ReactNode;
  // A row at the bottom that stays in view, e.g. the sheet's main button.
  footer?: ReactNode;
  // In pixels: 440 by default. The sheet is never wider than the window.
  width?: number;
  // Whether the body has the header's padding. Lists of rows bring their
  // own.
  padded?: boolean;
  // What takes focus when the sheet closes, e.g. the "⋯" button of the menu
  // that opened it: Radix gives it back to the menu item, which is gone.
  // Without it, what had focus as the sheet opened takes it back, e.g. the
  // button that opened it.
  returnFocusTo?: HTMLElement | null;
  testId?: string;
  children: ReactNode;
}

/**
 * A sheet that slides in over the right side of a Build page: a header with
 * the title, a gray line under it and Close, a body that scrolls, and an
 * optional footer. The header and the footer stay in view. Closed, it gives
 * focus back to what opened it: it has no Dialog.Trigger for Radix to do so.
 *
 * @see WhereUsedSheet
 * @see SeeAsEditorsSheet
 */
const BuildSheet = ({
  open,
  onOpenChange,
  title,
  description,
  actions,
  footer,
  width = 440,
  padded = false,
  returnFocusTo,
  testId,
  children,
}: BuildSheetProps) => {
  // What had focus as the sheet opened.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content
        className={styles.sheet}
        style={{ width: `min(${width}px, 100vw)` }}
        data-testid={testId}
        // The sheet itself takes focus, not its Close button, so Close doesn't
        // show its ring and tooltip as the sheet opens.
        onOpenAutoFocus={(event) => {
          // Focus is still where it was: Radix moves it after this.
          opener.current =
            document.activeElement instanceof HTMLElement &&
            document.activeElement !== document.body
              ? document.activeElement
              : null;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusTo?.isConnected
            ? returnFocusTo
            : opener.current;
          // Radix would otherwise focus the trigger it doesn't have: none.
          event.preventDefault();
          if (target?.isConnected) {
            target.focus();
          }
        }}
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <Flex
          align="center"
          justify="between"
          gap="3"
          className={styles.sheetHeader}
        >
          <Box minWidth="0">
            <Dialog.Title size="3" weight="bold" mb="0">
              {title}
            </Dialog.Title>
            {description && (
              <Dialog.Description size="1" color="gray" mt="1">
                {description}
              </Dialog.Description>
            )}
          </Box>
          <Flex align="center" gap="3" flexShrink="0">
            {actions}
            <Tooltip content="Close">
              <Dialog.Close>
                <IconButton
                  size="2"
                  variant="ghost"
                  color="gray"
                  aria-label="Close"
                >
                  <Cross2Icon />
                </IconButton>
              </Dialog.Close>
            </Tooltip>
          </Flex>
        </Flex>
        <div className={clsx(styles.sheetBody, padded && styles.sheetPadded)}>
          {children}
        </div>
        {footer && <div className={styles.sheetFooter}>{footer}</div>}
      </Dialog.Content>
    </Dialog.Root>
  );
};

export default BuildSheet;
