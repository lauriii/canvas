import { useRef, useState } from 'react';
import { ChevronDownIcon, Cross2Icon, PlusIcon } from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  SegmentedControl,
  Text,
  TextField,
  Tooltip,
} from '@radix-ui/themes';

import {
  Field,
  TokenEditor,
} from '@/features/brandKit/components/ThemeTokenEditors';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  useAddSiteTokenMutation,
  useGetBrandKitQuery,
} from '@/services/brandKit';

import type { BrandKitThemeToken, ThemeTokenType } from '@/types/CodeComponent';

import styles from './ThemeTokens.module.css';

/** The types a site can add, as the form names them. */
export const ADDABLE_TYPES: Partial<Record<ThemeTokenType, string>> = {
  fontFamily: 'Font family',
  typography: 'Text style',
  fontWeight: 'Weight',
  dimension: 'Size',
  number: 'Number',
};

/** The group a type goes in when the theme has none for it. */
const DEFAULT_GROUP: Partial<Record<ThemeTokenType, string>> = {
  fontFamily: 'font',
  typography: 'type',
  fontWeight: 'font-weight',
  dimension: 'spacing',
  number: 'number',
};

/** An example name per type, for the Name field. */
const PLACEHOLDER: Partial<Record<ThemeTokenType, string>> = {
  fontFamily: 'Display',
  typography: 'Body large',
  fontWeight: 'Semibold',
  dimension: 'xl',
  number: 'Ratio',
};

const PX = (value: number) => ({ value, unit: 'px' as const });

const INITIAL_VALUE: Partial<Record<ThemeTokenType, unknown>> = {
  fontFamily: ['sans-serif'],
  typography: {
    fontFamily: ['sans-serif'],
    fontSize: PX(16),
    fontWeight: 400,
    letterSpacing: PX(0),
    lineHeight: 1.5,
  },
  fontWeight: 400,
  dimension: PX(16),
  number: 1,
};

/** A name as a path segment: lowercase, with hyphens for spaces. */
const segment = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '');

interface ApiError {
  data?: { errors?: { detail: string; source?: { pointer?: string } }[] };
}

/**
 * Adds a value of the site's own, in a theme group or a new one.
 *
 * The value is a draft, marked New, until it is published from Review changes.
 */
const AddThemeValue = ({
  types,
  tokens,
}: {
  types: ThemeTokenType[];
  /** The values listed in the tab, for their groups. */
  tokens: BrandKitThemeToken[];
}) => {
  const [open, setOpen] = useState(false);
  // The form opens at the panel's edge, as the value editors do.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const anchor = useRef({
    getBoundingClientRect: () =>
      (
        triggerRef.current?.closest('section') ?? triggerRef.current
      )?.getBoundingClientRect() ?? new DOMRect(),
  });
  const [type, setType] = useState(types[0]);
  const [group, setGroup] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [value, setValue] = useState<unknown>(INITIAL_VALUE[types[0]]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [addSiteToken, { isLoading }] = useAddSiteTokenMutation();
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  // A group's name from the theme, or its last segment for a new group.
  const groupName = (g: string) => {
    const theme = brandKit?.themeTokenGroups?.find(
      (group) => group.path.join('.') === g,
    );
    const last = g.split('.').pop() ?? g;
    return theme?.name ?? last.charAt(0).toUpperCase() + last.slice(1);
  };

  // Groups that hold this type first, then the type's default group. Only
  // lowercase groups: the server refuses other paths.
  const groups = [
    ...new Set([
      ...tokens
        .filter((t) => t.provider && t.type === type && t.groupPath.length)
        .map((t) => t.groupPath.join('.'))
        .filter((g) => /^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/.test(g)),
      DEFAULT_GROUP[type] as string,
    ]),
  ];
  const groupPath = group && groups.includes(group) ? group : groups[0];
  const path = `${groupPath}.${segment(name)}`;
  // Before a name is typed, the editor's usage hint shows the example name.
  const examplePath = `${groupPath}.${segment(name) || segment(PLACEHOLDER[type] ?? '')}`;
  const cssVariable = `--${path.replace(/[._ ]/g, '-')}` as const;

  const reset = (next: ThemeTokenType = types[0]) => {
    setType(next);
    setGroup(null);
    setValue(INITIAL_VALUE[next]);
    setErrors({});
  };

  const formRef = useRef<HTMLFormElement>(null);
  const submit = async () => {
    // A value editor shows an error for input it did not pass on.
    if (formRef.current?.querySelector('[data-field-error]')) {
      setErrors({ form: 'Fix the value first.' });
      return;
    }
    const result = await addSiteToken({ path, type, value });
    if (!('error' in result)) {
      setOpen(false);
      setName('');
      reset();
      return;
    }
    const next: Record<string, string> = {};
    for (const error of (result.error as ApiError).data?.errors ?? [
      { detail: 'The value could not be added.' },
    ]) {
      const field = error.source?.pointer?.split('.')[0] || 'form';
      next[field] = next[field]
        ? `${next[field]} ${error.detail}`
        : error.detail;
    }
    setErrors(next);
  };

  // The editor needs a token: this is the one being added.
  const draft: BrandKitThemeToken = {
    path,
    reference: `{${path}}`,
    cssVariable: `--${examplePath.replace(/[._ ]/g, '-')}`,
    name: name.trim() || 'New value',
    description: null,
    provider: null,
    groupPath: groupPath.split('.'),
    editable: true,
    overridden: false,
    resettable: false,
    reason: null,
    type,
    value,
    declaredValue: null,
    draft: null,
    siteDefined: true,
    isNew: true,
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content="Add a value">
        <Popover.Trigger asChild>
          <IconButton
            ref={triggerRef}
            size="1"
            variant="ghost"
            color="gray"
            aria-label="Add a value"
          >
            <PlusIcon />
          </IconButton>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Portal
        container={
          document.querySelector<HTMLElement>('.radix-themes') ?? document.body
        }
      >
        <Popover.Content
          side="right"
          align="start"
          sideOffset={16}
          collisionPadding={8}
          className={styles.popover}
          aria-label="Add a value"
          data-testid="canvas-theme-token-add"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            document.getElementById('canvas-theme-token-add-name')?.focus();
          }}
        >
          <form
            ref={formRef}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Flex
              justify="between"
              align="center"
              className={styles.popoverHeader}
            >
              <Text size="2" weight="bold">
                Add a value
              </Text>
              <Popover.Close asChild>
                <IconButton
                  variant="ghost"
                  color="gray"
                  size="1"
                  aria-label="Close"
                >
                  <Cross2Icon />
                </IconButton>
              </Popover.Close>
            </Flex>
            <div className={styles.popoverBody}>
              {types.length > 1 && (
                <Field label="Type">
                  <SegmentedControl.Root
                    size="1"
                    value={type}
                    aria-label="Type"
                    onValueChange={(next) => reset(next as ThemeTokenType)}
                  >
                    {types.map((t) => (
                      <SegmentedControl.Item key={t} value={t}>
                        {ADDABLE_TYPES[t]}
                      </SegmentedControl.Item>
                    ))}
                  </SegmentedControl.Root>
                </Field>
              )}
              <Field label="Name" htmlFor="canvas-theme-token-add-name">
                <TextField.Root
                  variant="soft"
                  color="gray"
                  id="canvas-theme-token-add-name"
                  size="1"
                  placeholder={PLACEHOLDER[type]}
                  value={name}
                  aria-invalid={!!errors.path}
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors({});
                  }}
                />
              </Field>
              {errors.path && (
                <Text size="1" color="red" role="alert">
                  {errors.path}
                </Text>
              )}
              <Field label="Value">
                <TokenEditor
                  token={draft}
                  value={value}
                  onChange={(next) => {
                    setValue(next);
                    setErrors({});
                  }}
                />
              </Field>
              {(errors.value || errors.type || errors.form) && (
                <Text size="1" color="red" role="alert">
                  {errors.value ?? errors.type ?? errors.form}
                </Text>
              )}
              {/* Where it goes, for developers: quiet, after what matters. */}
              <Flex align="center" justify="between" gap="2">
                <Text size="1" className={styles.variable}>
                  {segment(name) ? cssVariable : ''}
                </Text>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    <Button
                      type="button"
                      size="1"
                      variant="ghost"
                      color="gray"
                      aria-label={`Group: ${groupName(groupPath)}`}
                    >
                      In {groupName(groupPath)}
                      <ChevronDownIcon />
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content size="1" align="end">
                    <DropdownMenu.RadioGroup
                      value={groupPath}
                      onValueChange={setGroup}
                    >
                      {groups.map((g) => (
                        <DropdownMenu.RadioItem key={g} value={g}>
                          {groupName(g)}
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </Flex>
            </div>
            <Flex justify="end" gap="2" className={styles.popoverFooter}>
              <Button
                size="1"
                type="submit"
                loading={isLoading}
                disabled={!segment(name)}
              >
                Add
              </Button>
            </Flex>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

export default AddThemeValue;
