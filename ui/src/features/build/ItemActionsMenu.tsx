import { Fragment, useId, useState } from 'react';
import clsx from 'clsx';
import { DotsHorizontalIcon, ExternalLinkIcon } from '@radix-ui/react-icons';
import {
  DropdownMenu,
  IconButton,
  Tooltip,
  VisuallyHidden,
} from '@radix-ui/themes';

import { ACTION_GROUPS } from '@/features/build/itemActions';

import type { BuildItemAction } from '@/features/build/itemActions';

import styles from './ItemActionsMenu.module.css';

type Trigger = 'row' | 'header' | 'crumb';

// A quiet button in a row, a bordered one in a header, and a soft gray chip
// joined to the breadcrumb's item.
const TRIGGER_VARIANTS = {
  row: 'ghost',
  header: 'surface',
  crumb: 'soft',
} as const;

/**
 * A disabled action: it can be reached with the keyboard and the pointer,
 * does nothing, and says why in a tooltip.
 */
const UnavailableItem = ({
  action,
  side,
  onEscape,
}: {
  action: BuildItemAction;
  side: 'left' | 'right';
  // Closes the menu: Escape closes the tooltip and the menu at once.
  onEscape: () => void;
}) => {
  const reasonId = useId();
  return (
    <>
      <Tooltip content={action.reason} side={side} onEscapeKeyDown={onEscape}>
        <DropdownMenu.Item
          className={clsx(styles.item, styles.unavailable)}
          aria-disabled="true"
          aria-describedby={reasonId}
          onSelect={(event) => event.preventDefault()}
        >
          {action.icon}
          {action.label}
        </DropdownMenu.Item>
      </Tooltip>
      <VisuallyHidden id={reasonId}>{action.reason}</VisuallyHidden>
    </>
  );
};

/**
 * An action that chooses a value: a submenu of the values, the current one
 * checked, with its label before the chevron.
 */
const ChoiceSub = ({ action }: { action: BuildItemAction }) => {
  const choice = action.choice!;
  const options = [...choice.options].sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={clsx(styles.item, styles.sub)}>
        {action.icon}
        {action.label}
        <span className={styles.current}>{choice.label}</span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent className={styles.subContent}>
        <DropdownMenu.RadioGroup
          value={choice.value ?? ''}
          onValueChange={choice.onChange}
        >
          {options.map((option) => (
            <DropdownMenu.RadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  );
};

const ActionItem = ({
  action,
  side,
  onEscape,
}: {
  action: BuildItemAction;
  side: 'left' | 'right';
  onEscape: () => void;
}) => {
  if (action.choice) {
    return <ChoiceSub action={action} />;
  }
  if (action.disabled) {
    return <UnavailableItem action={action} side={side} onEscape={onEscape} />;
  }
  const detail = action.external ? (
    <>
      <ExternalLinkIcon aria-hidden />
      <VisuallyHidden> (opens in a new tab)</VisuallyHidden>
    </>
  ) : (
    action.detail
  );
  return (
    <DropdownMenu.Item
      className={styles.item}
      color={action.group === 'danger' ? 'red' : undefined}
      onSelect={action.onSelect}
    >
      {action.icon}
      {action.label}
      {detail && <span className={styles.detail}>{detail}</span>}
    </DropdownMenu.Item>
  );
};

interface ItemActionsMenuProps {
  // The item's name, for the button's label: "More for <name>".
  label: string;
  actions: BuildItemAction[];
  // Where the button is: a list row, an item page's header, or the
  // editor's breadcrumb.
  trigger: Trigger;
  // Whether the button is disabled, e.g. while the item loads, so that it
  // holds its place.
  disabled?: boolean;
  testId?: string;
}

/**
 * A Build item's "⋯" menu: its actions, the same in every place.
 *
 * The actions are grouped (go, manage, danger) with a separator between
 * groups. Each has an icon in one column. A count or other detail shows as
 * quiet text on the right. Actions that choose a value, such as Move to
 * folder, open a submenu with the current value checked. A disabled action
 * stays in place and says why in a tooltip, on hover and on keyboard focus.
 * Without actions, there is no button.
 *
 * @see BuildItemAction
 */
const ItemActionsMenu = ({
  label,
  actions,
  trigger,
  disabled = false,
  testId,
}: ItemActionsMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  if (actions.length === 0 && !disabled) {
    return null;
  }
  const groups = ACTION_GROUPS.map((group) =>
    actions.filter((action) => action.group === group),
  ).filter((group) => group.length > 0);
  const side = trigger === 'crumb' ? 'right' : 'left';

  return (
    <DropdownMenu.Root open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenu.Trigger disabled={disabled}>
        <IconButton
          size={trigger === 'header' ? '2' : '1'}
          variant={TRIGGER_VARIANTS[trigger]}
          color="gray"
          aria-label={`More for ${label}`}
          className={clsx(trigger === 'crumb' && styles.crumbTrigger)}
          data-testid={testId}
        >
          <DotsHorizontalIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        size="2"
        align={trigger === 'crumb' ? 'start' : 'end'}
        sideOffset={4}
        className={styles.content}
      >
        {groups.map((group, index) => (
          <Fragment key={group[0].group}>
            {index > 0 && <DropdownMenu.Separator />}
            {group.map((action) => (
              <ActionItem
                key={action.id}
                action={action}
                side={side}
                onEscape={() => setIsOpen(false)}
              />
            ))}
          </Fragment>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
};

export default ItemActionsMenu;
