import { InfoCircledIcon } from '@radix-ui/react-icons';
import { Button, Callout, Flex } from '@radix-ui/themes';

import type React from 'react';

/**
 * Asks the user to refresh after a refused save.
 *
 * @param children
 *   The explanation. Defaults to an auto-save conflict.
 */
const ConflictWarning: React.FC<{ children?: React.ReactNode }> = ({
  children,
}) => {
  const handleRefreshClick = () => {
    window.location.reload();
  };
  return (
    <Flex align="center" justify="center" width="100%">
      <Flex maxWidth="400px" width="">
        <Callout.Root color="blue">
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            {children ?? (
              <>
                Your latest change was not saved because the content was
                modified elsewhere since you loaded the page. Please refresh
                your browser to receive the latest changes and continue.
              </>
            )}
          </Callout.Text>
          <Button mt="2" onClick={handleRefreshClick}>
            Refresh
          </Button>
        </Callout.Root>
      </Flex>
    </Flex>
  );
};

export default ConflictWarning;
