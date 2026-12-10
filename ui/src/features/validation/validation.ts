/**
 * Validates machine name for JS components.
 *
 * @param name - The name to validate.
 * @returns An error message if the name is invalid, or an empty string if it is valid.
 */
export const validateCodeMachineNameClientSide = (name: string) => {
  const cleanedName = name.toLowerCase().replace(/\s+/g, '_');
  if (/^\d/.test(cleanedName)) {
    return 'Name cannot start with a number';
  }
  // @see Regex from config/schema/canvas.schema.yml#canvas.js_component.*.
  if (!/^[a-z]([a-zA-Z0-9_-]*[a-zA-Z0-9])*$/.test(cleanedName)) {
    return 'Special characters are not allowed. Name cannot start or end with a hyphen, underscore, or whitespace.';
  }
  return '';
};

/**
 * The machine-name prefix for the `component_tree` field backing a new slot.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ValidExposedSlotConstraint::SLOT_FIELD_NAME_PREFIX
 */
export const SLOT_FIELD_PREFIX = 'canvas_slot_';

/** Drupal caps field machine names at 32 characters. */
const MAX_FIELD_NAME_LENGTH = 32;

/**
 * Derives a `canvas_slot_`-prefixed field machine name from a slot label.
 *
 * Lowercases and collapses other characters to underscores, within the
 * 32-character field name limit.
 *
 * @param label - The human-readable slot label.
 * @param prefix - The required prefix. A page variant's exposed slots have no
 *   field, so their machine names pass ''.
 * @returns The derived field machine name, or '' if no valid suffix remains.
 */
export const deriveSlotFieldName = (
  label: string,
  prefix: string = SLOT_FIELD_PREFIX,
): string => {
  const suffix = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+/g, '')
    .slice(0, MAX_FIELD_NAME_LENGTH - prefix.length)
    .replace(/_+$/g, '');
  return suffix ? `${prefix}${suffix}` : '';
};

/** Drupal field machine names: start with a letter, [a-z0-9_], no trailing underscore. */
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]*[a-z0-9]$/;

/**
 * Exposed slot names are at least 3 characters long.
 *
 * Prefixed names always are; an unprefixed page variant name may not be.
 *
 * @see config/schema/canvas.schema.yml#canvas.page_variant.*.exposed_slots
 */
const MIN_SLOT_NAME_LENGTH = 3;

/**
 * Validates a slot field machine name (the "create new slot" path).
 *
 * @param name - The machine name to validate.
 * @param existingNames - Names already used by the content template or page
 *   variant (for uniqueness).
 * @param prefix - The required prefix. A page variant's exposed slots have no
 *   field, so their machine names pass ''.
 * @returns An error message if invalid, or an empty string if valid.
 */
export const validateSlotFieldName = (
  name: string,
  existingNames: string[] = [],
  prefix: string = SLOT_FIELD_PREFIX,
) => {
  const trimmed = name.trim();
  if (!trimmed) {
    return 'Machine name is required.';
  }
  if (!trimmed.startsWith(prefix)) {
    return `Machine name must start with "${prefix}".`;
  }
  if (trimmed.length > MAX_FIELD_NAME_LENGTH) {
    return `Machine name may be at most ${MAX_FIELD_NAME_LENGTH} characters.`;
  }
  if (trimmed.length < MIN_SLOT_NAME_LENGTH) {
    return `Machine name must be at least ${MIN_SLOT_NAME_LENGTH} characters.`;
  }
  if (!FIELD_NAME_PATTERN.test(trimmed)) {
    return 'Machine name may only contain lowercase letters, numbers and underscores, and cannot end with an underscore.';
  }
  if (existingNames.includes(trimmed)) {
    return 'This machine name is already in use.';
  }
  return '';
};

export const validateFolderNameClientSide = (name: string) => {
  // Trim leading/trailing spaces before validation to allow typing spaces
  // at the end while user is still typing. The final trim happens on submit.
  const trimmedName = name.trim();
  const cleanedName = trimmedName.toLowerCase().replace(/\s+/g, '_');
  if (/^[-_]|[-_]$/.test(cleanedName)) {
    return 'Name cannot start or end with a hyphen or underscore.';
  }
  if (/[^a-zA-Z0-9_-]/.test(cleanedName)) {
    return 'Special characters are not allowed.';
  }
  return '';
};

/**
 * Validates CSS custom property name.
 *
 * @param value - The value to validate (may or may not include '--' prefix).
 * @returns An error message if invalid, or an empty string if valid.
 */
export const validateCssVariableClientSide = (value: string): string => {
  // Strip leading '--' if present — we accept input with or without it.
  const stripped = value.startsWith('--') ? value.slice(2) : value;
  if (!stripped) {
    return 'Variable name cannot be empty.';
  }
  // Must start with a letter, hyphen, or underscore; rest alphanumeric/hyphen/underscore.
  if (!/^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(stripped)) {
    return 'Must be a valid CSS custom property name (letters, numbers, hyphens, underscores only).';
  }
  return '';
};
