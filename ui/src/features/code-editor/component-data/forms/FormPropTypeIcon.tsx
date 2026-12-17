import { useEffect, useMemo, useState } from 'react';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { Box, Button, Checkbox, Flex, Popover, Text } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import IconPickerContent from '@/components/icons/IconPickerContent';
import IconPreview from '@/components/icons/IconPreview';
import {
  buildIconScopePattern,
  parseIconScopePattern,
} from '@/components/icons/iconScope';
import {
  FormElement,
  Label,
} from '@/features/code-editor/component-data/FormElement';
import { REQUIRED_EXAMPLE_ERROR_MESSAGE } from '@/features/code-editor/component-data/Props';
import { dispatchUpdateProp } from '@/features/code-editor/utils/arrayPropUtils';
import {
  useIconPacksForResolution,
  useOfferedIconPacks,
} from '@/services/icons';

import type { CodeComponentProp } from '@/types/CodeComponent';
import type { IconPack, PackIcon } from '@/types/Icons';

const NO_PACKS: IconPack[] = [];

/**
 * The first icon of the given packs: the default example of a required prop.
 */
const firstIconId = (packs: IconPack[]): string =>
  packs.find((pack) => pack.icons.length > 0)?.icons[0].id ?? '';

const findIcon = (packs: IconPack[], iconId: string): PackIcon | null => {
  for (const pack of packs) {
    const icon = pack.icons.find((icon) => icon.id === iconId);
    if (icon) {
      return icon;
    }
  }
  return null;
};

/**
 * Form for the `icon` prop type in the code editor.
 *
 * Lets the component author scope the prop to one or more installed icon
 * packs (written into the prop schema as a generated `pattern`), and pick an
 * example icon from the allowed packs. A required prop always gets an example:
 * the first icon of the allowed packs, until the author picks another one.
 *
 * The code editor does not offer multi-value icon props. One authored
 * elsewhere (e.g. pushed with the Canvas CLI) is shown read-only, so its
 * schema and examples are saved back unchanged.
 */
export default function FormPropTypeIcon({
  id,
  example,
  pattern,
  required = false,
  allowMultiple = false,
  isDisabled = false,
}: Pick<CodeComponentProp, 'id'> & {
  example: string | string[];
  pattern?: string;
  required?: boolean;
  allowMultiple?: boolean;
  isDisabled?: boolean;
}) {
  const dispatch = useAppDispatch();
  const packs = useOfferedIconPacks() ?? NO_PACKS;
  // Examples resolve against every installed pack, like on render.
  const resolutionPacks = useIconPacksForResolution() ?? packs;
  const [isExamplePickerOpen, setIsExamplePickerOpen] = useState(false);
  const isReadOnly = isDisabled || allowMultiple;
  const singleExample = typeof example === 'string' ? example : '';
  const exampleIds = Array.isArray(example)
    ? example.filter(Boolean)
    : example
      ? [example]
      : [];

  // NULL means all installed packs are allowed.
  const selectedPackIds = parseIconScopePattern(pattern);
  const allowedPacks = useMemo(
    () =>
      selectedPackIds === null
        ? packs
        : packs.filter((pack) => selectedPackIds.includes(pack.id)),
    [packs, selectedPackIds],
  );

  const exampleIcon = useMemo(
    () => (singleExample ? findIcon(resolutionPacks, singleExample) : null),
    [resolutionPacks, singleExample],
  );

  // Prefill a required single-value prop without an example: after Required
  // is toggled on, after switching a required prop to this type, or once the
  // icon packs have loaded.
  const defaultExample = firstIconId(allowedPacks);
  useEffect(() => {
    if (required && !allowMultiple && !singleExample && defaultExample) {
      dispatchUpdateProp(dispatch, id, { example: defaultExample });
    }
  }, [required, allowMultiple, singleExample, defaultExample, dispatch, id]);
  // With no icon to prefill (e.g. no packs installed), say why the component
  // cannot be saved.
  const showRequiredError =
    required && exampleIds.length === 0 && (allowMultiple || !defaultExample);

  const togglePack = (packId: string, checked: boolean) => {
    const current =
      selectedPackIds === null ? packs.map((pack) => pack.id) : selectedPackIds;
    const next = checked
      ? [...current, packId]
      : current.filter((id) => id !== packId);
    // At least one pack must remain allowed.
    if (next.length === 0) {
      return;
    }
    const allSelected =
      next.length === packs.length &&
      packs.every((pack) => next.includes(pack.id));
    const updates: Partial<CodeComponentProp> = {
      pattern: allSelected ? undefined : buildIconScopePattern(next.sort()),
    };
    // Replace the example if it no longer matches the narrowed scope: with
    // the first allowed icon for a required prop, otherwise with nothing.
    if (singleExample && !allSelected) {
      const examplePackId = singleExample.split(':')[0];
      if (!next.includes(examplePackId)) {
        updates.example = required
          ? firstIconId(packs.filter((pack) => next.includes(pack.id)))
          : '';
      }
    }
    dispatchUpdateProp(dispatch, id, updates);
  };

  const scopeSummary =
    selectedPackIds === null
      ? 'All icon packs'
      : allowedPacks.map((pack) => pack.label).join(', ') ||
        selectedPackIds.join(', ');

  return (
    <>
      <Box mt="3">
        <FormElement>
          <Label htmlFor={`prop-icon-packs-${id}`}>Icon packs</Label>
          <Popover.Root>
            <Popover.Trigger>
              <Button
                id={`prop-icon-packs-${id}`}
                variant="surface"
                color="gray"
                size="1"
                disabled={isReadOnly || packs.length === 0}
                style={{ width: '100%', justifyContent: 'space-between' }}
              >
                <Text truncate>
                  {packs.length === 0
                    ? 'No icon packs installed'
                    : scopeSummary}
                </Text>
                <ChevronDownIcon />
              </Button>
            </Popover.Trigger>
            <Popover.Content
              side="bottom"
              align="start"
              style={{ width: 'var(--radix-popover-trigger-width)' }}
            >
              <Flex direction="column" gap="2">
                {packs.map((pack) => {
                  const isChecked =
                    selectedPackIds === null ||
                    selectedPackIds.includes(pack.id);
                  // Disabling the last checked pack (rather than silently
                  // ignoring the toggle) shows why it cannot be unchecked.
                  const isLastChecked =
                    isChecked &&
                    (selectedPackIds === null
                      ? packs.length === 1
                      : selectedPackIds.length === 1);
                  return (
                    <Text as="label" size="1" key={pack.id}>
                      <Flex gap="2" align="center">
                        <Checkbox
                          size="1"
                          checked={isChecked}
                          disabled={isLastChecked}
                          onCheckedChange={(checked) =>
                            togglePack(pack.id, checked === true)
                          }
                        />
                        {pack.label}
                        <Text color="gray">({pack.iconCount})</Text>
                      </Flex>
                    </Text>
                  );
                })}
                <Text size="1" color="gray">
                  At least one icon pack must stay allowed.
                </Text>
              </Flex>
            </Popover.Content>
          </Popover.Root>
        </FormElement>
      </Box>
      <Box mt="3">
        {allowMultiple ? (
          <FormElement>
            <Label>Example icons</Label>
            <Flex direction="column" gap="1">
              {exampleIds.map((iconId, index) => {
                const icon = findIcon(resolutionPacks, iconId);
                return (
                  <Flex key={`${iconId}-${index}`} align="center" gap="2">
                    {icon && <IconPreview icon={icon} size={16} />}
                    <Text size="1">{icon ? icon.label : iconId}</Text>
                  </Flex>
                );
              })}
            </Flex>
            <Text size="1" color="gray">
              Multi-value icon props can only be edited with the Canvas CLI.
            </Text>
            {showRequiredError && (
              <Text color="red" size="1">
                {REQUIRED_EXAMPLE_ERROR_MESSAGE}
              </Text>
            )}
          </FormElement>
        ) : (
          <FormElement>
            <Label htmlFor={`prop-icon-example-${id}`}>Example icon</Label>
            <Popover.Root
              open={isExamplePickerOpen}
              onOpenChange={setIsExamplePickerOpen}
            >
              <Popover.Trigger>
                <Button
                  id={`prop-icon-example-${id}`}
                  variant="surface"
                  color={showRequiredError ? 'red' : 'gray'}
                  size="1"
                  disabled={isDisabled || packs.length === 0}
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  {...(showRequiredError
                    ? { 'data-invalid-prop-value': true }
                    : {})}
                >
                  <Flex align="center" gap="2" minWidth="0">
                    {exampleIcon && (
                      <IconPreview icon={exampleIcon} size={16} />
                    )}
                    <Text truncate>
                      {exampleIcon
                        ? exampleIcon.label
                        : singleExample || 'Choose example icon'}
                    </Text>
                  </Flex>
                  <ChevronDownIcon />
                </Button>
              </Popover.Trigger>
              <Popover.Content
                side="bottom"
                align="start"
                style={{ padding: 0 }}
                // The picker focuses its own search field on open; without
                // this, Radix would focus the first tabbable element instead.
                onOpenAutoFocus={(e) => e.preventDefault()}
              >
                <IconPickerContent
                  packs={allowedPacks}
                  selectedId={singleExample}
                  onSelect={(icon) => {
                    dispatchUpdateProp(dispatch, id, { example: icon.id });
                    setIsExamplePickerOpen(false);
                  }}
                  onClose={() => setIsExamplePickerOpen(false)}
                />
              </Popover.Content>
            </Popover.Root>
            {showRequiredError && (
              <Text color="red" size="1">
                {REQUIRED_EXAMPLE_ERROR_MESSAGE}
              </Text>
            )}
          </FormElement>
        )}
      </Box>
    </>
  );
}
