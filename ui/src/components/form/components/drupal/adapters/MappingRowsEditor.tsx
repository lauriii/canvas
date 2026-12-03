import { Cross2Icon, PlusIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Flex,
  IconButton,
  Select,
  Text,
  TextField,
} from '@radix-ui/themes';

import { humanizeEnumValue } from './model/catalog';
import {
  mappingDuplicateRowSlots,
  mappingRowSlotsWithoutCase,
  nextMappingRowSlot,
} from './model/mapping';
import { isValueAmongChoices } from './model/values';

import type { MappingRow } from './model/types';
import type { ValueChoice } from './model/values';

// Identifies a list of choices: a select is tied to the choices it was
// mounted with.
export const choicesKey = (choices: ValueChoice[]): string =>
  JSON.stringify(choices.map((choice) => choice.value));

// Case/output rows editor for the mapping adapter. Each row is stored as the
// pair of inputs `case_N` and `output_N`, where N is the row's own number: a
// row keeps it when another row is removed (see MappingRow.slot).
export const MappingRowsEditor = ({
  rows,
  maxRows,
  caseChoices,
  outputOptions,
  numericOutputs,
  onChange,
}: {
  rows: MappingRow[];
  // The number of pairs that the adapter declares (see mappingMaxRows).
  maxRows: number;
  // The values of the mapped field, when they are known (a checkbox or a
  // list field): a case is then picked from them. A stored case that is none
  // of them stays a text field (see isValueAmongChoices).
  caseChoices?: ValueChoice[] | null;
  // Whether the targeted prop is an integer or a number: text outputs would
  // make the component invalid.
  numericOutputs?: boolean;
  // The allowed outputs, when the targeted prop is an enum or a boolean: any
  // other output would make the component invalid.
  outputOptions?: Array<string | number>;
  onChange: (rows: MappingRow[]) => void;
}) => {
  const updateRow = (slot: number, patch: Partial<MappingRow>) => {
    onChange(
      rows.map((row) => (row.slot === slot ? { ...row, ...patch } : row)),
    );
  };
  const duplicates = mappingDuplicateRowSlots(rows);
  // An output without a case: the case was none of the values of the field
  // that was picked to compare, or it was not filled in yet.
  const withoutCase = mappingRowSlotsWithoutCase(rows);
  const invalidCase = (row: MappingRow) =>
    duplicates.has(row.slot) || withoutCase.has(row.slot);
  const nextSlot = nextMappingRowSlot(rows, maxRows);
  return (
    <Flex direction="column" gap="1">
      {rows.map((row, index) => (
        <Flex
          // The pair number, not the position: a row keeps its state when a
          // row before it is removed.
          key={row.slot}
          gap="1"
          align="center"
          data-testid="mapping-row"
          data-mapping-row-slot={row.slot}
        >
          {caseChoices && isValueAmongChoices(caseChoices, row.key) ? (
            <Select.Root
              // Another compared field brings other choices, and a case
              // that was carried over to them: a new select. One that gets
              // a new value together with new items reports an empty value.
              key={choicesKey(caseChoices)}
              size="1"
              value={row.key}
              onValueChange={(key) =>
                key !== '' && updateRow(row.slot, { key })
              }
            >
              <Select.Trigger
                placeholder="Case"
                aria-label={`Case ${index + 1}`}
                aria-invalid={invalidCase(row) || undefined}
                color={invalidCase(row) ? 'red' : undefined}
              />
              <Select.Content>
                {caseChoices.map((choice) => (
                  <Select.Item
                    key={choice.value}
                    value={choice.value}
                    // A case can be listed only once.
                    disabled={rows.some(
                      (other) =>
                        other.slot !== row.slot && other.key === choice.value,
                    )}
                  >
                    {choice.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          ) : (
            <TextField.Root
              size="1"
              placeholder="Case"
              aria-label={`Case ${index + 1}`}
              aria-invalid={invalidCase(row) || undefined}
              color={invalidCase(row) ? 'red' : undefined}
              value={row.key}
              onChange={(event) =>
                updateRow(row.slot, { key: event.target.value })
              }
            />
          )}
          <Text size="1" color="gray" aria-hidden>
            →
          </Text>
          {row.source !== undefined ? (
            // An output the editor has no text for (e.g. a field, written
            // outside the editor) is kept as it is. To replace it, remove
            // the row.
            <Badge color="gray" aria-label={`Output ${index + 1}`}>
              Currently bound value
            </Badge>
          ) : outputOptions ? (
            <Select.Root
              size="1"
              value={row.value}
              onValueChange={(value) => updateRow(row.slot, { value })}
            >
              <Select.Trigger
                placeholder="Output"
                aria-label={`Output ${index + 1}`}
              />
              <Select.Content>
                {outputOptions.map((option) => (
                  <Select.Item key={String(option)} value={String(option)}>
                    {humanizeEnumValue(String(option))}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          ) : (
            <TextField.Root
              size="1"
              placeholder="Output"
              type={numericOutputs ? 'number' : 'text'}
              aria-label={`Output ${index + 1}`}
              value={row.value}
              onChange={(event) =>
                updateRow(row.slot, { value: event.target.value })
              }
            />
          )}
          <IconButton
            variant="ghost"
            size="1"
            aria-label={`Remove case ${index + 1}`}
            disabled={rows.length === 1}
            onClick={() =>
              onChange(rows.filter((item) => item.slot !== row.slot))
            }
          >
            <Cross2Icon />
          </IconButton>
        </Flex>
      ))}
      {duplicates.size > 0 && (
        <Text size="1" color="red">
          A case can be listed only once
        </Text>
      )}
      {withoutCase.size > 0 && (
        <Text size="1" color="red" data-testid="mapping-output-without-case">
          {caseChoices
            ? 'Pick a case for every output, or remove its row'
            : 'Enter a case for every output, or remove its row'}
        </Text>
      )}
      <Flex align="center" gap="2">
        <Button
          size="1"
          variant="ghost"
          disabled={nextSlot === null}
          onClick={() =>
            nextSlot !== null &&
            onChange([...rows, { slot: nextSlot, key: '', value: '' }])
          }
        >
          <PlusIcon />
          Add case
        </Button>
        {nextSlot === null && (
          <Text size="1" color="gray">
            A mapping can hold at most {maxRows} cases
          </Text>
        )}
      </Flex>
    </Flex>
  );
};
