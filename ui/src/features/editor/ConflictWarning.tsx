import { InfoCircledIcon, LockClosedIcon } from '@radix-ui/react-icons';
import { Button, Callout, Flex } from '@radix-ui/themes';

import type React from 'react';

interface ConflictWarningProps {
  message?: string;
}

const ConflictWarning: React.FC<ConflictWarningProps> = ({ message }) => {
  const handleRefreshClick = () => {
    window.location.reload();
  };
  const isExternalEdit = message === undefined;
  return (
    <Flex align="center" justify="center" width="100%">
      <Flex maxWidth="400px" width="">
        <Callout.Root color={isExternalEdit ? 'blue' : 'amber'}>
          <Callout.Icon>
            {isExternalEdit ? <InfoCircledIcon /> : <LockClosedIcon />}
          </Callout.Icon>
          <Callout.Text>
            {isExternalEdit
              ? 'Your latest change was not saved because the content was modified elsewhere since you loaded the page. Please refresh your browser to receive the latest changes and continue.'
              : message}
          </Callout.Text>
          {isExternalEdit && (
            <Button mt="2" onClick={handleRefreshClick}>
              Refresh
            </Button>
          )}
        </Callout.Root>
      </Flex>
    </Flex>
  );
};

export default ConflictWarning;
