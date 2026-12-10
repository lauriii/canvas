import * as React from 'react';
import { clsx } from 'clsx';
import { Link } from 'react-router';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  BoxModelIcon,
  CodeIcon,
  Component1Icon,
  Component2Icon,
  ComponentBooleanIcon,
  CubeIcon,
  DiscIcon,
  DotsHorizontalIcon,
  ExclamationTriangleIcon,
  FileTextIcon,
  HomeIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import { DropdownMenu, Flex, Text } from '@radix-ui/themes';

import { useIndentContext } from './ListIndentContext';

import styles from './SidebarNode.module.css';

const VARIANTS = {
  component: { icon: <Component1Icon /> },
  code: { icon: <CodeIcon /> },
  codeComponent: { icon: <Component2Icon /> },
  dynamicComponent: { icon: <ComponentBooleanIcon /> },
  homepage: { icon: <HomeIcon /> },
  page: { icon: <FileTextIcon /> },
  // The item open in a Build editor, e.g. a pattern: its own icon is passed.
  item: { icon: <FileTextIcon /> },
  region: { icon: <CubeIcon /> },
  pattern: { icon: <SectionIcon /> },
  slot: { icon: <BoxModelIcon /> },
  template: { icon: <TemplateIcon /> },
  // The page variant "Page content" marker: the injection point for the
  // route's main content.
  marker: { icon: <DiscIcon /> },
  broken: { icon: <ExclamationTriangleIcon /> },
} as const;

export type SideBarNodeVariant = keyof typeof VARIANTS;

const SidebarNode = React.forwardRef<
  HTMLDivElement | HTMLAnchorElement,
  {
    title: string;
    variant: SideBarNodeVariant;
    // Overrides the variant's default icon (e.g. an exposed slot uses the
    // exposed-slot icon in place of the generic slot icon).
    icon?: React.ReactNode;
    leadingContent?: React.ReactNode;
    trailingContent?: React.ReactNode;
    hovered?: boolean;
    draggable?: boolean;
    selected?: boolean;
    disabled?: boolean;
    broken?: boolean;
    dropdownMenuContent?: React.ReactNode;
    open?: boolean;
    className?: string;
    onMenuOpenChange?: (open: boolean) => void;
    to?: string;
    /**
     * Number of indentation levels to apply to the node.
     * Will fall back to the ListIndentContext if not provided.
     */
    indent?: number;
  } & React.HTMLAttributes<HTMLDivElement>
>(
  (
    {
      title,
      variant = 'component',
      icon,
      leadingContent,
      trailingContent,
      hovered = false,
      selected = false,
      draggable = false,
      disabled = false,
      broken = false,
      dropdownMenuContent = null,
      open = false,
      className,
      onMenuOpenChange,
      to,
      indent,
      ...props
    },
    ref,
  ) => {
    const contextIndent = useIndentContext();
    const effectiveIndent = indent ?? contextIndent;
    const isDisabled = disabled || broken;
    const mainContent = (
      <>
        {leadingContent && (
          <Flex
            mr="-2" // Offset the padding of the element to the right. This will provide a larger area for clicking.
            align="center"
            flexShrink="0"
            flexGrow="0"
            className={styles.leadingContent}
          >
            {leadingContent}
          </Flex>
        )}
        <Flex pl="2" align="center" flexShrink="0" className={styles.icon}>
          {broken
            ? VARIANTS['broken']?.icon
            : (icon ?? VARIANTS[variant]?.icon ?? <Component1Icon />)}
        </Flex>
        <Flex px="2" align="center" flexGrow="1" overflow="hidden">
          <Text size="1" truncate className={styles.title}>
            {title}
          </Text>
        </Flex>
      </>
    );

    return (
      <Flex
        align="center"
        pr="2"
        maxWidth="100%"
        pl={`calc(${effectiveIndent} * var(--space-2))`}
        className={clsx(
          styles[`${variant}Variant`],
          {
            [styles.hovered]: hovered,
            [styles.selected]: selected,
            [styles.disabled]: isDisabled,
            [styles.draggable]: draggable,
            [styles.open]: open,
          },
          className,
        )}
        {...props}
      >
        {/* The link wraps only the main content: interactive children (the
            contextual menu trigger) must not nest inside an anchor, where
            their clicks would also navigate. */}
        {to ? (
          <Link
            to={to}
            style={{
              textDecoration: 'none',
              color: 'inherit',
              display: 'flex',
              alignItems: 'center',
              flexGrow: 1,
              minWidth: 0,
            }}
          >
            {mainContent}
          </Link>
        ) : (
          <Flex flexGrow="1" align="center" overflow="hidden">
            {mainContent}
          </Flex>
        )}
        {trailingContent && (
          <Flex align="center" flexShrink="0" mr="2">
            {trailingContent}
          </Flex>
        )}
        {dropdownMenuContent && (
          <DropdownMenu.Root onOpenChange={onMenuOpenChange}>
            <DropdownMenu.Trigger>
              <button
                aria-label="Open contextual menu"
                className={styles.contextualTrigger}
              >
                <span className={styles.dots}>
                  <DotsHorizontalIcon />
                </span>
              </button>
            </DropdownMenu.Trigger>
            {dropdownMenuContent}
          </DropdownMenu.Root>
        )}
      </Flex>
    );
  },
);

SidebarNode.displayName = 'SidebarNode';

export default SidebarNode;
