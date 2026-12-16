import { useEffect, useRef, useState } from 'react';
import { undefinedCustomProperties } from 'drupal-canvas';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Flex,
  Select,
  Spinner,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import InfoTip from '@/components/InfoTip';
import BrandKitStyleForm from '@/features/brandKit/BrandKitStyleForm';
import {
  fixedOptions,
  offeredOptions,
  toggleOption,
  withEntry,
} from '@/features/brandKit/brandKitStyles';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import { useBrandKitStyles } from '@/features/brandKit/hooks/useBrandKitStyles';
import OptionChips from '@/features/styles/OptionChips';
import { groupByCategory, machineNameFor } from '@/features/styles/styleUtils';
import { useRebuildGlobalCss } from '@/features/styles/useRebuildGlobalCss';
import {
  useGetAutoSaveQuery as useGetAssetLibraryAutoSaveQuery,
  useGetAssetLibraryQuery,
} from '@/services/assetLibrary';
import { useGetBrandKitQuery } from '@/services/brandKit';
import {
  stylesApi,
  useGetStyleLibrariesQuery,
  useGetStyleLibraryAutoSaveQuery,
  useGetStyleUsageQuery,
  useGetUnbrandedStylesQuery,
  useSaveStyleLibraryMutation,
  useUpdateStyleLibraryAutoSaveMutation,
} from '@/services/styles';
import { getOptionalQueryErrorMessage } from '@/utils/error-handling';

import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type {
  BrandKitStyleEntry,
  BrandKitStyles,
  LibraryStyle,
  StyleDefinition,
  StyleLibrary,
  StyleOption,
} from '@/types/Styles';

import styles from './BrandKitStylesSection.module.css';

const NO_FALLBACK = '__none__';

/** The global asset library, whose draft the brand kit's styles build into. */
const GLOBAL_ASSET_LIBRARY = 'global';

/**
 * Styles defined in the brand kit live in this site style library, so
 * `canvas pull` writes them to `styles/brand_kit.utilities.yml`. `canvas push`
 * skips that file unless `--include-brand-kit-library` is passed. The CLI keeps
 * this ID in `BRAND_KIT_STYLE_LIBRARY_ID`.
 */
const OWN_LIBRARY = { id: 'brand_kit', label: 'Brand kit' };

/**
 * A text field that saves on blur or Enter, so typing a label or description
 * does not write a draft per keystroke.
 */
const LabelField = ({
  value,
  placeholder,
  label,
  onCommit,
}: {
  value: string;
  placeholder: string;
  label: string;
  onCommit: (value: string) => void;
}) => {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  // Follow outside changes, such as Reset, unless someone is typing.
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  const commit = () => {
    // Originals can end in a newline (YAML block scalars), so compare trimmed.
    if (draft.trim() !== value.trim()) {
      onCommit(draft.trim());
    }
  };
  return (
    <TextField.Root
      size="1"
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      className={styles.labelField}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          commit();
        }
      }}
    />
  );
};

const StyleOptionsEditor = ({
  definition,
  entry,
  usage,
  canRename,
  onChange,
}: {
  definition: StyleDefinition;
  entry: BrandKitStyleEntry | undefined;
  usage: Record<string, number>;
  /** False for styles the brand kit defines: Edit style renames those. */
  canRename: boolean;
  onChange: (entry: BrandKitStyleEntry) => void;
}) => {
  const offered = offeredOptions(definition, entry);
  const nameOf = (option: StyleOption) =>
    entry?.labels?.[option.id] || option.originalLabel;
  // Definitions here are before the brand kit: `description` is the original.
  const descriptionOf = (option: StyleOption) =>
    entry?.descriptions?.[option.id] || option.description;
  // Withdrawn options that content uses, or that show as another option.
  const withdrawn = fixedOptions(definition).filter(
    (option) =>
      !offered.includes(option.id) &&
      ((usage[option.id] ?? 0) > 0 || entry?.fallbacks?.[option.id]) &&
      offered.length > 0,
  );
  return (
    <Flex direction="column" gap="2" className={styles.editor}>
      {canRename && (
        <Flex direction="column" gap="1">
          <Text size="1" color="gray">
            Name
          </Text>
          <LabelField
            value={entry?.label || definition.originalLabel}
            placeholder={definition.originalLabel}
            label={`Name for ${definition.originalLabel}`}
            onCommit={(label) => onChange({ ...entry, label })}
          />
          <Text size="1" color="gray">
            Description
          </Text>
          <LabelField
            value={entry?.description || definition.description}
            placeholder={definition.description || 'When to use this style'}
            label={`Description for ${definition.originalLabel}`}
            onCommit={(description) => onChange({ ...entry, description })}
          />
        </Flex>
      )}
      {fixedOptions(definition).length > 0 && (
        <OptionChips
          label={`${definition.originalLabel} options`}
          chips={fixedOptions(definition).map((option) => ({
            id: option.id,
            label: nameOf(option),
            description: descriptionOf(option) || undefined,
            on: offered.includes(option.id),
            note: usage[option.id] ? `${usage[option.id]}×` : undefined,
          }))}
          onToggle={(id, on) =>
            onChange(toggleOption(definition, entry, id, on, usage[id] ?? 0))
          }
          onRename={
            canRename
              ? (id, label) =>
                  onChange({
                    ...entry,
                    labels: { ...(entry?.labels ?? {}), [id]: label },
                  })
              : undefined
          }
        />
      )}
      {canRename && offered.length > 0 && (
        <details className={styles.optionDescriptions}>
          <summary>
            <Text size="1" color="gray">
              Option descriptions
            </Text>
          </summary>
          <Flex direction="column" gap="1" pt="1">
            {fixedOptions(definition)
              .filter((option) => offered.includes(option.id))
              .map((option) => (
                <Flex key={option.id} align="center" gap="2">
                  <Text size="1" className={styles.optionName}>
                    {nameOf(option)}
                  </Text>
                  <LabelField
                    value={descriptionOf(option)}
                    placeholder={option.description || 'When to use it'}
                    label={`Description for the ${option.originalLabel} option`}
                    onCommit={(description) =>
                      onChange({
                        ...entry,
                        descriptions: {
                          ...(entry?.descriptions ?? {}),
                          [option.id]: description,
                        },
                      })
                    }
                  />
                </Flex>
              ))}
          </Flex>
        </details>
      )}
      {/* Content using a withdrawn option shows another one instead. */}
      {withdrawn.map((option) => (
        <Flex
          key={option.id}
          align="center"
          gap="2"
          data-testid={`canvas-brand-kit-style-fallback-${definition.id}-${option.id}`}
        >
          <Text size="1" color="gray" className={styles.withdrawn}>
            {nameOf(option)}
          </Text>
          <Text size="1" color="gray">
            shows as
          </Text>
          <Select.Root
            size="1"
            value={entry?.fallbacks?.[option.id] ?? NO_FALLBACK}
            onValueChange={(next) => {
              const fallbacks = { ...(entry?.fallbacks ?? {}) };
              if (next === NO_FALLBACK) {
                delete fallbacks[option.id];
              } else {
                fallbacks[option.id] = next;
              }
              onChange({ ...entry, fallbacks });
            }}
          >
            <Select.Trigger
              aria-label={`What ${option.originalLabel} shows as`}
            />
            <Select.Content>
              <Select.Item value={NO_FALLBACK}>Nothing</Select.Item>
              {fixedOptions(definition)
                .filter((candidate) => offered.includes(candidate.id))
                .map((candidate) => (
                  <Select.Item key={candidate.id} value={candidate.id}>
                    {nameOf(candidate)}
                  </Select.Item>
                ))}
            </Select.Content>
          </Select.Root>
        </Flex>
      ))}
      {definition.tokens && (
        <Text size="1" color="gray">
          Plus brand kit colors
          {definition.tokens.folders.length > 0
            ? ` from ${definition.tokens.folders.join(', ')}`
            : ''}
          , set under Colors.
        </Text>
      )}
      {definition.custom && (
        <Text as="label" size="1">
          <Flex gap="2" align="center">
            <Checkbox
              size="1"
              checked={entry?.custom !== false}
              onCheckedChange={(checked) =>
                onChange({
                  ...entry,
                  custom: checked === true ? undefined : false,
                })
              }
            />
            Allow custom values (
            {definition.custom.units.join(', ') || 'numbers'})
          </Flex>
        </Text>
      )}
      {/* Editors can still pick what the AI assistant may not. */}
      <Text as="label" size="1">
        <Flex gap="2" align="center">
          <Checkbox
            size="1"
            checked={entry?.ai !== false}
            onCheckedChange={(checked) =>
              onChange({ ...entry, ai: checked === true ? undefined : false })
            }
          />
          AI assistant can use this style
        </Flex>
      </Text>
      {entry?.ai !== false && offered.length > 0 && (
        <details className={styles.optionDescriptions}>
          <summary>
            <Text size="1" color="gray">
              Options the AI assistant can use
            </Text>
          </summary>
          <Flex direction="column" gap="1" pt="1">
            {fixedOptions(definition)
              .filter((option) => offered.includes(option.id))
              .map((option) => (
                <Text as="label" size="1" key={option.id}>
                  <Flex gap="2" align="center">
                    <Checkbox
                      size="1"
                      checked={!entry?.ai_hidden?.includes(option.id)}
                      onCheckedChange={(checked) => {
                        const hidden = (entry?.ai_hidden ?? []).filter(
                          (id) => id !== option.id,
                        );
                        onChange({
                          ...entry,
                          ai_hidden:
                            checked === true ? hidden : [...hidden, option.id],
                        });
                      }}
                    />
                    {nameOf(option)}
                  </Flex>
                </Text>
              ))}
          </Flex>
        </details>
      )}
    </Flex>
  );
};

/** What differs from the style as defined; empty when nothing does. */
const summary = (
  definition: StyleDefinition,
  entry: BrandKitStyleEntry | undefined,
  offered: number,
) => {
  const total = fixedOptions(definition).length;
  // Withdrawn options keep their AI setting, but the count matches the
  // offered options the AI checkboxes list.
  const offeredIds = offeredOptions(definition, entry);
  const hiddenFromAi = (entry?.ai_hidden ?? []).filter((id) =>
    offeredIds.includes(id),
  ).length;
  return [
    total > 0 && offered === 0 && 'Not offered',
    offered > 0 && offered < total && `${offered} of ${total}`,
    (entry?.label || Object.keys(entry?.labels ?? {}).length > 0) && 'Renamed',
    (entry?.description || Object.keys(entry?.descriptions ?? {}).length > 0) &&
      'Described',
    entry?.custom === false && 'No custom values',
    entry?.ai === false
      ? 'Hidden from AI'
      : hiddenFromAi > 0 && `${hiddenFromAi} hidden from AI`,
  ]
    .filter(Boolean)
    .join(' · ');
};

/**
 * Which style options this site offers, what they are called, and what
 * withdrawn options show as. One brand per site: every page uses these.
 */
const BrandKitStylesSection = () => {
  const { data, isLoading } = useGetUnbrandedStylesQuery();
  const { data: usageData } = useGetStyleUsageQuery();
  const { styles: brandStyles, save, errorMessage } = useBrandKitStyles();
  const [open, setOpen] = useState<string | null>(null);
  // The style being defined: 'new', or a brand kit style's ID.
  const [defining, setDefining] = useState<string | null>(null);
  const [cssWarning, setCssWarning] = useState<string | null>(null);
  const dispatch = useAppDispatch();
  const { data: libraries } = useGetStyleLibrariesQuery();
  const published = libraries?.[OWN_LIBRARY.id];
  const { data: ownDraft } = useGetStyleLibraryAutoSaveQuery(OWN_LIBRARY.id, {
    skip: !published,
  });
  const [saveLibrary, saveLibraryState] = useSaveStyleLibraryMutation();
  const [updateDraft, updateDraftState] =
    useUpdateStyleLibraryAutoSaveMutation();
  const rebuildGlobalCss = useRebuildGlobalCss();
  // The global CSS as previews show it: the draft, else the published one.
  const { data: globalDraft } =
    useGetAssetLibraryAutoSaveQuery(GLOBAL_ASSET_LIBRARY);
  const { data: globalPublished } = useGetAssetLibraryQuery(
    GLOBAL_ASSET_LIBRARY,
    { skip: !globalDraft || globalDraft.data !== null },
  );
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);

  if (isLoading) {
    return <Spinner />;
  }
  if (!data?.active) {
    return (
      <Text size="1" color="gray">
        Component styles are not enabled on this site.
      </Text>
    );
  }

  const usage = usageData?.usage ?? {};
  // Custom properties options read that neither the global CSS nor a brand
  // kit color defines. Theme and module CSS is not visible, so only site
  // library styles are marked. Doctor reports the same for the published
  // global CSS.
  // @see \Drupal\canvas\Health\Doctor::runComponentStylesCheck()
  const globalCss = (globalDraft?.data ?? globalPublished)?.css.compiled;
  const undefinedProperties =
    globalCss === undefined
      ? {}
      : undefinedCustomProperties(
          data.styles,
          globalCss,
          (brandKit?.colors ?? []).map(({ cssVariable }) => cssVariable),
        );
  // Two extensions can use the same label; name the provider for those.
  const labelCounts = data.styles.reduce<Record<string, number>>(
    (counts, definition) => ({
      ...counts,
      [definition.originalLabel]: (counts[definition.originalLabel] ?? 0) + 1,
    }),
    {},
  );
  const change = (definition: StyleDefinition, entry: BrandKitStyleEntry) =>
    save(withEntry(brandStyles, definition, entry));
  // What the brand kit shows and edits: the draft, else the published one.
  const own = ownDraft?.data ?? published;
  const isSaving = saveLibraryState.isLoading || updateDraftState.isLoading;
  const saveError = (saveLibraryState.error ?? updateDraftState.error) as
    FetchBaseQueryError | undefined;
  const resetSaveState = () => {
    saveLibraryState.reset();
    updateDraftState.reset();
  };
  const usedCount = (styleId: string) =>
    Object.values(usage[styleId] ?? {}).reduce((sum, count) => sum + count, 0);
  // Saves a style to the brand kit's library, or deletes it, then builds CSS
  // for its classes.
  const define = async (styleId: string, style: LibraryStyle | null) => {
    const library: StyleLibrary = own ?? { ...OWN_LIBRARY, styles: {} };
    const next = { ...library, styles: { ...library.styles } };
    if (style) next.styles[styleId] = style;
    else delete next.styles[styleId];
    try {
      // A draft belongs to a library: publish an empty one the first time.
      if (!published) {
        await saveLibrary({
          library: { ...OWN_LIBRARY, styles: {} },
          isNew: true,
        }).unwrap();
      }
      // Reading the draft records the hash that saving it needs.
      const request = dispatch(
        stylesApi.endpoints.getStyleLibraryAutoSave.initiate(OWN_LIBRARY.id, {
          forceRefetch: true,
        }),
      );
      try {
        await request.unwrap();
      } finally {
        request.unsubscribe();
      }
      await updateDraft({
        id: OWN_LIBRARY.id,
        data: { styles: next.styles },
      }).unwrap();
    } catch {
      return;
    }
    setDefining(null);
    setOpen(style ? styleId : null);
    setCssWarning(null);
    try {
      await rebuildGlobalCss([
        ...Object.values(libraries ?? {}).filter(({ id }) => id !== next.id),
        next,
      ]);
    } catch (error) {
      setCssWarning(
        `The style is saved as a draft, but its CSS could not be built: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };
  const form = (styleId: string | null) => (
    <BrandKitStyleForm
      key={styleId ?? 'new'}
      style={styleId ? own?.styles[styleId] : undefined}
      categories={[...new Set(data.styles.map(({ category }) => category))]}
      isSaving={isSaving}
      error={getOptionalQueryErrorMessage(saveError) ?? undefined}
      usage={styleId ? usage[styleId] : undefined}
      deleteBlockedBy={
        styleId && usedCount(styleId) > 0
          ? `In use on ${usedCount(styleId)} ${usedCount(styleId) === 1 ? 'component' : 'components'}`
          : undefined
      }
      onSave={(style) =>
        define(
          styleId ??
            machineNameFor(
              style.label,
              data.styles.map(({ id }) => id),
            ),
          style,
        )
      }
      onDelete={
        styleId
          ? () => {
              // Usage counts published content only: drafts may use it.
              if (
                window.confirm(
                  `Delete “${own?.styles[styleId]?.label ?? styleId}”? Pages that use it lose this styling.`,
                )
              ) {
                define(styleId, null);
              }
            }
          : undefined
      }
      onCancel={() => {
        resetSaveState();
        setDefining(null);
      }}
    />
  );
  const reset = (styleId: string) => {
    const next: BrandKitStyles = { ...brandStyles };
    delete next[styleId];
    save(next);
  };

  return (
    <Flex direction="column" gap="3" data-testid="canvas-brand-kit-styles">
      <Flex align="center" gap="2">
        <Text size="1" color="gray">
          Options editors can pick
        </Text>
        <InfoTip label="About style options">
          <Flex direction="column" gap="2">
            <span>
              Click an option to turn it off. Double-click to rename it.
            </span>
            <span>
              Descriptions tell editors when to use a style or an option. They
              show when editors hover it.
            </span>
            <span>
              Pages that already use an option you turn off keep it. Pick what
              it shows as instead.
            </span>
            <span>
              The AI assistant can use every style and option unless you turn it
              off. Editors can still pick them, and pages keep them.
            </span>
          </Flex>
        </InfoTip>
        {data.permissions.administer && defining !== 'new' && (
          <Button
            size="1"
            variant="soft"
            ml="auto"
            data-testid="canvas-brand-kit-new-style"
            onClick={() => {
              resetSaveState();
              setDefining('new');
            }}
          >
            <PlusIcon />
            New style
          </Button>
        )}
      </Flex>
      {errorMessage && (
        <Callout.Root size="1" color="red">
          <Callout.Text>{errorMessage}</Callout.Text>
        </Callout.Root>
      )}
      {cssWarning && (
        <Callout.Root size="1" color="amber">
          <Callout.Text>{cssWarning}</Callout.Text>
        </Callout.Root>
      )}
      {defining === 'new' && form(null)}
      {groupByCategory(data.styles).map(({ category, styles: group }) => (
        <Flex key={category} direction="column" gap="1">
          <Text size="1" weight="bold">
            {category}
          </Text>
          {group.map((definition) => {
            const entry = brandStyles[definition.id];
            const offeredCount = offeredOptions(definition, entry).length;
            const used = usedCount(definition.id);
            const isOwn = own?.styles[definition.id] !== undefined;
            // Defined or changed in the brand kit, not published yet.
            const draftStyles = ownDraft?.data?.styles;
            const isDraft =
              isOwn &&
              draftStyles !== undefined &&
              JSON.stringify(draftStyles[definition.id] ?? null) !==
                JSON.stringify(published?.styles[definition.id] ?? null);
            const isOpen = open === definition.id;
            const missing =
              definition.providerType === 'site'
                ? [
                    ...new Set(
                      Object.values(
                        undefinedProperties[definition.id] ?? {},
                      ).flat(),
                    ),
                  ]
                : [];
            return (
              <div
                key={definition.id}
                className={styles.style}
                data-testid={`canvas-brand-kit-style-${definition.id}`}
              >
                <button
                  type="button"
                  className={styles.styleHeader}
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : definition.id)}
                >
                  {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  <Text size="1" className={styles.styleName}>
                    {entry?.label || definition.originalLabel}
                    {labelCounts[definition.originalLabel] > 1 && (
                      <Text color="gray"> ({definition.providerLabel})</Text>
                    )}
                  </Text>
                  {isDraft && (
                    <Badge
                      size="1"
                      color="gray"
                      title="Not published yet: publish it in Review changes"
                    >
                      Draft
                    </Badge>
                  )}
                  {missing.length > 0 && (
                    <Badge
                      size="1"
                      color="amber"
                      title={`Options read ${missing.join(', ')}, which neither the global CSS nor a brand kit color defines, so they have no effect. Define ${missing.length === 1 ? 'it' : 'them'} on :root or in @theme static in the global CSS, or as a brand kit color.`}
                      data-testid={`canvas-brand-kit-style-undefined-${definition.id}`}
                      className={styles.undefined}
                    >
                      <span>Undefined {missing.join(', ')}</span>
                    </Badge>
                  )}
                  <Text
                    size="1"
                    color={offeredCount === 0 ? 'amber' : 'gray'}
                    className={styles.summary}
                  >
                    {summary(definition, entry, offeredCount)}
                  </Text>
                  {used > 0 && (
                    <Text size="1" color="gray" className={styles.uses}>
                      Used {used}×
                    </Text>
                  )}
                </button>
                {isOpen && defining === definition.id && form(definition.id)}
                {isOpen && defining !== definition.id && (
                  <>
                    <StyleOptionsEditor
                      definition={definition}
                      entry={entry}
                      usage={usage[definition.id] ?? {}}
                      canRename={!isOwn}
                      onChange={(next) => change(definition, next)}
                    />
                    {(entry || (isOwn && data.permissions.administer)) && (
                      <Flex gap="4" className={styles.reset}>
                        {isOwn && data.permissions.administer && (
                          <Button
                            size="1"
                            variant="ghost"
                            onClick={() => {
                              resetSaveState();
                              setDefining(definition.id);
                            }}
                          >
                            Edit style
                          </Button>
                        )}
                        {entry && (
                          <Button
                            size="1"
                            variant="ghost"
                            color="gray"
                            title="Turn every option back on, and undo renames, descriptions and AI settings"
                            onClick={() => reset(definition.id)}
                          >
                            Reset
                          </Button>
                        )}
                      </Flex>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </Flex>
      ))}
    </Flex>
  );
};

export default BrandKitStylesSection;
