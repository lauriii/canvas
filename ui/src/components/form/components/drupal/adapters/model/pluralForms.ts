/**
 * A text in each plural form of its language: "@count review" and "@count
 * reviews" in English, three forms in Polish, one in Japanese. The server
 * stores it as one text, the forms joined by U+0003, as Drupal core stores a
 * plural label; the panel shows a text field per form.
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$pluralForms
 */

import type { AdapterInputSlot, LiteralEditorValue } from './types';

// The character between two forms.
// @see \Drupal\Component\Gettext\PoItem::DELIMITER
export const PLURAL_FORMS_DELIMITER = '\u0003';

// The forms of a stored text, one per form that the panel shows: one per
// plural form of the language of the template (see
// AdapterCatalogInput.pluralForms), or more when the text holds more.
export const splitPluralForms = (
  slot: Pick<AdapterInputSlot, 'pluralForms'>,
  value: LiteralEditorValue | undefined,
): string[] => {
  const stored =
    typeof value === 'string' && value !== ''
      ? value.split(PLURAL_FORMS_DELIMITER)
      : [];
  const count = Math.max(slot.pluralForms?.length ?? 0, stored.length);
  return Array.from({ length: count }, (_, index) => stored[index] ?? '');
};

// The text to store for the forms: an empty text when every form is empty,
// as for any text input that is left empty. A space is kept: a form can
// start with one (" · @count review").
export const joinPluralForms = (forms: string[]): string =>
  forms.every((form) => form === '') ? '' : forms.join(PLURAL_FORMS_DELIMITER);

// The label of a form. A stored text can hold more forms than the language
// of the template has (it was written for another default language).
export const pluralFormLabel = (
  slot: Pick<AdapterInputSlot, 'pluralForms'>,
  index: number,
): string => slot.pluralForms?.[index] ?? `Form ${index + 1}`;

// Whether every form of a stored text holds text: the server rejects a text
// with an empty form, which would output nothing for the counts that use it.
// @see \Drupal\canvas\Plugin\Adapter\PluralAdapter::validateConfiguredInputs()
export const pluralFormsComplete = (
  slot: Pick<AdapterInputSlot, 'pluralForms'>,
  value: LiteralEditorValue | undefined,
): boolean => {
  const forms = splitPluralForms(slot, value);
  return forms.length > 0 && forms.every((form) => form.trim() !== '');
};
