import { useState } from 'react';
import { Flex, Select, TextField } from '@radix-ui/themes';

import { inputChoiceKey } from './model/fieldMenu';

import type { InputChoice, SlotBinding } from './model/types';

const CUSTOM_CHOICE = '__custom__';

// Literal select for an input that lists choices (see
// AdapterCatalogInput.choices): the values it lists (the date formats of the
// site), the transforms that the step can become in their place (Relative
// date), and a free-text fallback for any other value (a date format that is
// not listed). A step of a transform that is a choice shows it too, with
// itself picked and without that fallback.
export const InputChoiceSelect = ({
  label,
  value,
  choices,
  allowCustom = true,
  onChange,
}: {
  // The slot label: the accessible name of the controls.
  label: string;
  // The stored value, or the key of the picked transform choice.
  value: SlotBinding['value'];
  choices: InputChoice[];
  allowCustom?: boolean;
  // A typed value is passed as a value choice.
  onChange: (choice: InputChoice) => void;
}) => {
  const stringValue = typeof value === 'string' ? value : '';
  const isKnown = choices.some(
    (choice) => inputChoiceKey(choice) === stringValue,
  );
  const [custom, setCustom] = useState(() => stringValue !== '' && !isKnown);
  return (
    <Flex direction="column" gap="1">
      <Select.Root
        size="1"
        value={custom ? CUSTOM_CHOICE : isKnown ? stringValue : ''}
        onValueChange={(next) => {
          if (next === CUSTOM_CHOICE) {
            setCustom(true);
            onChange({ value: '', label: '' });
            return;
          }
          const choice = choices.find((item) => inputChoiceKey(item) === next);
          if (choice) {
            setCustom(false);
            onChange(choice);
          }
        }}
      >
        <Select.Trigger placeholder="Select a value" aria-label={label} />
        <Select.Content>
          {choices.map((choice) => (
            <Select.Item
              key={inputChoiceKey(choice)}
              value={inputChoiceKey(choice)}
            >
              {choice.label}
            </Select.Item>
          ))}
          {allowCustom && (
            <Select.Item value={CUSTOM_CHOICE}>Custom…</Select.Item>
          )}
        </Select.Content>
      </Select.Root>
      {custom && (
        <TextField.Root
          size="1"
          placeholder="Machine name"
          aria-label={`${label}: machine name`}
          value={stringValue}
          onChange={(event) =>
            onChange({ value: event.target.value, label: event.target.value })
          }
        />
      )}
    </Flex>
  );
};
