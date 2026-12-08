import clsx from 'clsx';
import { Text, TextField } from '@radix-ui/themes';

import {
  FormElement,
  Label,
} from '@/features/code-editor/component-data/FormElement';

import styles from '@/features/code-editor/component-data/FormElement.module.css';

/**
 * The name field of a prop or slot, with its error or note below it.
 */
export default function NameField({
  id,
  errorId,
  label,
  value,
  onChange,
  disabled,
  error,
  note,
}: {
  id: string;
  // The ID of the error message, which describes the field.
  errorId: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
  // Shown when there is no error.
  note?: string;
}) {
  return (
    <FormElement>
      <Label htmlFor={id}>{label}</Label>
      <TextField.Root
        autoComplete="off"
        id={id}
        placeholder="Enter a name"
        value={value}
        size="1"
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={clsx({ [styles.error]: !!error })}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <Text id={errorId} color="red" size="1" role="alert">
          {error}
        </Text>
      )}
      {!error && note && (
        <Text color="gray" size="1">
          {note}
        </Text>
      )}
    </FormElement>
  );
}
