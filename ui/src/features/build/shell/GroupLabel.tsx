import clsx from 'clsx';
import { Text } from '@radix-ui/themes';

import type { ComponentPropsWithoutRef } from 'react';

import styles from './GroupLabel.module.css';

/**
 * The label of a group of entries in Build, as a Radix menu labels its
 * groups: sentence case, small, medium weight, quiet gray.
 *
 * Build's navigation and the breadcrumb's item switcher label their groups
 * with it. The caller sets its spacing.
 */
const GroupLabel = ({
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'color'>) => (
  <Text
    as="div"
    size="1"
    weight="medium"
    className={clsx(styles.groupLabel, className)}
    {...props}
  />
);

export default GroupLabel;
