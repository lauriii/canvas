import { Fragment, useId, useRef, useState } from 'react';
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

// A quiet button in a row, and a soft gray one in a header and joined to the
// breadcrumb's item.
const TRIGGER_VARIANTS = {
  row: 'ghost',
  header: 'soft',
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
      {/* Hidden from the menu's content, read as the item's description. */}
      <span id={reasonId} hidden>
        {action.reason}
      </span>
    </>
  );
};

// The radio value of choosing none: values are ids, never empty.
const NONE = '';

/**
 * An action that chooses a value: a submenu of the values, the current one
 * checked, with its label before the chevron. "No folder" and the like come
 * first, apart. The submenu is at most 280px wide: a long value ends in "…".
 * Opened with the keyboard, the submenu starts on the current value.
 */
const ChoiceSub = ({ action }: { action: BuildItemAction }) => {
  const choice = action.choice!;
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={clsx(styles.item, styles.sub)}>
        {action.icon}
        {action.label}
        <span className={styles.current} title={choice.label}>
          {choice.label}
        </span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent
        className={styles.subContent}
        onFocus={(event) => {
          // The submenu takes focus only when opened with the keyboard. Its
          // first item is focused next: the current value is, after that.
          if (event.target !== event.currentTarget) {
            return;
          }
          const content = event.currentTarget;
          window.setTimeout(() =>
            content
              .querySelector<HTMLElement>(
                '[role="menuitemradio"][aria-checked="true"]',
              )
              ?.focus(),
          );
        }}
      >
        <DropdownMenu.RadioGroup
          value={choice.value ?? NONE}
          onValueChange={(value) =>
            choice.onChange(value === NONE ? null : value)
          }
        >
          {choice.noneLabel && (
            <>
              <DropdownMenu.RadioItem value={NONE}>
                <span className={styles.choiceLabel}>{choice.noneLabel}</span>
              </DropdownMenu.RadioItem>
              {choice.options.length > 0 && <DropdownMenu.Separator />}
            </>
          )}
          {choice.options.map((option) => (
            <DropdownMenu.RadioItem key={option.value} value={option.value}>
              {/* A long value ends in "…", whole in its title. */}
              <span className={styles.choiceLabel} title={option.label}>
                {option.label}
              </span>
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
  getTrigger,
}: {
  action: BuildItemAction;
  side: 'left' | 'right';
  onEscape: () => void;
  // The menu's "⋯" button, passed to the action's onSelect.
  getTrigger: () => HTMLElement | null;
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
      onSelect={() => action.onSelect?.(getTrigger())}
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
  // Called as the menu opens and closes, e.g. to load what an action's
  // detail says.
  onOpenChange?: (open: boolean) => void;
}

/**
 * A Build item's "⋯" menu: its actions, the same in every place.
 *
 * The actions are grouped (go, manage, danger) with a separator between
 * groups; a lone go or manage action joins the other group. Each has an icon in one column. A count or other detail shows as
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
  onOpenChange,
}: ItemActionsMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isTipOpen, setIsTipOpen] = useState(false);
  // Set when the menu closes, so the tooltip doesn't open as focus comes
  // back to the button; cleared once the pointer moves over the button.
  const isTipSuppressed = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (actions.length === 0 && !disabled) {
    return null;
  }
  const [go, manage, danger] = ACTION_GROUPS.map((group) =>
    actions.filter((action) => action.group === group),
  );
  // A separator never sets off a lone action: it joins the other group.
  const groups = (
    go.length === 1 || manage.length === 1
      ? [[...go, ...manage], danger]
      : [go, manage, danger]
  ).filter((group) => group.length > 0);
  const side = trigger === 'crumb' ? 'right' : 'left';
  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    onOpenChange?.(open);
    setIsTipOpen(false);
    isTipSuppressed.current = !open;
  };

  const button = (
    <DropdownMenu.Trigger disabled={disabled}>
      <IconButton
        ref={triggerRef}
        size={trigger === 'header' ? '2' : '1'}
        variant={TRIGGER_VARIANTS[trigger]}
        color="gray"
        aria-label={`More for ${label}`}
        className={clsx(trigger === 'crumb' && styles.crumbTrigger)}
        data-testid={testId}
        onPointerMove={() => {
          isTipSuppressed.current = false;
        }}
      >
        <DotsHorizontalIcon />
      </IconButton>
    </DropdownMenu.Trigger>
  );

  return (
    <DropdownMenu.Root open={isOpen} onOpenChange={handleOpenChange}>
      {/* A row's or a header's "⋯" says what it is, while its menu is
          closed. */}
      {trigger !== 'crumb' ? (
        <Tooltip
          content="More actions"
          delayDuration={400}
          open={isTipOpen && !isOpen}
          onOpenChange={(open) => {
            if (open && isTipSuppressed.current) {
              isTipSuppressed.current = false;
              return;
            }
            setIsTipOpen(open);
          }}
        >
          {button}
        </Tooltip>
      ) : (
        button
      )}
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
                // Closes as Escape does anywhere else in the menu, so the
                // tooltip stays closed as focus comes back.
                onEscape={() => handleOpenChange(false)}
                getTrigger={() => triggerRef.current}
              />
            ))}
          </Fragment>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
};

export default ItemActionsMenu;
