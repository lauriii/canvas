/**
 * Literal values, as the panel edits them and as they are stored.
 */

import type { LiteralEditorValue } from './types';

export const isPlainObject = (
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The server stores a literal in the form of its field type, which is not
// always the text the author typed: the URL of a link prop is stored as
// `{uri: "https://…", options: []}`, the text of an HTML prop as
// `{value: "…", format: "…"}`, and the file of an image URL prop as
// `{target_id: …}`. The literal template of a slot comes with the name of
// the property that holds the typed text: `textProperty` here (see
// AdapterInputSlot.staticTextProperty).
// @see \Drupal\canvas\PropSource\StaticPropSource::getMainPropertyNameOfMultiPropertyValue()
//
// The value of a stored literal as the panel edits it: the value itself when
// it is a scalar, and the typed text of a value that is stored in the form of
// its field type. `undefined` when the panel has no text for the value: it
// must then be kept as it is, and never be shown or written as JSON text.
export const literalEditorValue = (
  textProperty: string | null | undefined,
  value: unknown,
): LiteralEditorValue | undefined => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    return value as LiteralEditorValue;
  }
  const text =
    typeof textProperty === 'string' && isPlainObject(value)
      ? value[textProperty]
      : undefined;
  return typeof text === 'string' || typeof text === 'number'
    ? String(text)
    : undefined;
};

// The value to store for a literal that was edited in the panel. A literal
// that was read from a value in the form of its field type is written into
// that form: an unedited one as the stored value itself, an edited one with
// only its text replaced, so the rest of the value (link options, a text
// format) is kept. Any other literal is stored as the edited value: the
// server gives a typed text the form of its field type.
export const literalValueToStore = (
  textProperty: string | null | undefined,
  value: unknown,
  originalValue: unknown,
): unknown => {
  if (
    typeof textProperty !== 'string' ||
    !isPlainObject(originalValue) ||
    literalEditorValue(textProperty, originalValue) === undefined
  ) {
    return value;
  }
  return String(originalValue[textProperty]) === String(value)
    ? originalValue
    : { ...originalValue, [textProperty]: value };
};
