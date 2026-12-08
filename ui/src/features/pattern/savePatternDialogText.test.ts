import { describe, expect, it } from 'vitest';

import {
  getPatternErrorMessage,
  PATTERN_GONE_MESSAGE,
} from '@/features/pattern/savePatternDialogText';

describe('getPatternErrorMessage', () => {
  it('shows the details of a validation error', () => {
    expect(
      getPatternErrorMessage({
        status: 422,
        data: {
          errors: [
            {
              detail: 'Use a name of at most 255 characters.',
              source: { pointer: 'label' },
            },
          ],
        },
      }),
    ).toBe('Use a name of at most 255 characters.');
  });

  it('says when the pattern no longer exists', () => {
    expect(getPatternErrorMessage({ status: 404, data: {} })).toBe(
      PATTERN_GONE_MESSAGE,
    );
  });

  it('shows a generic message for other failures', () => {
    expect(getPatternErrorMessage({ status: 500, data: {} })).toBe(
      'Try again, or contact your site administrator.',
    );
  });
});
