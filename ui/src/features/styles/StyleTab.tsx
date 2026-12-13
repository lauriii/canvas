import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STYLE_BASE, styleBreakpointValues } from 'drupal-canvas';
import {
  ExclamationTriangleIcon,
  InfoCircledIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  Callout,
  DropdownMenu,
  Flex,
  IconButton,
  SegmentedControl,
  Select,
  Text,
} from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import { selectStyleCapability } from '@/features/layout/layoutModelSlice';
import { useForcedState } from '@/features/styles/forceState';
import StyleControl from '@/features/styles/StyleControl';
import { useStyleDecorations } from '@/features/styles/styleDecorations';
import { useStylePartFocus } from '@/features/styles/stylePartFocus';
import { useStyleElements } from '@/features/styles/stylePreview';
import {
  degradedAt,
  editTarget,
  firstStoredValue,
  groupByCategory,
  isCustomValue,
  PART_SEPARATOR,
  partOf,
  showsControl,
  sizeRange,
  styleIdOf,
  valueAt,
  valueOrigin,
  withValueAt,
} from '@/features/styles/styleUtils';
import {
  useComponentStyles,
  useEditingBreakpoint,
  useSetStyles,
  useStyleTranslationLock,
} from '@/features/styles/useComponentStyles';
import { useGetBrandKitQuery } from '@/services/brandKit';
import { useGetStylesQuery } from '@/services/styles';

import type { ForcedState } from '@/features/styles/forceState';
import type {
  StyleDefinition,
  StyleSelection,
  StyleValue,
} from '@/types/Styles';

import styles from './StyleTab.module.css';

/** The states the preview can show, and the pseudo-classes each forces. */
const PREVIEW_STATES: Record<string, ForcedState[]> = {
  none: [],
  hover: ['hover'],
  focus: ['focus', 'focus-visible'],
};

/** Whether a class list has a hover or focus variant, such as `hover:p-4`. */
const hasStateVariant = (value: string) =>
  /(^|[\s:])(group-)?(hover|focus|focus-visible):/.test(value);

/**
 * Focuses a style row's control, unless it is a list, which opens itself:
 * the text field of a number, a switch, or the chosen or first option.
 */
function focusControl(key: string): void {
  const row = document.querySelector(
    `[data-testid="canvas-style-${CSS.escape(key)}"]`,
  );
  if (!row || row.querySelector('[role=combobox]')) return;
  [
    'input[type=text], input:not([type])',
    '[role=switch]',
    '[role=radio][data-state=on]',
    '[role=radio]',
  ]
    .map((selector) =>
      [...row.querySelectorAll<HTMLElement>(selector)].find(
        (element) => element.getClientRects().length > 0,
      ),
    )
    .find(Boolean)
    ?.focus();
}

/**
 * A group's "+" menu: the advanced styles not shown yet. The added style's
 * control takes focus once the menu closes, or opens its list itself.
 */
function AddStyleMenu({
  label,
  testId,
  items,
  onAdd,
}: {
  label: string;
  testId: string;
  items: Array<{ key: string; label: string }>;
  onAdd: (key: string) => void;
}) {
  const added = useRef<string | null>(null);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          aria-label={`Add ${label} style`}
          data-testid={`canvas-style-add-${testId}`}
        >
          <PlusIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        size="1"
        align="end"
        onCloseAutoFocus={(event) => {
          if (added.current === null) return;
          event.preventDefault();
          focusControl(added.current);
          added.current = null;
        }}
      >
        {items.map((item) => (
          <DropdownMenu.Item
            key={item.key}
            data-testid={`canvas-style-add-item-${item.key}`}
            onSelect={() => {
              added.current = item.key;
              onAdd(item.key);
            }}
          >
            {item.label}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}

interface StyleTabProps {
  uuid: string;
}

/**
 * The Style tab: one control per accepted style, grouped by category, with
 * notices and recovery for styles that are no longer available.
 */
const StyleTab = ({ uuid }: StyleTabProps) => {
  const {
    component,
    definitions,
    hiddenStyles,
    limits,
    canUseCustom,
    accepted,
    parts,
    selection,
    degraded,
    canEdit,
  } = useComponentStyles(uuid);
  const { rows } = useStyleDecorations(uuid);
  const breakpoint = useEditingBreakpoint();
  const { data: styleConfig } = useGetStylesQuery();
  // `base` is what the Mobile preview shows, as in useEditingBreakpoint().
  const breakpointLabel = (id: string) =>
    id === STYLE_BASE
      ? 'Mobile'
      : (styleConfig?.breakpoints.find((candidate) => candidate.id === id)
          ?.label ?? id);
  const setStyles = useSetStyles();
  const elementsFor = useStyleElements();
  const [focusedPart, setFocusedPart] = useState<string | null>(null);
  const outlined = useRef<Array<[HTMLElement, string]>>([]);
  // The hovered part, when the preview shows the component but not the part.
  // Kept with its instance, so selecting another one clears it.
  const [absentPart, setAbsentPart] = useState<{
    uuid: string;
    part: string;
  } | null>(null);
  // Code components get no part markers, so their parts are never found.
  // @todo Check code component parts too, once ComponentTreeItemList::renderify() marks them.
  const findsParts = !component?.type.startsWith('js.');

  // Hovering a part's group outlines that part on the page. A part the
  // template did not print this time has nothing to outline: say so, or a
  // change to it would seem to do nothing.
  const outline = (part: string | null) => {
    outlined.current.forEach(([element, previous]) =>
      element.style.setProperty('outline', previous),
    );
    outlined.current = [];
    setAbsentPart(null);
    if (part === null) return;
    const elements = elementsFor(uuid, `${part}${PART_SEPARATOR}`);
    // Only the preview of an instance shown on the page can tell.
    if (
      elements.length === 0 &&
      findsParts &&
      elementsFor(uuid, '').length > 0
    ) {
      setAbsentPart({ uuid, part });
    }
    for (const element of elements) {
      outlined.current.push([
        element,
        element.style.getPropertyValue('outline'),
      ]);
      element.style.setProperty('outline', '2px dashed rgb(0 144 255 / 0.8)');
    }
  };

  // A part chosen from the preview: scroll to its group and flash it.
  useStylePartFocus(
    uuid,
    useCallback((part: string) => {
      setFocusedPart(part);
      requestAnimationFrame(() =>
        document
          .querySelector(
            `[data-testid="canvas-style-part-${CSS.escape(part)}"]`,
          )
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
      );
      setTimeout(() => setFocusedPart(null), 1200);
    }, []),
  );
  // The server's style capability includes the translation lock. The lock
  // hook only names the language for the notice.
  const mayUseStyles = useAppSelector(selectStyleCapability).use;
  const lockedToLanguage = useStyleTranslationLock();
  const readOnly = !canEdit || !mayUseStyles;

  // The component's own styles; parts are listed after them.
  const offered = useMemo(
    () =>
      accepted
        .filter((key) => partOf(key) === undefined)
        .map((id) => definitions[id])
        .filter(Boolean),
    [accepted, definitions],
  );
  const partGroups = useMemo(
    () =>
      Object.entries(parts)
        .map(([part, { label, styles: partStyles }]) => ({
          part,
          label,
          definitions: partStyles
            .map((styleId) => definitions[styleId])
            .filter(
              (definition) =>
                definition !== undefined &&
                degraded[`${part}${PART_SEPARATOR}${definition.id}`] ===
                  undefined,
            ),
        }))
        .filter(
          ({ definitions: partDefinitions }) => partDefinitions.length > 0,
        ),
    [parts, definitions, degraded],
  );
  const listed = useMemo(
    () => offered.filter((definition) => degraded[definition.id] === undefined),
    [offered, degraded],
  );
  const groups = useMemo(() => groupByCategory(listed), [listed]);
  // Hover and focus looks show only once forced: offered when an option has
  // one. Nothing is stored.
  const [previewState, setPreviewState] = useState('none');
  const partNames = useMemo(
    () => partGroups.map(({ part }) => part),
    [partGroups],
  );
  const hasStates = [
    ...listed,
    ...partGroups.flatMap(
      ({ definitions: partDefinitions }) => partDefinitions,
    ),
  ].some((definition) =>
    definition.options.some((option) => hasStateVariant(option.value)),
  );
  useForcedState(
    uuid,
    partNames,
    hasStates ? PREVIEW_STATES[previewState] : PREVIEW_STATES.none,
  );
  // Advanced styles added from their group's menu, or cleared, while this
  // component is selected: their rows stay. The last one added opens its
  // list, or takes focus, as it appears.
  const [revealed, setRevealed] = useState<{
    ids: Set<string>;
    last?: string;
  }>({ ids: new Set() });
  const reveal = (id: string, last = true) =>
    setRevealed((previous) => ({
      ids: new Set([...previous.ids, id]),
      last: last ? id : previous.last,
    }));

  // A brand kit color no longer offered is named by the brand kit itself.
  // Called before any early return: hooks run in the same order every time.
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  // Restore outlines if the tab unmounts while a part is hovered.
  useEffect(
    () => () => {
      outlined.current.forEach(([element, previous]) =>
        element.style.setProperty('outline', previous),
      );
      outlined.current = [];
    },
    [],
  );

  if (!component) {
    return null;
  }

  // A responsive style shows the previewed breakpoint's value; others have
  // one value for every width.
  const viewedAt = (definition: StyleDefinition) =>
    definition.responsive ? breakpoint.id : STYLE_BASE;
  // A style is edited where its showing value is set, so a change at the
  // previewed size reaches every size unless a breakpoint overrides it. An
  // override for the previewed size is made on purpose, from the label's
  // menu.
  const controlValue = (key: string, definition: StyleDefinition) => {
    const at = viewedAt(definition);
    const stored = selection[key];
    const { value, from } = valueAt(stored, at);
    const target = editTarget(stored, at);
    // What shows here once the value is reset.
    const reset = withValueAt(stored, target, undefined);
    const after = valueAt(reset, at);
    return {
      value,
      breakpoint: target,
      scoped: from !== undefined && from !== STYLE_BASE,
      origin: definition.responsive
        ? valueOrigin(stored, at, definition, breakpointLabel)
        : undefined,
      resetHint:
        after.from === undefined
          ? undefined
          : `Back to the value set for ${sizeRange(reset, after.from, breakpointLabel)}`,
      override:
        definition.responsive && value !== undefined && from !== at
          ? {
              label: `Set differently for ${sizeRange(withValueAt(stored, at, value), at, breakpointLabel)}`,
              onSelect: () => setValue(key, withValueAt(stored, at, value)),
            }
          : undefined,
    };
  };

  // A group's styles: the ones shown as controls, and the advanced ones its
  // "+" menu adds. A read-only tab has no menu.
  const split = (entries: Array<[string, StyleDefinition]>) => {
    const shown = entries.filter(([key]) =>
      showsControl(key, limits[key], selection, revealed.ids),
    );
    return [
      shown.map(([key, definition]) => ({ key, definition })),
      readOnly
        ? []
        : entries
            .filter((entry) => !shown.includes(entry))
            .map(([key, definition]) => ({ key, label: definition.label })),
    ] as const;
  };

  const update = (
    key: string,
    optionId: string | undefined,
    definition: StyleDefinition,
  ) => {
    const value = withValueAt(
      selection[key],
      editTarget(selection[key], viewedAt(definition)),
      optionId,
    );
    // A cleared advanced row stays where it is, under the pointer.
    if (value === undefined) reveal(key, false);
    setValue(key, value);
  };

  // Sets a style's whole stored value, every breakpoint at once.
  const setValue = (styleId: string, value: StyleValue | undefined) => {
    const next: StyleSelection = { ...selection };
    if (value === undefined) {
      delete next[styleId];
    } else {
      next[styleId] = value;
    }
    // Rapid changes to one style merge into one undo step, but clearing is
    // always its own step: merged with the change before it, Undo would
    // seem to do nothing.
    setStyles(
      [{ uuid, styles: next }],
      value === undefined ? undefined : `${uuid}:${styleId}`,
    );
  };

  const degradedIds = Object.keys(degraded);
  const colorName = (value: string) =>
    value.startsWith('canvas-color:')
      ? brandKit?.colors?.find(
          ({ id }) => id === value.slice('canvas-color:'.length),
        )?.name
      : undefined;

  if (
    offered.length === 0 &&
    partGroups.length === 0 &&
    degradedIds.length === 0
  ) {
    return (
      <Text
        as="p"
        size="1"
        color="gray"
        my="4"
        data-testid="canvas-style-tab-empty"
      >
        This component has no style options.
      </Text>
    );
  }

  return (
    <Flex direction="column" gap="3" my="3" data-testid="canvas-style-tab">
      {lockedToLanguage && (
        <Callout.Root size="1" color="gray" variant="surface">
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            Style is shared with all languages. Change it in {lockedToLanguage}.
          </Callout.Text>
        </Callout.Root>
      )}
      {hasStates && (
        <Flex align="center" justify="between" gap="2">
          <Text size="1" color="gray" id="canvas-style-preview-state-label">
            Preview state
          </Text>
          <SegmentedControl.Root
            size="1"
            value={previewState}
            aria-labelledby="canvas-style-preview-state-label"
            data-testid="canvas-style-preview-state"
            onValueChange={setPreviewState}
          >
            <SegmentedControl.Item value="none">None</SegmentedControl.Item>
            <SegmentedControl.Item value="hover">Hover</SegmentedControl.Item>
            <SegmentedControl.Item value="focus">Focus</SegmentedControl.Item>
          </SegmentedControl.Root>
        </Flex>
      )}
      {!canEdit && !lockedToLanguage && (
        <Text size="1" color="gray">
          You don&apos;t have permission to change styles.
        </Text>
      )}
      {/* Read-only, a component whose styles are all advanced and unset
          has no rows to show. */}
      {readOnly &&
        degradedIds.length === 0 &&
        ![
          ...listed.map(({ id }) => id),
          ...partGroups.flatMap(({ part, definitions: partDefinitions }) =>
            partDefinitions.map(({ id }) => `${part}${PART_SEPARATOR}${id}`),
          ),
        ].some((key) =>
          showsControl(key, limits[key], selection, revealed.ids),
        ) && (
          <Text size="1" color="gray">
            No styles are set on this component.
          </Text>
        )}

      {degradedIds.map((styleId) => {
        const reason = degraded[styleId];
        const bareId = styleIdOf(styleId);
        const part = partOf(styleId);
        const definition = definitions[bareId];
        // A style still offered and accepted degrades one value at a time:
        // the notice is about, and its actions fix, that value only. A style
        // that is gone or not accepted is about every value.
        const oneValue = Boolean(definition) && reason !== 'not_accepted';
        const [at, optionId] =
          (oneValue &&
            definition &&
            degradedAt(selection[styleId], definition, limits[styleId])) ||
          firstStoredValue(selection[styleId]);
        const styleLabel = definition?.label ?? hiddenStyles[bareId] ?? bareId;
        const range = sizeRange(selection[styleId], at, breakpointLabel);
        const sizes = oneValue && range !== 'all sizes' ? ` (${range})` : '';
        const label =
          (part === undefined
            ? styleLabel
            : `${parts[part]?.label ?? part} › ${styleLabel}`) + sizes;
        // Removes the value the notice is about.
        const remove = () =>
          setValue(
            styleId,
            oneValue
              ? withValueAt(selection[styleId], at, undefined)
              : undefined,
          );
        const optionLabel =
          definition?.options.find((o) => o.id === optionId)?.label ??
          definition?.notOffered[optionId] ??
          colorName(optionId) ??
          (isCustomValue(optionId) ? optionId.slice(1) : optionId);
        // When a component moves a style to one of its parts, the value can
        // follow: offer the part that now accepts it.
        const movableTo =
          reason === 'not_accepted'
            ? Object.entries(parts).find(
                ([candidate, { styles: partStyles }]) =>
                  candidate !== part &&
                  partStyles.includes(bareId) &&
                  selection[`${candidate}${PART_SEPARATOR}${bareId}`] ===
                    undefined,
              )
            : undefined;

        // Rendering through the brand kit's fallback is intended: explain it,
        // and offer to store the option that is showing.
        if (reason === 'fallback' && definition) {
          const fallbackId = definition.fallbacks[optionId];
          const fallbackLabel =
            definition.options.find((o) => o.id === fallbackId)?.label ??
            fallbackId;
          return (
            <Callout.Root
              key={styleId}
              size="1"
              color="gray"
              variant="surface"
              data-testid={`canvas-style-fallback-${styleId}`}
            >
              <Callout.Icon>
                <InfoCircledIcon />
              </Callout.Icon>
              <Flex direction="column" gap="2">
                <Callout.Text>
                  {label}: {optionLabel} isn&apos;t offered on this site.
                  Showing {fallbackLabel}.
                </Callout.Text>
                {!readOnly && (
                  <Flex gap="2" align="center">
                    <Button
                      size="1"
                      variant="soft"
                      onClick={() =>
                        setValue(
                          styleId,
                          // The fallback replaces the option wherever it is
                          // set.
                          Object.fromEntries(
                            styleBreakpointValues(selection[styleId]).map(
                              ([at, id]) => [
                                at,
                                id === optionId ? fallbackId : id,
                              ],
                            ),
                          ),
                        )
                      }
                    >
                      Keep {fallbackLabel}
                    </Button>
                    <Button
                      size="1"
                      variant="soft"
                      color="gray"
                      onClick={remove}
                    >
                      Remove
                    </Button>
                  </Flex>
                )}
              </Flex>
            </Callout.Root>
          );
        }

        // A value set only for screen sizes that don't exist renders nowhere
        // (`unavailable`), but the screen size is what is gone, not the
        // option.
        const onlyUnknownSizes =
          Boolean(definition) &&
          optionId !== '' &&
          styleBreakpointValues(selection[styleId]).length === 0;
        const message = {
          not_accepted: 'No longer supported by this component.',
          not_offered: 'Not offered on this site.',
          unavailable: 'No longer available in your theme.',
          not_allowed_here: 'Not available on this component.',
          invalid: 'This custom value is outside what the style allows.',
          breakpoint: 'Set for a screen size this style no longer varies by.',
          fallback: '',
        }[onlyUnknownSizes ? 'breakpoint' : reason];
        const canReplace =
          definition &&
          (reason === 'unavailable' ||
            reason === 'not_offered' ||
            reason === 'not_allowed_here' ||
            reason === 'invalid');
        return (
          <Callout.Root
            key={styleId}
            size="1"
            color="amber"
            variant="surface"
            data-testid={`canvas-style-degraded-${styleId}`}
          >
            <Callout.Icon>
              <ExclamationTriangleIcon />
            </Callout.Icon>
            <Flex direction="column" gap="2">
              <Callout.Text>
                {label}: {optionLabel}. {message}
              </Callout.Text>
              {!readOnly && (
                <Flex gap="2" align="center">
                  {movableTo && (
                    <Button
                      size="1"
                      variant="soft"
                      onClick={() => {
                        const next: StyleSelection = { ...selection };
                        delete next[styleId];
                        next[`${movableTo[0]}${PART_SEPARATOR}${bareId}`] =
                          selection[styleId];
                        setStyles([{ uuid, styles: next }]);
                      }}
                    >
                      Move to {movableTo[1].label}
                    </Button>
                  )}
                  {canReplace && (
                    <Select.Root
                      size="1"
                      // Always the "Replace" prompt, for the next value too.
                      value=""
                      onValueChange={(next) =>
                        setValue(
                          styleId,
                          withValueAt(selection[styleId], at, next),
                        )
                      }
                    >
                      <Select.Trigger
                        placeholder="Replace"
                        aria-label={`Replace ${label}`}
                      />
                      <Select.Content>
                        {definition.options.map((candidate) => (
                          <Select.Item key={candidate.id} value={candidate.id}>
                            {candidate.label}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select.Root>
                  )}
                  <Button size="1" variant="soft" color="gray" onClick={remove}>
                    Remove
                  </Button>
                </Flex>
              )}
            </Flex>
          </Callout.Root>
        );
      })}

      <div>
        {/* Styles show as controls. Advanced ones show once set, and each
            group's "+" menu adds the others. */}
        {groups.map(({ category, styles: categoryStyles }) => {
          const [visible, addable] = split(
            categoryStyles.map((definition) => [definition.id, definition]),
          );
          if (visible.length === 0 && addable.length === 0) return null;
          return (
            <section
              key={category}
              className={styles.section}
              data-testid={`canvas-style-category-${category}`}
            >
              <Text
                as="div"
                size="1"
                weight="medium"
                className={styles.sectionTitle}
              >
                <span
                  className={styles.sectionLabel}
                  role="heading"
                  aria-level={3}
                >
                  {category}
                </span>
                {addable.length > 0 && (
                  <AddStyleMenu
                    label={category}
                    testId={category}
                    items={addable}
                    onAdd={reveal}
                  />
                )}
              </Text>
              {visible.map(({ key, definition }) => (
                <StyleControl
                  key={key}
                  uuid={uuid}
                  definition={definition}
                  {...controlValue(key, definition)}
                  readOnly={readOnly}
                  decoration={rows[key]}
                  limit={limits[key]}
                  canUseCustom={canUseCustom}
                  openOnMount={revealed.last === key}
                  onChange={(optionId) => update(key, optionId, definition)}
                />
              ))}
            </section>
          );
        })}
        {/* Each named part is its own group, under the part's label: the
            elements inside the component, after the component itself. */}
        {partGroups.map(({ part, label, definitions: partDefinitions }) => {
          const [visible, addable] = split(
            partDefinitions.map((definition) => [
              `${part}${PART_SEPARATOR}${definition.id}`,
              definition,
            ]),
          );
          if (visible.length === 0 && addable.length === 0) return null;
          return (
            <section
              key={part}
              className={`${styles.section}${focusedPart === part ? ` ${styles.sectionFocused}` : ''}`}
              data-testid={`canvas-style-part-${part}`}
              onPointerEnter={() => outline(part)}
              onPointerLeave={() => outline(null)}
            >
              <Text
                as="div"
                size="1"
                weight="medium"
                className={styles.sectionTitle}
              >
                <span className={styles.partIcon} aria-hidden="true" />
                <span
                  className={styles.sectionLabel}
                  role="heading"
                  aria-level={3}
                >
                  {label}
                </span>
                {addable.length > 0 && (
                  <AddStyleMenu
                    label={label}
                    testId={`part-${part}`}
                    items={addable}
                    onAdd={reveal}
                  />
                )}
              </Text>
              {absentPart?.uuid === uuid && absentPart.part === part && (
                <Text
                  as="p"
                  size="1"
                  color="gray"
                  mb="1"
                  data-testid={`canvas-style-part-absent-${part}`}
                >
                  Not in the current preview. The template may print this part
                  only in some cases, or not at all.
                </Text>
              )}
              {visible.map(({ key, definition }) => (
                <StyleControl
                  key={key}
                  uuid={uuid}
                  selectionKey={key}
                  partLabel={label}
                  definition={definition}
                  {...controlValue(key, definition)}
                  readOnly={readOnly}
                  decoration={rows[key]}
                  limit={limits[key]}
                  canUseCustom={canUseCustom}
                  openOnMount={revealed.last === key}
                  onChange={(optionId) => update(key, optionId, definition)}
                />
              ))}
            </section>
          );
        })}
      </div>
    </Flex>
  );
};

export default StyleTab;
