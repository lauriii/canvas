import { LockClosedIcon } from '@radix-ui/react-icons';
import { Button, Flex, Popover, Text } from '@radix-ui/themes';

import SidebarNode from '@/components/sidePanel/SidebarNode';
import useOpenSharedPart, {
  CHANGE_FOR_ALL_PAGES,
} from '@/hooks/useOpenSharedPart';

import styles from './LockedTemplateLayer.module.css';

interface LockedTemplateLayerProps {
  // The row, e.g. "Article template".
  title: string;
  // Where it comes from, e.g. "This comes from the Article template, which
  // every Article shares."
  description: string;
  // The drill-down for users who may change the template, e.g. "Edit Article
  // template". Without it, the user is told to ask a site builder.
  edit?: { label: string; to: string };
  'data-testid'?: string;
}

/**
 * A locked Layers row for a part of the page that a template owns.
 *
 * The page can't change it, so the row explains where it comes from. Users
 * who may change the template get a "Change for all pages" link to it, which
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

  return (
    <Popover.Root>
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
            <Flex direction="column" gap="1" align="start">
              <Text size="1" color="gray" weight="medium">
                {CHANGE_FOR_ALL_PAGES}
              </Text>
              <Popover.Close>
                <Button
                  size="1"
                  variant="soft"
                  onClick={() => openSharedPart(edit.to)}
                >
                  {edit.label}
                </Button>
              </Popover.Close>
            </Flex>
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
};

export default LockedTemplateLayer;
