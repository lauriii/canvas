import { Fragment, useId } from 'react';
import clsx from 'clsx';
import { EyeOpenIcon } from '@radix-ui/react-icons';
import { Flex, Select, Text } from '@radix-ui/themes';

import { TruncatedText } from '@/features/build/BuildSectionPage';

import type { ReactNode } from 'react';

import styles from './BuildSection.module.css';

/**
 * The bars over the columns of Build's editor sections (Brand kit, Global
 * CSS): one height, border and background, so columns side by side share
 * their top line.
 *
 * @see BuildEditorSection
 */

/**
 * A 40px bar over a column: what is on its left, then `end` on its right.
 */
export const BuildPaneBar = ({
  children,
  end,
  className,
}: {
  children: ReactNode;
  end?: ReactNode;
  className?: string;
}) => (
  <Flex
    align="center"
    gap="2"
    px="4"
    className={clsx(styles.paneBar, className)}
  >
    {children}
    {end && (
      <Flex align="center" gap="2" ml="auto" flexShrink="0">
        {end}
      </Flex>
    )}
  </Flex>
);

export interface PreviewBarItem {
  value: string;
  label: string;
  // Told apart from items with the same label, e.g. a page's path.
  detail?: string;
  // The group it is listed under, e.g. "Recent pages". Groups show in the
  // order of their first item.
  group?: string;
}

/**
 * "Preview on <page> ▾" over a preview column: what the column previews the
 * section's work on, and the way to pick another.
 *
 * The picker is a soft gray select with an eye, as Edit's preview picker. A
 * long name is cut off and shows in full on hover.
 */
const BuildPreviewBar = ({
  label,
  value,
  items,
  onChange,
  testId,
  end,
  emptyLabel,
}: {
  // E.g. "Preview on".
  label: string;
  value: string;
  items: PreviewBarItem[];
  // Shown in the disabled picker when there is nothing to pick, e.g. "No
  // page", so the bar keeps its shape.
  emptyLabel?: string;
  onChange: (value: string) => void;
  // On the select's trigger.
  testId?: string;
  // On the bar's right, e.g. the viewport picker.
  end?: ReactNode;
}) => {
  const labelId = useId();
  const current = items.find((item) => item.value === value);
  const groups: { name?: string; items: PreviewBarItem[] }[] = [];
  items.forEach((item) => {
    const group = groups.find(({ name }) => name === item.group);
    if (group) {
      group.items.push(item);
    } else {
      groups.push({ name: item.group, items: [item] });
    }
  });
  return (
    <BuildPaneBar end={end}>
      <Text size="1" color="gray" id={labelId} className={styles.noShrink}>
        {label}
      </Text>
      <Select.Root
        size="1"
        value={value}
        onValueChange={onChange}
        disabled={items.length === 0}
      >
        <Select.Trigger
          variant="soft"
          color="gray"
          aria-labelledby={labelId}
          data-testid={testId}
          className={styles.paneBarSelect}
          // With nothing to pick, Radix shows the placeholder: "No page".
          placeholder={emptyLabel}
        >
          {items.length > 0 && (
            <Flex as="span" align="center" gap="1" minWidth="0">
              <EyeOpenIcon aria-hidden />
              <TruncatedText size="1">{current?.label ?? value}</TruncatedText>
            </Flex>
          )}
        </Select.Trigger>
        <Select.Content position="popper" className={styles.paneBarMenu}>
          {groups.map((group, index) => (
            <Fragment key={group.name ?? index}>
              {index > 0 && <Select.Separator />}
              <Select.Group>
                {group.name && <Select.Label>{group.name}</Select.Label>}
                {group.items.map((item) => (
                  <Select.Item key={item.value} value={item.value}>
                    {item.label}
                    {/* Quiet, on the right: titles and details each line
                        up. */}
                    {item.detail && (
                      <span className={styles.paneBarItemDetail}>
                        {item.detail}
                      </span>
                    )}
                  </Select.Item>
                ))}
              </Select.Group>
            </Fragment>
          ))}
        </Select.Content>
      </Select.Root>
    </BuildPaneBar>
  );
};

export default BuildPreviewBar;
