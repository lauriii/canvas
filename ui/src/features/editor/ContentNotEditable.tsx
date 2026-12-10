import { useNavigate } from 'react-router';
import { InfoCircledIcon } from '@radix-ui/react-icons';
import { Button, Callout, Flex } from '@radix-ui/themes';

import type React from 'react';

/**
 * Per-content editing: shown when the template of the open entity stopped
 * exposing slots, so the Layout API returns a `no_editable_tree` refusal.
 *
 * @param link
 *   The refusal's `about` link, if the current user may follow it.
 */
const ContentNotEditable: React.FC<{ link?: string }> = ({ link }) => {
  const navigate = useNavigate();
  return (
    <Flex align="center" justify="center" width="100%">
      <Flex maxWidth="400px">
        <Callout.Root color="gray">
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            This content can no longer be edited in Canvas because its template
            no longer exposes any editable areas. Any content already entered is
            preserved and reappears if a slot is exposed again.
          </Callout.Text>
          <Flex gap="2" mt="2">
            <Button onClick={() => navigate('/editor')}>Back to content</Button>
            {link && (
              <Button variant="soft" asChild>
                <a href={link}>Learn more</a>
              </Button>
            )}
          </Flex>
        </Callout.Root>
      </Flex>
    </Flex>
  );
};

export default ContentNotEditable;
