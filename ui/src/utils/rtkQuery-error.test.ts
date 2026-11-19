import { describe, expect, it, vi } from 'vitest';

import { setLatestError } from '@/features/error-handling/queryErrorSlice';
import { rtkQueryErrorHandler } from '@/utils/rtkQuery-error';

const rejected = (endpointName: string, status: number) => ({
  type: `api/executeMutation/rejected`,
  payload: { status, data: { errors: ['Refused'] } },
  meta: {
    rejectedWithValue: true,
    requestStatus: 'rejected',
    requestId: 'test',
    arg: { endpointName },
  },
  error: { message: 'Rejected' },
});

const run = (action: unknown) => {
  const dispatch = vi.fn();
  const next = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rtkQueryErrorHandler({ dispatch } as any)(next)(action);
  return { dispatch, next };
};

describe('rtkQueryErrorHandler', () => {
  it('stores a refusal as the latest error', () => {
    const { dispatch, next } = run(rejected('postPreview', 409));
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: setLatestError.type }),
    );
    expect(next).toHaveBeenCalled();
  });

  it.each([
    'transitionWorkspaceStatus',
    'scheduleWorkspacePublish',
    'unscheduleWorkspacePublish',
  ])('leaves a %s refusal to the review panel', (endpoint) => {
    const { dispatch, next } = run(rejected(endpoint, 409));
    expect(dispatch).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
