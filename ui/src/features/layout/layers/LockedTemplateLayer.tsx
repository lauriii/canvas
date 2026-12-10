import { useState } from 'react';
import { LockClosedIcon } from '@radix-ui/react-icons';
import { Flex, Popover, Text } from '@radix-ui/themes';

import ChangeForAllPages from '@/components/ChangeForAllPages';
import SidebarNode from '@/components/sidePanel/SidebarNode';
import useOpenSharedPart from '@/hooks/useOpenSharedPart';

import styles from './LockedTemplateLayer.module.css';

interface LockedTemplateLayerProps {
  // The row, e.g. "Article template".
  title: string;
  // Where it comes from, e.g. "Part of the Article template. Every Article
  // shares this."
  description: string;
  // The drill-down for users who may change the template, e.g. "Edit Article
  // template". Without it, the user is told to ask a site builder.
  // "heading" names the drill-down's reach when not every page, e.g.
  // "Change for every Article".
  edit?: { label: string; to: string; heading?: string };
  'data-testid'?: string;
}

/**
 * A locked Layers row for a part of the page that a template owns.
 *
 * The page can't change it, so the row explains where it comes from. Users
 * who may change the template get a "Change for all pages" link to it (or "Change for every Article": what it reaches), which
 * leads back to the page. Others are told to ask a site builder, without
 * naming a place they can't reach.
 */
const LockedTemplateLayer = ({
  title,
  description,
  edit,
  'data-testid': testId,
}: LockedTemplateLayerProps) => {
  const openSharedPart = useOpenSharedPart();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
      <Popover.Trigger>
        <button
          type="button"
          className={styles.trigger}
          aria-label={`${title} (locked)`}
          data-testid={testId}
        >
          <SidebarNode
            title={title}
            variant="template"
            trailingContent={
              <LockClosedIcon className={styles.lock} aria-hidden />
            }
          />
        </button>
      </Popover.Trigger>
      <Popover.Content size="1" maxWidth="280px" side="right" align="start">
        <Flex direction="column" gap="2">
          <Text as="p" size="1">
            {description}
            {!edit && ' Ask a site builder to change it.'}
          </Text>
          {edit && (
            <ChangeForAllPages
              actionLabel={edit.label}
              heading={edit.heading}
              onAction={() => {
                setIsOpen(false);
                openSharedPart(edit.to);
              }}
            />
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
};

export default LockedTemplateLayer;
