import parse from 'html-react-parser';

import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';

import type React from 'react';
import type { SerializedError } from '@reduxjs/toolkit';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';

export const EMPTY_NAME_MESSAGE = 'Enter a name.';

export const PATTERN_GONE_MESSAGE = 'This pattern no longer exists.';

/**
 * Gets the message to show when saving a pattern fails.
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
