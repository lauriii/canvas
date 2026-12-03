import { useEffect, useMemo, useState } from 'react';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { DropdownMenu } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { useFieldContext } from '@/components/form/contexts/FieldContext';
import { useSafeFormContext } from '@/components/form/contexts/FormContext';
import { dispatchFieldValue } from '@/components/form/react-hook-form/utils';
import {
  Leading,
  nameStyle,
  summary,
} from '@/features/brandKit/components/tokenDisplay';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  draftEffectiveValue,
  groupTokens,
  tokenStatus,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';
import { setActivePanel } from '@/features/ui/primaryPanelSlice';
import { useGetBrandKitQuery } from '@/services/brandKit';
import { getCanvasPermissions } from '@/utils/drupal-globals';

import type { BrandKitThemeToken } from '@/types/CodeComponent';
import type { Attributes } from '@/types/DrupalAttribute';

import styles from './DesignValuePicker.module.css';

interface Option {
  value: string;
  label: string;
}

/** A token's visual, name and value, as the Brand Kit row shows them. */
const TokenLabel = ({ token }: { token: BrandKitThemeToken }) => {
  const value = draftEffectiveValue(token);
  const css = tokenValueToCss(token.type, value);
  return (
    <>
      <Leading token={token} value={value} css={css} />
      <span className={styles.name} style={nameStyle(token.type, value, css)}>
        {token.name}
      </span>
      <span className={styles.value}>{summary(token.type, value, css)}</span>
    </>
  );
};

/**
 * Picks a design value for a prop, with each value's visual, grouped as the
 * Brand Kit groups them.
 *
 * The server's options are the list: the Brand Kit's theme values add the
 * visuals and the drafts. An option the Brand Kit does not list, such as an
 * unavailable value, shows its label.
 */
const DesignValuePicker = ({
  attributes = {},
  options = [],
}: {
  attributes?: Attributes;
  options?: Option[];
}) => {
  const dispatch = useAppDispatch();
  const fieldContext = useFieldContext();
  const formContext = useSafeFormContext();
  const fieldName = String(attributes.name || '');
  const [value, setValue] = useState(String(attributes.value ?? ''));
  // Undo and redo change the stored value.
  useEffect(() => {
    setValue(String(attributes.value ?? ''));
  }, [attributes.value]);
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const permissions = getCanvasPermissions();

  // There is no <select> to report the stored value: push it into the form
  // state, as the color picker does.
  useEffect(() => {
    if (!formContext?.formId || !fieldName || !value) return;
    setTimeout(() => {
      dispatchFieldValue(dispatch, formContext.formId as any, fieldName, value);
    });
    // Only the stored value, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, formContext?.formId, fieldName]);

  // Grouped as the Brand Kit groups them; an option without a token last.
  const groups = useMemo(() => {
    const byReference = new Map(
      (brandKit?.themeTokens ?? []).map((t) => [t.reference as string, t]),
    );
    const listed = options.filter((o) => byReference.has(o.value));
    // Values added in the Brand Kit after the form loaded, of the same type.
    // ponytail: the type comes from a listed option; none listed, none added.
    const type = listed.length ? byReference.get(listed[0].value)!.type : null;
    for (const token of brandKit?.themeTokens ?? []) {
      if (
        token.type === type &&
        token.provider &&
        token.editable &&
        tokenStatus(token) !== 'Deleted' &&
        !options.some((o) => o.value === token.reference)
      ) {
        listed.push({ value: token.reference, label: token.name });
      }
    }
    const result: {
      key: string;
      name: string | null;
      items: { option: Option; token?: BrandKitThemeToken }[];
    }[] = groupTokens(
      listed.map((o) => byReference.get(o.value)!),
      brandKit?.themeTokenGroups ?? [],
    ).map((group) => ({
      key: group.key,
      name: group.title,
      items: group.tokens.map((token) => ({
        option: listed.find((o) => o.value === token.reference)!,
        token,
      })),
    }));
    const rest = options.filter(
      (o) => o.value !== '' && !byReference.has(o.value),
    );
    if (rest.length) {
      result.push({
        key: 'unlisted',
        name: null,
        items: rest.map((option) => ({ option })),
      });
    }
    return result;
  }, [options, brandKit?.themeTokens, brandKit?.themeTokenGroups]);

  const selected = groups
    .flatMap((g) => g.items)
    .find((item) => item.option.value === value);
  const label = String(attributes['data-canvas-label'] || fieldName);

  const pick = (next: string) => {
    setValue(next);
    fieldContext?.triggerChange(next);
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <button
          type="button"
          id={attributes.id ? String(attributes.id) : undefined}
          className={styles.trigger}
          data-empty={selected ? undefined : true}
          aria-label={`${label}: ${selected?.token?.name ?? selected?.option.label ?? 'None'}`}
          data-testid="canvas-design-value-picker"
        >
          {selected?.token ? (
            <TokenLabel token={selected.token} />
          ) : (
            <span className={styles.name}>
              {selected?.option.label ?? 'None'}
            </span>
          )}
          <ChevronDownIcon className={styles.chevron} aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        size="1"
        align="start"
        className={styles.menu}
        aria-label={label}
      >
        <DropdownMenu.RadioGroup value={value} onValueChange={pick}>
          <DropdownMenu.RadioItem value="" className={styles.item}>
            <span className={styles.name}>None</span>
          </DropdownMenu.RadioItem>
          {groups.map((group) => (
            <DropdownMenu.Group key={group.key}>
              {group.name && (
                <DropdownMenu.Label className={styles.groupLabel}>
                  {group.name}
                </DropdownMenu.Label>
              )}
              {group.items.map(({ option, token }) => (
                <DropdownMenu.RadioItem
                  key={option.value}
                  value={option.value}
                  className={styles.item}
                  textValue={token?.name ?? option.label}
                >
                  {token ? (
                    <TokenLabel token={token} />
                  ) : (
                    <span className={styles.name}>{option.label}</span>
                  )}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.RadioGroup>
        {permissions?.brandKit && (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              onSelect={() => dispatch(setActivePanel('brandKit'))}
            >
              Edit in Brand Kit
            </DropdownMenu.Item>
          </>
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
};

export default DesignValuePicker;
