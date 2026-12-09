import { useMemo, useState } from 'react';
import { Cross2Icon, InfoCircledIcon, PlusIcon } from '@radix-ui/react-icons';
import {
  Button,
  Callout,
  Checkbox,
  Code,
  DropdownMenu,
  Flex,
  IconButton,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import InfoTip from '@/components/InfoTip';
import {
  selectCodeComponentProperty,
  setCodeComponentProperty,
} from '@/features/code-editor/codeEditorSlice';
import OptionChips from '@/features/styles/OptionChips';
import { groupByCategory, machineNameFor } from '@/features/styles/styleUtils';
import { useStyleDefinitions } from '@/features/styles/useComponentStyles';
import { useGetUnbrandedStylesQuery } from '@/services/styles';

import type { OptionChip } from '@/features/styles/OptionChips';
import type { CodeComponent } from '@/types/CodeComponent';
import type { StyleDefinition, StyleLimit } from '@/types/Styles';

import styles from './Styles.module.css';

/** Prop names reserved for components that accept styles. */
export const RESERVED_STYLE_PROP_NAMES = ['className', 'style', 'styleParts'];
const RENAME_GUIDE =
  'https://project.pages.drupalcode.org/canvas/code-components/styles#rename-a-reserved-prop';
const CLASS_NAME_SNIPPET = "className={cn('…', className)}";
const HIDDEN_HERE =
  'This site’s brand kit turns it off. Other sites may offer it.';

/**
 * Code that sets a style's attribute. `useStyleOptions()` returns option IDs,
 * so options whose value differs from their ID are mapped to the value.
 */
export const attributeSnippet = (definition: StyleDefinition) => {
  const read = `useStyleOptions().${definition.id}`;
  const options = definition.options.filter(({ kind }) => kind === 'option');
  const mapped = options.some(({ id, value }) => id !== value)
    ? `${JSON.stringify(Object.fromEntries(options.map(({ id, value }) => [id, value])))}[${read}]`
    : read;
  return `${definition.options[0]?.attribute}={${mapped}}`;
};

/** Whether every option sets `class` or `style`, so `className` covers it. */
const onlySetsClassOrStyle = (definition: StyleDefinition) =>
  definition.options.every((option) =>
    ['class', 'style'].includes(option.attribute),
  );

// Part IDs can't contain a colon.
const ROOT = ':root';
type Part = NonNullable<CodeComponent['styleParts']>[string];

/** A part's styles and limits. */
const storedPart = (part: Part) => ({
  styles: part.styles,
  limits: part.limits ?? {},
});

/** Brand kit color folder names match regardless of case, as on the server. */
const sameFolder = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/**
 * Checks or unchecks one choice in a limit: a fixed option, a brand kit
 * color folder, or custom values. IDs this site doesn't know, such as another
 * theme's options or another site's folders, are kept. A limit that allows
 * every known choice and names nothing else is no limit.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::inFolders()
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
  const toggle = (
    all: string[],
    current: string[] | undefined,
    id: string,
    same = (a: string, b: string) => a === b,
  ) => {
    const has = (list: string[], item: string) =>
      list.some((other) => same(other, item));
    const unknown = (current ?? []).filter((item) => !has(all, item));
    const known = all.filter((item) =>
      same(item, id) ? checked : has(current ?? all, item),
    );
    return unknown.length === 0 && known.length === all.length
      ? undefined
      : [...known, ...unknown];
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
      sameFolder,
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
 * Marks a style advanced, or not. Advanced styles are listed in the Style
 * tab's "+" menus until set.
 *
 * @returns
 *   The limit, or undefined when it no longer says anything.
 */
export function withAdvanced(
  limit: StyleLimit | undefined,
  advanced: boolean,
): StyleLimit | undefined {
  const next: StyleLimit = { ...limit };
  if (advanced) next.advanced = true;
  else delete next.advanced;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * A style's choices on one element, as chips: fixed options, brand kit color
 * folders, and custom values. The last fixed option or folder stays on:
 * removing the style is how to offer none. A fixed option's chip carries the
 * option's description.
 *
 * @param definition
 *   The style before the brand kit: a component's limit applies on every site.
 * @param limit
 *   The component's limit for the style, if any.
 * @param offered
 *   The style as this site offers it. When given, choices this site's brand
 *   kit turns off are marked "hidden here", and stay toggleable.
 */
export function limitChips(
  definition: StyleDefinition,
  limit: StyleLimit | undefined,
  offered?: StyleDefinition,
): OptionChip[] {
  const fixed = definition.options.filter((o) => o.kind === 'option');
  const folders = [
    ...new Set(definition.options.map((o) => o.folder ?? '')),
  ].filter(Boolean);
  const hiddenHere = { note: 'hidden here', title: HIDDEN_HERE };
  const chips: OptionChip[] = [
    ...fixed.map((option) => ({
      id: `option:${option.id}`,
      label: option.label,
      description: option.description || undefined,
      on: !limit?.options || limit.options.includes(option.id),
      ...(offered && option.id in offered.notOffered ? hiddenHere : {}),
    })),
    ...folders.map((folder) => ({
      id: `folder:${folder}`,
      label: folder,
      swatch: definition.options.find((o) => o.folder === folder)?.swatch,
      on:
        !limit?.folders ||
        limit.folders.some((name) => sameFolder(name, folder)),
    })),
  ];
  const lastOn = chips.filter((chip) => chip.on);
  if (lastOn.length === 1) {
    lastOn[0].disabled = true;
    lastOn[0].title = 'At least one option stays on';
  }
  if (definition.custom) {
    chips.push({
      id: 'custom',
      label: 'Custom',
      on: limit?.custom !== false,
      title: 'Editors can enter their own value',
      ...(offered && !offered.custom ? hiddenHere : {}),
    });
  }
  return chips;
}

/** The limit choice a chip stands for. */
const choiceOf = (chipId: string): Parameters<typeof withChoice>[2] =>
  chipId === 'custom'
    ? { custom: true }
    : chipId.startsWith('folder:')
      ? { folder: chipId.slice('folder:'.length) }
      : { option: chipId.slice('option:'.length) };

/**
 * Component data > Styles: which core Style API styles this code component
 * and its parts accept, and which of each style's options they offer.
 * Saving creates a new component version; existing instances keep their
 * version until upgraded.
 *
 * Choices come from every style and option the site's extensions define,
 * before the brand kit, because limits travel with the component to other
 * sites. The brand kit only adds hints.
 *
 * @see \Drupal\canvas\Style\ComponentStyles::forComponent()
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
  // This site's brand kit: hints only.
  const { definitions: offered, hiddenStyles } = useStyleDefinitions();
  const { data: unbranded, isError } = useGetUnbrandedStylesQuery();
  const active = Boolean(unbranded?.active);
  const definitions = useMemo(
    () => Object.fromEntries((unbranded?.styles ?? []).map((d) => [d.id, d])),
    [unbranded],
  );
  // The element whose styles are listed: the component, or one of its parts.
  const [element, setElement] = useState(ROOT);
  const [newPart, setNewPart] = useState<string | null>(null);
  const part = element === ROOT ? undefined : parts[element];

  const all = useMemo(() => Object.values(definitions), [definitions]);
  // "Every style" covers the ones that need no code, including later ones.
  const everyStyle = accepted === '*';
  const covered = all.filter(onlySetsClassOrStyle).map(({ id }) => id);

  const setAccepted = (next: '*' | string[]) =>
    dispatch(setCodeComponentProperty(['styles', next]));
  const setParts = (next: NonNullable<CodeComponent['styleParts']>) =>
    dispatch(setCodeComponentProperty(['styleParts', next]));
  const setPart = (id: string, next: ReturnType<typeof storedPart>) =>
    setParts({ ...parts, [id]: { label: parts[id].label, ...next } });

  // What the listed element accepts, and its limits. Narrowing "every style"
  // turns it into the list it covers.
  const listed = part
    ? storedPart(part).styles
    : everyStyle
      ? covered
      : accepted;
  const limits = part ? storedPart(part).limits : styleLimits;
  const setListed = (next: string[], nextLimits: typeof limits) => {
    if (part) {
      setPart(element, { styles: next, limits: nextLimits });
      return;
    }
    setAccepted(next);
    dispatch(setCodeComponentProperty(['styleLimits', nextLimits]));
  };
  const setLimit = (styleId: string, limit: StyleLimit | undefined) => {
    const next = { ...limits };
    if (limit) next[styleId] = limit;
    else delete next[styleId];
    setListed(listed, next);
  };
  const add = (styleId: string) => setListed([...listed, styleId], limits);
  const remove = (styleId: string) => {
    const next = { ...limits };
    delete next[styleId];
    setListed(
      listed.filter((id) => id !== styleId),
      next,
    );
  };

  // Until the definitions load, there is nothing to list or narrow.
  if (!unbranded && !isError) {
    return null;
  }
  if (!active) {
    return (
      <Text as="p" size="1" color="gray" my="3">
        Component styles are not enabled on this site.
      </Text>
    );
  }

  const acceptsStyles = listed.length > 0 && !part;
  // Like the server and `canvas validate`: all three names, once anything
  // accepts styles.
  // @see \Drupal\canvas\Entity\JavaScriptComponent::validateStyles()
  const reserved =
    everyStyle ||
    accepted.length > 0 ||
    Object.values(parts).some((p) => storedPart(p).styles.length > 0)
      ? props.filter((prop) => RESERVED_STYLE_PROP_NAMES.includes(prop.name))
      : [];
  const ignoresClassName = acceptsStyles && !/\bclassName\b/.test(sourceCodeJs);

  const chosen = listed.map((id) => definitions[id]).filter(Boolean);
  // Parts receive `className` and `style` only. Styles this site's brand kit
  // hides aren't offered, but stay when listed.
  const addable = all.filter(
    (definition) =>
      !listed.includes(definition.id) &&
      !(definition.id in hiddenStyles) &&
      (!part || onlySetsClassOrStyle(definition)),
  );
  const addGroups = groupByCategory(addable.filter(onlySetsClassOrStyle));
  const needsCode = addable.filter((d) => !onlySetsClassOrStyle(d));

  const partSnippet = (id: string) =>
    `className={cn('…', styleParts?.${id}?.className)} style={styleParts?.${id}?.style}`;
  const referencesPart = (id: string) =>
    new RegExp(`styleParts\\??\\.${id}\\b`).test(sourceCodeJs);
  const copyable = (snippet: string) => (
    <Flex gap="2" align="center">
      <Code size="1" className={styles.snippet}>
        {snippet}
      </Code>
      <Button
        size="1"
        variant="ghost"
        onClick={() => navigator.clipboard?.writeText(snippet)}
      >
        Copy
      </Button>
    </Flex>
  );

  return (
    <Flex
      direction="column"
      gap="3"
      my="3"
      data-testid="canvas-code-editor-styles"
    >
      {/* The component, and the elements inside it. */}
      <div
        role="group"
        aria-label="Styles for"
        className={styles.elements}
        data-testid="canvas-code-editor-style-element"
      >
        {[
          [ROOT, 'Component'],
          ...Object.entries(parts).map(([id, p]) => [id, p.label]),
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={element === id || undefined}
            className={styles.element}
            onClick={() => setElement(id)}
          >
            {label || id}
          </button>
        ))}
        <Button size="1" variant="ghost" onClick={() => setNewPart('')}>
          <PlusIcon />
          Part
        </Button>
        <InfoTip label="About parts">
          A part is an element inside the component, like a button, that editors
          style on its own.
        </InfoTip>
      </div>

      {newPart !== null && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const label = newPart.trim();
            if (!label) return;
            const id = machineNameFor(label, Object.keys(parts));
            setParts({ ...parts, [id]: { label, styles: [], limits: {} } });
            setElement(id);
            setNewPart(null);
          }}
        >
          <Flex gap="2" align="center">
            <TextField.Root
              size="1"
              autoFocus
              value={newPart}
              placeholder="Part name, such as Button"
              aria-label="Part name"
              style={{ flex: 1 }}
              onChange={(event) => setNewPart(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setNewPart(null);
              }}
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
        </form>
      )}

      {reserved.map((prop) => (
        <Callout.Root key={prop.id} size="1" color="red" variant="surface">
          <Callout.Text>
            &quot;{prop.name}&quot; is reserved for styles. Rename this prop.{' '}
            <a href={RENAME_GUIDE} target="_blank" rel="noreferrer">
              How
            </a>
          </Callout.Text>
        </Callout.Root>
      ))}

      {part && (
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
          {/* Open until the code applies the part. */}
          <details
            className={styles.howTo}
            open={!referencesPart(element) || undefined}
          >
            <summary>
              <Text size="1" color="gray">
                {referencesPart(element)
                  ? 'How to apply'
                  : 'The code doesn’t apply this part yet'}
              </Text>
            </summary>
            {copyable(partSnippet(element))}
          </details>
        </Flex>
      )}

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
              Styles won&apos;t show until the root element uses{' '}
              <Code size="1">className</Code>.
            </Callout.Text>
            {copyable(CLASS_NAME_SNIPPET)}
          </Flex>
        </Callout.Root>
      )}

      {chosen.length === 0 && (
        <Text size="1" color="gray">
          No styles yet. Add the ones editors can change.
        </Text>
      )}

      {chosen.length > 0 && (
        <ul className={styles.chosen}>
          {chosen.map((definition) => (
            <li
              key={definition.id}
              className={styles.style}
              data-testid={`canvas-code-editor-style-${definition.id}`}
            >
              <div className={styles.styleHeader}>
                <Text
                  size="1"
                  title={definition.description}
                  className={styles.styleLabel}
                >
                  {definition.label}
                </Text>
                {definition.id in hiddenStyles && (
                  <Text size="1" color="gray" title={HIDDEN_HERE}>
                    Hidden on this site
                  </Text>
                )}
                <Text
                  as="label"
                  size="1"
                  title="Editors add it from its group's + menu until it is set"
                >
                  <Flex gap="1" align="center">
                    <Checkbox
                      size="1"
                      aria-label={`${definition.label} is advanced`}
                      checked={limits[definition.id]?.advanced === true}
                      onCheckedChange={(checked) =>
                        setLimit(
                          definition.id,
                          withAdvanced(limits[definition.id], checked === true),
                        )
                      }
                    />
                    Advanced
                  </Flex>
                </Text>
                <IconButton
                  size="1"
                  variant="ghost"
                  color="gray"
                  className={styles.remove}
                  aria-label={`Remove ${definition.label}`}
                  onClick={() => remove(definition.id)}
                >
                  <Cross2Icon />
                </IconButton>
              </div>
              <OptionChips
                label={`${definition.label} options`}
                chips={limitChips(
                  definition,
                  limits[definition.id],
                  offered[definition.id],
                )}
                onToggle={(chipId, on) =>
                  setLimit(
                    definition.id,
                    withChoice(
                      definition,
                      limits[definition.id],
                      choiceOf(chipId),
                      on,
                    ),
                  )
                }
              />
              {!onlySetsClassOrStyle(definition) &&
                copyable(attributeSnippet(definition))}
            </li>
          ))}
        </ul>
      )}

      {addable.length > 0 && (
        <Flex align="center" gap="2">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button
                size="1"
                variant="ghost"
                data-testid="canvas-code-editor-style-add"
              >
                <PlusIcon />
                Add style
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content size="1" align="start">
              {[
                ...addGroups,
                ...(needsCode.length > 0
                  ? [{ category: 'Needs code', styles: needsCode }]
                  : []),
              ].map(({ category, styles: group }, index) => (
                <DropdownMenu.Group key={category}>
                  {index > 0 && <DropdownMenu.Separator />}
                  <DropdownMenu.Label>{category}</DropdownMenu.Label>
                  {group.map((definition) => (
                    <DropdownMenu.Item
                      key={definition.id}
                      onSelect={() => add(definition.id)}
                    >
                      {definition.label}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Group>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          <InfoTip label="How styles reach the code">
            {part ? (
              <>
                The part receives styles as{' '}
                <Code size="1">styleParts.{element}.className</Code> and{' '}
                <Code size="1">style</Code>.
              </>
            ) : (
              <>
                The component receives styles as <Code size="1">className</Code>{' '}
                and <Code size="1">style</Code>. Put both on the root element.
                Styles under Needs code set other attributes: read them with{' '}
                <Code size="1">useStyleOptions()</Code>.
              </>
            )}
          </InfoTip>
        </Flex>
      )}

      {!part && (
        <Text as="label" size="1" color="gray">
          <Flex gap="2" align="center">
            <Checkbox
              size="1"
              checked={everyStyle}
              onCheckedChange={(checked) => {
                setAccepted(checked === true ? '*' : covered);
                // "Every style" can't narrow options.
                if (checked === true) {
                  dispatch(setCodeComponentProperty(['styleLimits', {}]));
                }
              }}
            />
            Accept all styles, including new ones
          </Flex>
        </Text>
      )}
    </Flex>
  );
}
