import { InfoCircledIcon } from '@radix-ui/react-icons';
import { IconButton, Popover, Text } from '@radix-ui/themes';

import type { ReactNode } from 'react';

/**
 * An info icon that opens a short explanation on click, so help text stays
 * out of the way until someone asks. Unlike a hover tooltip, it works with
 * touch and the keyboard.
 */
export default function InfoTip({
  label = 'More information',
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          radius="full"
          aria-label={label}
        >
          <InfoCircledIcon />
        </IconButton>
      </Popover.Trigger>
      <Popover.Content size="1" maxWidth="260px">
        <Text as="div" size="1">
          {children}
        </Text>
      </Popover.Content>
    </Popover.Root>
  );
}
