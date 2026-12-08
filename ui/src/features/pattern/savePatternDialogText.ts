import parse from 'html-react-parser';

import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';

import type React from 'react';
import type { SerializedError } from '@reduxjs/toolkit';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';

/**
 * The longest name a pattern or no-code component can have.
 *
 * @see `type: canvas.pattern.*` in config/schema/canvas.schema.yml
 */
export const PATTERN_NAME_MAX_LENGTH = 255;

export const EMPTY_NAME_MESSAGE = 'Enter a name.';

export const PATTERN_GONE_MESSAGE = 'This pattern no longer exists.';

/**
 * Suggests a component name for a pattern.
 *
 * Saving a pattern suggests "<name> pattern", and creating a component
 * suggests "<name> component", so the word "pattern" becomes "component".
 * A name without it gets " component" added.
 */
export function getComponentNameForPattern(patternName: string): string {
  const name = patternName.trim();
  const pattern = /\bpattern\b/gi;
  if (!pattern.test(name)) {
    return `${name} component`;
  }
  return name.replace(pattern, (word) =>
    word[0] === 'P' ? 'Component' : 'component',
  );
}

/**
 * Lists where a component is used, for a sentence such as "X is used in ...".
 *
 * Shows up to five places, such as '"Home" (page)', and how many more there
 * are.
 */
export function getUsageListText(
  usages: ReadonlyArray<{ label: string; type: string }>,
  max = 5,
): string {
  const shown = usages
    .slice(0, max)
    .map(({ label, type }) => `"${label}" (${type})`);
  if (usages.length > max) {
    shown.push(`${usages.length - max} more`);
  }
  return new Intl.ListFormat('en').format(shown);
}

/**
 * Says why a component cannot be deleted, and where it is used if known.
 */
export function getComponentInUseText(
  name: string,
  usages: ReadonlyArray<{ label: string; type: string }> = [],
): string {
  if (!usages.length) {
    return `"${name}" is used on pages or in other components. Remove it from them first.`;
  }
  return `"${name}" is used in ${getUsageListText(usages)}. Remove it from ${usages.length === 1 ? 'there' : 'them'} first.`;
}

/**
 * Gets the message to show when saving or converting a pattern fails.
 *
 * Only validation errors (422) carry text meant for users. Other failures show
 * a generic message; the details are logged to the console.
 */
export function getPatternErrorMessage(
  error: FetchBaseQueryError | SerializedError | undefined,
): React.ReactNode {
  if (error && 'status' in error && error.status === 422) {
    return parse(extractErrorMessageFromApiResponse(error));
  }
  // Someone may have deleted the pattern since the library loaded.
  if (error && 'status' in error && error.status === 404) {
    return PATTERN_GONE_MESSAGE;
  }
  return 'Try again, or contact your site administrator.';
}

/**
 * Describes what saving the selection to the library does.
 *
 * @param options
 *   - isComponent: whether this creates a component rather than a pattern.
 *   - name: the name of the selected component.
 *   - isSynced: whether the selected component is a no-code component, which
 *     every inserted copy of the pattern keeps following.
 *   - isInComponent: whether the editor edits a no-code component, so "here"
 *     is a component rather than a page.
 *   - heldSlotLabel: the label of a content template slot the selection holds,
 *     which keeps the selection where it is.
 */
export function getSavePatternDescription({
  isComponent,
  name,
  isSynced = false,
  isInComponent = false,
  heldSlotLabel,
}: {
  isComponent: boolean;
  name: string;
  isSynced?: boolean;
  isInComponent?: boolean;
  heldSlotLabel?: string;
}): string {
  if (!isComponent) {
    return isSynced
      ? `Saves "${name}" in Patterns. "${name}" is a reusable component, so the copies you insert stay linked to it.`
      : `Saves "${name}" in Patterns. Each insert is a copy, so changing the pattern later does not change pages.`;
  }
  if (heldSlotLabel) {
    return `Creates a component from "${name}". "${name}" stays here, because it holds the slot "${heldSlotLabel}". The slot does not move into the component.`;
  }
  return isInComponent
    ? `Creates a component from "${name}" and uses it here. Publishing a change to it updates every page and component that uses it.`
    : `Creates a component from "${name}" and uses it here. Publishing a change to it updates every page that uses it.`;
}
