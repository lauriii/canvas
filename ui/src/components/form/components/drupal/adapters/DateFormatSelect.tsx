import { useState } from 'react';
import { Flex, Select, TextField } from '@radix-ui/themes';

import { RELATIVE_DATE_FORMAT } from './model/fieldMenu';

import type { SlotBinding } from './model/types';

// The date formats of Drupal core, which exist on every site.
export const DATE_FORMAT_OPTIONS = [
  { value: 'short', label: 'Short' },
  { value: 'medium', label: 'Medium' },
  { value: 'long', label: 'Long' },
];

// Relative date, which the format select offers when the server suggests it
// (see convertDateFormatStep).
export const RELATIVE_DATE_OPTION = {
  value: RELATIVE_DATE_FORMAT,
  label: 'Relative ("2 days ago")',
};

const DATE_FORMAT_CUSTOM = '__custom__';

// Literal select for format_date's `format` slot: the known Drupal date
// format ids, Relative date where it is offered, and a free-text fallback for
// any other date format config entity id. A Relative date step shows it too,
// without that fallback: it has no date format.
export const DateFormatSelect = ({
  label,
  value,
  options,
  allowCustom = true,
  onChange,
}: {
  // The slot label: the accessible name of the controls.
  label: string;
  value: SlotBinding['value'];
  options: { value: string; label: string }[];
  allowCustom?: boolean;
  onChange: (value: string) => void;
}) => {
  const stringValue = typeof value === 'string' ? value : '';
  const isKnown = options.some((option) => option.value === stringValue);
  const [custom, setCustom] = useState(() => stringValue !== '' && !isKnown);
  return (
    <Flex direction="column" gap="1">
      <Select.Root
        size="1"
        value={custom ? DATE_FORMAT_CUSTOM : isKnown ? stringValue : ''}
        onValueChange={(next) => {
          if (next === DATE_FORMAT_CUSTOM) {
            setCustom(true);
            onChange('');
          } else {
            setCustom(false);
            onChange(next);
          }
        }}
      >
        <Select.Trigger placeholder="Select a format" aria-label={label} />
        <Select.Content>
          {options.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              {option.label}
            </Select.Item>
          ))}
          {allowCustom && (
            <Select.Item value={DATE_FORMAT_CUSTOM}>Custom…</Select.Item>
          )}
        </Select.Content>
      </Select.Root>
      {custom && (
        <TextField.Root
          size="1"
          placeholder="Date format ID"
          aria-label={`${label}: date format ID`}
          value={stringValue}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Flex>
  );
};
