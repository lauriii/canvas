import { useId, useState } from 'react';
import { Cross2Icon, PlusIcon } from '@radix-ui/react-icons';
import {
  Button,
  Code,
  Flex,
  IconButton,
  Text,
  TextField,
} from '@radix-ui/themes';

import InfoTip from '@/components/InfoTip';
import { machineNameFor } from '@/features/styles/styleUtils';

import type { LibraryStyle } from '@/types/Styles';

import styles from './BrandKitStylesSection.module.css';

interface Row {
  /** Kept for existing options: content stores it. */
  id?: string;
  label: string;
  value: string;
}

/**
 * Defines a style: a name, a category, and options that each add classes.
 * Option IDs come from their labels when created and never change after, so
 * renaming an option keeps content that uses it.
 */
export default function BrandKitStyleForm({
  style,
  categories,
  isSaving,
  error,
  deleteBlockedBy,
  usage = {},
  onSave,
  onDelete,
  onCancel,
}: {
  style?: LibraryStyle;
  categories: string[];
  isSaving: boolean;
  error?: string;
  /** Why the style can't be deleted, such as content using it. */
  deleteBlockedBy?: string;
  /** Uses per option ID: an option content uses can't be removed. */
  usage?: Record<string, number>;
  onSave: (style: LibraryStyle) => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const listId = useId();
  const [label, setLabel] = useState(style?.label ?? '');
  const [category, setCategory] = useState(style?.category ?? '');
  const [rows, setRows] = useState<Row[]>(
    style?.options
      ? Object.entries(style.options).map(([id, option]) => ({
          id,
          label: option.label,
          value: option.value,
        }))
      : [{ label: '', value: '' }],
  );
  const setRow = (index: number, row: Partial<Row>) =>
    setRows(
      rows.map((current, i) =>
        i === index ? { ...current, ...row } : current,
      ),
    );
  const filled = rows.filter((row) => row.label.trim());
  // A row with classes or an existing option needs a name: saving would
  // otherwise drop it.
  const unnamed = rows.some(
    (row) => !row.label.trim() && (row.id !== undefined || row.value.trim()),
  );
  const usesOf = (row: Row) => (row.id ? (usage[row.id] ?? 0) : 0);

  const submit = () => {
    const options: NonNullable<LibraryStyle['options']> = {};
    for (const row of filled) {
      const id =
        row.id ??
        machineNameFor(row.label, [
          ...Object.keys(options),
          ...rows.map((r) => r.id ?? ''),
        ]);
      options[id] = {
        ...style?.options?.[id],
        label: row.label.trim(),
        value: row.value.trim().replace(/\s+/g, ' '),
      };
    }
    const next: LibraryStyle = { ...style, label: label.trim(), options };
    if (category.trim()) next.category = category.trim();
    else delete next.category;
    onSave(next);
  };

  return (
    <form
      className={styles.styleForm}
      data-testid="canvas-brand-kit-style-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Flex direction="column" gap="3">
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" htmlFor={`${listId}-name`}>
            Name
          </Text>
          <TextField.Root
            id={`${listId}-name`}
            size="1"
            autoFocus
            value={label}
            placeholder="Button shape"
            className={styles.labelField}
            onChange={(event) => setLabel(event.target.value)}
          />
        </Flex>
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" htmlFor={`${listId}-category`}>
            Group
          </Text>
          <TextField.Root
            id={`${listId}-category`}
            size="1"
            value={category}
            placeholder="Other"
            list={`${listId}-categories`}
            className={styles.labelField}
            onChange={(event) => setCategory(event.target.value)}
          />
          <datalist id={`${listId}-categories`}>
            {categories.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Flex>

        <Flex direction="column" gap="1">
          <Flex align="center" gap="1">
            <Text size="1" color="gray">
              Options
            </Text>
            <InfoTip label="About option classes">
              Each option adds Tailwind classes, like{' '}
              <Code size="1">rounded-full px-6</Code>. Colors and sizes from
              your global CSS theme work too, like{' '}
              <Code size="1">bg-primary</Code>.
            </InfoTip>
          </Flex>
          {rows.map((row, index) => (
            <div key={row.id ?? `new-${index}`} className={styles.optionRow}>
              <TextField.Root
                size="1"
                value={row.label}
                placeholder={index === 0 ? 'Name, like Pill' : 'Name'}
                aria-label={`Option ${index + 1} name`}
                className={styles.labelField}
                onChange={(event) =>
                  setRow(index, { label: event.target.value })
                }
              />
              <IconButton
                type="button"
                size="1"
                variant="ghost"
                color="gray"
                aria-label={
                  usesOf(row) > 0
                    ? `Option ${index + 1} is in use and can't be removed`
                    : `Remove option ${index + 1}`
                }
                title={
                  usesOf(row) > 0
                    ? `In use ${usesOf(row)}×: content stores this option`
                    : undefined
                }
                disabled={rows.length === 1 || usesOf(row) > 0}
                onClick={() => setRows(rows.filter((_, i) => i !== index))}
              >
                <Cross2Icon />
              </IconButton>
              <TextField.Root
                size="1"
                variant="soft"
                color="gray"
                value={row.value}
                placeholder={index === 0 ? 'rounded-full px-6' : 'Classes'}
                aria-label={`Option ${index + 1} classes`}
                className={styles.optionValue}
                onChange={(event) =>
                  setRow(index, { value: event.target.value })
                }
              />
            </div>
          ))}
          <div>
            <Button
              type="button"
              size="1"
              variant="ghost"
              onClick={() => setRows([...rows, { label: '', value: '' }])}
            >
              <PlusIcon />
              Add option
            </Button>
          </div>
        </Flex>

        {error && (
          <Text size="1" color="red" role="alert">
            {error}
          </Text>
        )}

        <Flex gap="2" align="center">
          <Button
            size="1"
            type="submit"
            loading={isSaving}
            disabled={!label.trim() || filled.length === 0 || unnamed}
          >
            {style ? 'Save style' : 'Create style'}
          </Button>
          <Button
            size="1"
            type="button"
            variant="ghost"
            color="gray"
            onClick={onCancel}
          >
            Cancel
          </Button>
          {onDelete && (
            <Button
              size="1"
              type="button"
              variant="ghost"
              color="red"
              ml="auto"
              disabled={deleteBlockedBy !== undefined}
              title={deleteBlockedBy}
              onClick={onDelete}
            >
              Delete style
            </Button>
          )}
        </Flex>
      </Flex>
    </form>
  );
}
