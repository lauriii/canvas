import { useId } from 'react';
import { Button, Flex, Text } from '@radix-ui/themes';

import { CHANGE_FOR_ALL_PAGES } from '@/hooks/useOpenSharedPart';

interface ChangeForAllPagesProps {
  // What the button does, e.g. "Edit Article template". No ellipsis: it opens
  // the shared part, not a dialog.
  actionLabel: string;
  onAction: () => void;
  className?: string;
}

/**
 * A way from Edit to a part every page shares, in a panel or a popover: a
 * quiet "Change for all pages" heading over a soft button, e.g. "Edit brand
 * kit".
 *
 * Menus say the same with a group label over an item.
 *
 * @see useOpenSharedPart()
 */
const ChangeForAllPages = ({
  actionLabel,
  onAction,
  className,
}: ChangeForAllPagesProps) => {
  const headingId = useId();
  return (
    <Flex
      direction="column"
      gap="1"
      align="start"
      role="group"
      aria-labelledby={headingId}
      className={className}
    >
      <Text id={headingId} size="1" color="gray" weight="medium">
        {CHANGE_FOR_ALL_PAGES}
      </Text>
      <Button size="1" variant="soft" onClick={onAction}>
        {actionLabel}
      </Button>
    </Flex>
  );
};

export default ChangeForAllPages;
