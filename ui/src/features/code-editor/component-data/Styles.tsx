import { useMemo, useState } from 'react';
import {
  InfoCircledIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Code,
  Flex,
  RadioGroup,
  Select,
  Switch,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  selectCodeComponentProperty,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import { groupByCategory, matchesFilter } from '@/features/styles/styleUtils';
import { useStyleDefinitions } from '@/features/styles/useComponentStyles';

import type { CodeComponent } from '@/types/CodeComponent';
import type { StyleDefinition, StyleLimit } from '@/types/Styles';

/** Prop names reserved for components that accept styles. */
export const RESERVED_STYLE_PROP_NAMES = ['className', 'style'];
const RENAME_GUIDE =
  'https://project.pages.drupalcode.org/canvas/code-components/styles#rename-a-reserved-prop';
const CLASS_NAME_SNIPPET = "className={cn('…', className)}";

const PROVIDER_BADGES: Record<StyleDefinition['providerType'], string> = {
  site: 'Site style library',
  theme: 'Theme',
  module: 'Module',
};

/** Whether every option sets `class` or `style`, so `className` covers it. */
const onlySetsClassOrStyle = (definition: StyleDefinition) =>
  definition.options.every((option) =>
    ['class', 'style'].includes(option.attribute),
  );

const optionSummary = (definition: StyleDefinition) =>
  definition.options.map((option) => option.label).join(' · ');

// Part IDs can't contain a colon.
const ROOT = ':root';
type Part = NonNullable<CodeComponent['styleParts']>[string];

/** A part's styles and limits, from either shape the part can have. */
const storedPart = (part: Part) =>
  Array.isArray(part.styles)
    ? { styles: part.styles, limits: part.limits ?? {} }
    : {
        styles: Object.keys(part.styles),
        limits: Object.fromEntries(
          Object.entries(part.styles).filter(([, limit]) => limit !== null),
        ) as Record<string, StyleLimit>,
      };

/** "Small print" is the part `small_print`; taken IDs get a number. */
const partIdFor = (label: string, taken: string[]) => {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^[^a-z]+|_+$/g, '') || 'part';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
};

/**
 * Checks or unchecks one choice in a limit: a fixed option, a brand kit
 * color folder, or custom values. A limit that allows everything is no limit.
 *
 * @returns
 *   The limit, or undefined when it no longer narrows anything.
 */
export function withChoice(
  definition: StyleDefinition,
  limit: StyleLimit | undefined,
  choice: { option: string } | { folder: string } | { custom: true },
  checked: boolean,
): StyleLimit | undefined {
  const next: StyleLimit = { ...limit };
  const toggle = (all: string[], current: string[] | undefined, id: string) => {
    const list = (current ?? all).filter((item) => item !== id);
    const updated = checked
      ? all.filter((item) => list.includes(item) || item === id)
      : list;
    return updated.length === all.length ? undefined : updated;
  };
  if ('option' in choice) {
    next.options = toggle(
      definition.options.filter((o) => o.kind === 'option').map((o) => o.id),
      limit?.options,
      choice.option,
    );
  } else if ('folder' in choice) {
    next.folders = toggle(
      [...new Set(definition.options.map((o) => o.folder ?? ''))].filter(
        Boolean,
      ),
      limit?.folders,
      choice.folder,
    );
  } else {
    next.custom = checked ? undefined : false;
  }
  const kept = Object.fromEntries(
    Object.entries(next).filter(([, value]) => value !== undefined),
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * Component data > Styles: which core Style API styles this code component
 * accepts. Saving creates a new component version; existing instances keep
 * their version until upgraded.
 */
export default function Styles() {
  const dispatch = useAppDispatch();
  const accepted = useAppSelector(selectCodeComponentProperty('styles')) ?? [];
  const props = useAppSelector(selectCodeComponentProperty('props'));
  const sourceCodeJs = useAppSelector(
    selectCodeComponentProperty('sourceCodeJs'),
  );
  const styleLimits =
    useAppSelector(selectCodeComponentProperty('styleLimits')) ?? {};
  const parts = useAppSelector(selectCodeComponentProperty('styleParts')) ?? {};
  const { active, definitions } = useStyleDefinitions();
  const [filter, setFilter] = useState('');
  // The element whose styles are listed: the component, or one of its parts.
  const [element, setElement] = useState(ROOT);
  const [newPart, setNewPart] = useState<string | null>(null);
  const [limiting, setLimiting] = useState<string | null>(null);
  const part = element === ROOT ? undefined : parts[element];
  // Turning styles on starts with "Selected styles" and nothing selected yet.
  const [enabledLocally, setEnabledLocally] = useState(false);

  const all = useMemo(() => Object.values(definitions), [definitions]);
  const acceptsStyles =
    enabledLocally || accepted === '*' || accepted.length > 0;
  const mode = accepted === '*' ? 'all' : 'selected';
  const selected = accepted === '*' ? [] : accepted;

  const setAccepted = (next: '*' | string[]) =>
    dispatch(setCodeComponentProperty(['styles', next]));
  const setParts = (next: NonNullable<CodeComponent['styleParts']>) =>
    dispatch(setCodeComponentProperty(['styleParts', next]));
  const setPart = (id: string, next: ReturnType<typeof storedPart>) =>
    setParts({ ...parts, [id]: { label: parts[id].label, ...next } });

  // What the listed element accepts, and its limits.
  const listed = part ? storedPart(part).styles : selected;
  const limits = part ? storedPart(part).limits : styleLimits;
  const setLimit = (styleId: string, limit: StyleLimit | undefined) => {
    const next = { ...limits };
    if (limit) next[styleId] = limit;
    else delete next[styleId];
    if (part) setPart(element, { styles: listed, limits: next });
    else dispatch(setCodeComponentProperty(['styleLimits', next]));
  };

  if (!active) {
    return (
      <Text as="p" size="1" color="gray" my="3">
        Component styles are not enabled on this site.
      </Text>
    );
  }

  const hasParts = Object.keys(parts).length > 0;
  const reserved = props.filter(
    (prop) =>
      (acceptsStyles && RESERVED_STYLE_PROP_NAMES.includes(prop.name)) ||
      (hasParts && prop.name === 'styleParts'),
  );
  const ignoresClassName = acceptsStyles && !/\bclassName\b/.test(sourceCodeJs);

  const visible = all.filter((definition) => matchesFilter(definition, filter));
  // Parts receive `className` and `style` only.
  const needsCode = part ? [] : visible.filter((d) => !onlySetsClassOrStyle(d));
  const groups = groupByCategory(visible.filter(onlySetsClassOrStyle));

  const toggle = (styleId: string, checked: boolean) => {
    const next = checked
      ? [...listed, styleId]
      : listed.filter((id) => id !== styleId);
    const { [styleId]: _dropped, ...kept } = limits;
    if (part) {
      setPart(element, { styles: next, limits: checked ? limits : kept });
      return;
    }
    setAccepted(next);
    if (!checked && _dropped) {
      dispatch(setCodeComponentProperty(['styleLimits', kept]));
    }
  };
  const isAccepted = (definition: StyleDefinition) =>
    listed.includes(definition.id) ||
    (!part && mode === 'all' && onlySetsClassOrStyle(definition));

  // A checked style's choices, to narrow on this element.
  const limitEditor = (definition: StyleDefinition) => {
    const limit = limits[definition.id];
    const fixed = definition.options.filter((o) => o.kind === 'option');
    const folders = [
      ...new Set(definition.options.map((o) => o.folder ?? '')),
    ].filter(Boolean);
    const choice = (
      key: string,
      label: string,
      checked: boolean,
      which: Parameters<typeof withChoice>[2],
      lastOne: boolean,
    ) => (
      <Text as="label" size="1" key={key}>
        <Flex gap="1" align="center">
          <Checkbox
            size="1"
            checked={checked}
            // Keep at least one choice: unchecking the style removes it.
            disabled={checked && lastOne}
            onCheckedChange={(next) =>
              setLimit(
                definition.id,
                withChoice(definition, limit, which, next === true),
              )
            }
          />
          {label}
        </Flex>
      </Text>
    );
    const allowedOptions = fixed.filter(
      (o) => !limit?.options || limit.options.includes(o.id),
    );
    const allowedFolders = folders.filter(
      (f) => !limit?.folders || limit.folders.includes(f),
    );
    return (
      <Flex
        direction="column"
        gap="1"
        pl="5"
        data-testid={`canvas-code-editor-style-limit-${definition.id}`}
      >
        {fixed.length > 0 && (
          <Flex gap="3" wrap="wrap">
            {fixed.map((option) =>
              choice(
                option.id,
                option.label,
                allowedOptions.includes(option),
                { option: option.id },
                allowedOptions.length === 1 && allowedFolders.length === 0,
              ),
            )}
          </Flex>
        )}
        {folders.length > 0 && (
          <Flex gap="3" wrap="wrap">
            {folders.map((folder) =>
              choice(
                `folder:${folder}`,
                `${folder} colors`,
                allowedFolders.includes(folder),
                { folder },
                allowedFolders.length === 1 && allowedOptions.length === 0,
              ),
            )}
          </Flex>
        )}
        {definition.custom && (
          <Flex gap="3">
            {choice(
              'custom',
              'Custom values',
              limit?.custom !== false,
              { custom: true },
              false,
            )}
          </Flex>
        )}
      </Flex>
    );
  };
  // "3 of 5 options", or "All options".
  const limitSummary = (definition: StyleDefinition) => {
    const limit = limits[definition.id];
    if (!limit) return 'All options';
    const fixed = definition.options.filter((o) => o.kind === 'option');
    return [
      limit.options && `${limit.options.length} of ${fixed.length} options`,
      limit.folders && `${limit.folders.join(', ')} colors`,
      limit.colors && limit.colors.join(', '),
      limit.custom === false && 'no custom values',
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const row = (definition: StyleDefinition, snippet?: string) => (
    <Flex
      key={definition.id}
      direction="column"
      gap="1"
      data-testid={`canvas-code-editor-style-${definition.id}`}
    >
      <Flex align="center" justify="between" gap="2">
        <Text as="label" size="1">
          <Flex gap="2" align="center">
            <Checkbox
              size="1"
              disabled={
                !part && mode === 'all' && onlySetsClassOrStyle(definition)
              }
              checked={isAccepted(definition)}
              onCheckedChange={(checked) =>
                toggle(definition.id, checked === true)
              }
            />
            {definition.label}
          </Flex>
        </Text>
        <Badge
          size="1"
          color="gray"
          variant="soft"
          title={PROVIDER_BADGES[definition.providerType]}
        >
          {definition.providerLabel}
        </Badge>
      </Flex>
      <Text size="1" color="gray">
        {snippet ? (
          <>
            Sets {definition.options[0]?.attribute}.{' '}
            <Code size="1">{snippet}</Code>
          </>
        ) : (
          optionSummary(definition)
        )}
      </Text>
      {/* "All" can't carry limits: the list can. */}
      {listed.includes(definition.id) && (
        <>
          <Button
            size="1"
            variant="ghost"
            style={{ alignSelf: 'flex-start' }}
            aria-expanded={limiting === definition.id}
            onClick={() =>
              setLimiting(limiting === definition.id ? null : definition.id)
            }
          >
            Offer: {limitSummary(definition)}
          </Button>
          {limiting === definition.id && limitEditor(definition)}
        </>
      )}
    </Flex>
  );

  const partSnippet = (id: string) =>
    `className={cn('…', styleParts?.${id}?.className)} style={styleParts?.${id}?.style}`;
  const referencesPart = (id: string) =>
    new RegExp(`styleParts\\??\\.${id}\\b`).test(sourceCodeJs);

  return (
    <Flex
      direction="column"
      gap="3"
      my="3"
      data-testid="canvas-code-editor-styles"
    >
      {/* The component, or one of the elements inside it. */}
      <Flex gap="2" align="center">
        <Select.Root
          size="1"
          value={part ? element : ROOT}
          onValueChange={(next) => {
            setElement(next);
            setLimiting(null);
          }}
        >
          <Select.Trigger
            aria-label="Styles for"
            style={{ flex: 1 }}
            data-testid="canvas-code-editor-style-element"
          />
          <Select.Content>
            <Select.Item value={ROOT}>Component</Select.Item>
            {hasParts && <Select.Separator />}
            {Object.entries(parts).map(([id, { label }]) => (
              <Select.Item key={id} value={id}>
                {label}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
        <Button size="1" variant="soft" onClick={() => setNewPart('')}>
          <PlusIcon />
          Add part
        </Button>
      </Flex>

      {newPart !== null && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const label = newPart.trim();
            if (!label) return;
            const id = partIdFor(label, Object.keys(parts));
            setParts({ ...parts, [id]: { label, styles: [], limits: {} } });
            setElement(id);
            setNewPart(null);
          }}
        >
          <Flex direction="column" gap="1">
            <Text size="1" color="gray">
              A part is an element inside the component with styles of its own,
              such as a button.
            </Text>
            <Flex gap="2" align="center">
              <TextField.Root
                size="1"
                autoFocus
                value={newPart}
                placeholder="Part name, such as Button"
                aria-label="Part name"
                style={{ flex: 1 }}
                onChange={(event) => setNewPart(event.target.value)}
              />
              <Button size="1" type="submit" disabled={!newPart.trim()}>
                Add
              </Button>
              <Button
                size="1"
                variant="ghost"
                color="gray"
                type="button"
                onClick={() => setNewPart(null)}
              >
                Cancel
              </Button>
            </Flex>
          </Flex>
        </form>
      )}

      {reserved.map((prop) => (
        <Callout.Root key={prop.id} size="1" color="red" variant="surface">
          <Callout.Text>
            The prop &quot;{prop.name}&quot; is reserved for components that
            accept styles. Rename it.{' '}
            <a href={RENAME_GUIDE} target="_blank" rel="noreferrer">
              How to rename a prop
            </a>
          </Callout.Text>
        </Callout.Root>
      ))}

      {part ? (
        <Flex
          direction="column"
          gap="2"
          data-testid={`canvas-code-editor-style-part-${element}`}
        >
          <Flex gap="2" align="center">
            <TextField.Root
              size="1"
              value={part.label}
              aria-label="Part name"
              style={{ flex: 1 }}
              onChange={(event) =>
                setParts({
                  ...parts,
                  [element]: { ...part, label: event.target.value },
                })
              }
            />
            <Button
              size="1"
              variant="ghost"
              color="red"
              onClick={() => {
                const rest = { ...parts };
                delete rest[element];
                setParts(rest);
                setElement(ROOT);
              }}
            >
              Remove part
            </Button>
          </Flex>
          <Text size="1" color="gray">
            Apply <Code size="1">styleParts?.{element}?.className</Code> and{' '}
            <Code size="1">style</Code> on the element.
            {!referencesPart(element) && ' The code doesn’t reference it yet.'}
          </Text>
          <Flex gap="2" align="center">
            <Code size="1" style={{ overflowWrap: 'anywhere' }}>
              {partSnippet(element)}
            </Code>
            <Button
              size="1"
              variant="ghost"
              onClick={() =>
                navigator.clipboard?.writeText(partSnippet(element))
              }
            >
              Copy
            </Button>
          </Flex>
        </Flex>
      ) : (
        <>
          <Flex direction="column" gap="1">
            <Text as="label" size="2" weight="medium">
              <Flex gap="2" align="center">
                <Switch
                  size="1"
                  checked={acceptsStyles}
                  aria-label="Accept styles"
                  onCheckedChange={(checked) => {
                    setEnabledLocally(checked);
                    if (!checked) setAccepted([]);
                  }}
                />
                Accept styles
              </Flex>
            </Text>
            <Text size="1" color="gray">
              Apply <Code size="1">className</Code> and{' '}
              <Code size="1">style</Code> on your root element.
            </Text>
          </Flex>

          {ignoresClassName && (
            <Callout.Root
              size="1"
              color="gray"
              variant="surface"
              data-testid="canvas-code-editor-classname-hint"
            >
              <Callout.Icon>
                <InfoCircledIcon />
              </Callout.Icon>
              <Flex direction="column" gap="1">
                <Callout.Text>
                  This component never references{' '}
                  <Code size="1">className</Code>, so styles may not apply.
                </Callout.Text>
                <Flex gap="2" align="center">
                  <Code size="1">{CLASS_NAME_SNIPPET}</Code>
                  <Button
                    size="1"
                    variant="ghost"
                    onClick={() =>
                      navigator.clipboard?.writeText(CLASS_NAME_SNIPPET)
                    }
                  >
                    Copy
                  </Button>
                </Flex>
              </Flex>
            </Callout.Root>
          )}
        </>
      )}

      {(part || acceptsStyles) && (
        <>
          {!part && (
            <RadioGroup.Root
              size="1"
              value={mode}
              onValueChange={(value) =>
                setAccepted(
                  value === 'all'
                    ? '*'
                    : // Start from what "All" covered, so nothing is lost.
                      all.filter(onlySetsClassOrStyle).map(({ id }) => id),
                )
              }
            >
              <RadioGroup.Item value="all">
                All styles, including ones added later
              </RadioGroup.Item>
              <RadioGroup.Item value="selected">
                Selected styles
              </RadioGroup.Item>
            </RadioGroup.Root>
          )}

          <TextField.Root
            size="1"
            value={filter}
            placeholder="Search styles"
            aria-label="Search styles"
            onChange={(event) => setFilter(event.target.value)}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon />
            </TextField.Slot>
          </TextField.Root>

          {groups.map(({ category, styles }) => (
            <Flex key={category} direction="column" gap="2">
              <Flex justify="between" align="center">
                <Text size="1" weight="bold">
                  {category}
                </Text>
                {(part || mode === 'selected') && (
                  <Button
                    size="1"
                    variant="ghost"
                    onClick={() => {
                      const next = [
                        ...new Set([...listed, ...styles.map((d) => d.id)]),
                      ];
                      if (part) setPart(element, { styles: next, limits });
                      else setAccepted(next);
                    }}
                  >
                    Select all
                  </Button>
                )}
              </Flex>
              {styles.map((definition) => row(definition))}
            </Flex>
          ))}

          {needsCode.length > 0 && (
            <Flex direction="column" gap="2">
              <Text size="1" weight="bold">
                Needs code
              </Text>
              {needsCode.map((definition) =>
                row(
                  definition,
                  `${definition.options[0]?.attribute}={useStyleOptions().${definition.id}}`,
                ),
              )}
            </Flex>
          )}
        </>
      )}
    </Flex>
  );
}
