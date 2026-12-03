// What the component tests of the transforms ("prop adapters") of the
// component instance form put in place of the server: the preview of a
// transform, the update of a prop, and the list of components. Each test file
// mocks the modules with these, so that they share one state:
//
//   vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
//     ...(await importOriginal()),
//     ...(await import('@tests/vitest/components/propAdapterMocks'))
//       .componentAndLayoutMocks,
//   }));
//
// This module imports none of the modules it stands in for: a mock factory
// imports it.
// @see ui/tests/vitest/components/PropAdapterForm.tsx
import { useCallback, useState } from 'react';
import { noticeComponents } from '@tests/vitest/fixtures/propSources';

import type { PropSource } from '@/features/layout/layoutModelSlice';

// The answer of the server to a preview: the value, or the error of the
// request (as RTK Query reports it). A promise holds the answer back until it
// resolves: the preview is in flight until then.
export type PreviewAnswer =
  { data: { value: unknown } } | { error: { status: number; data: unknown } };

interface PreviewRequest {
  entityTypeId: string;
  entityId: string;
  source: PropSource;
  target: Record<string, unknown>;
}

interface MockState {
  // Answers each preview request.
  previewAnswer: (
    request: PreviewRequest,
  ) => PreviewAnswer | Promise<PreviewAnswer>;
  previewRequests: PreviewRequest[];
  // The error that an update of a prop returns, if any.
  linkError: unknown;
  // Holds the updates of props back until it resolves: those by
  // _linkPropToEntityValue() and by usePatchProp().
  linkHold: Promise<void> | null;
  // The updates of props: by _linkPropToEntityValue() (a link to a field or
  // a transform) and by usePatchProp() (unlinking, a plain text).
  updates: Array<{ propName: string; source: PropSource; resolved?: unknown }>;
  // Stores a prop source as the server would: set by the test harness.
  storeSource: (
    propName: string,
    source: PropSource,
    resolved?: unknown,
  ) => void;
}

export const mocks: MockState = {
  previewAnswer: () => ({ data: { value: 'Preview value' } }),
  previewRequests: [],
  linkError: undefined,
  linkHold: null,
  updates: [],
  storeSource: () => {},
};

export const resetMocks = () => {
  mocks.previewAnswer = () => ({ data: { value: 'Preview value' } });
  mocks.previewRequests = [];
  mocks.linkError = undefined;
  mocks.linkHold = null;
  mocks.updates = [];
  mocks.storeSource = () => {};
};

// The state of an RTK Query mutation, as far as the preview reads it.
interface PreviewState {
  isLoading: boolean;
  isSuccess: boolean;
  isError: boolean;
  originalArgs?: PreviewRequest;
  data?: { value: unknown };
  error?: { status: number; data: unknown };
}

// Stands in for usePreviewPropSourceMutation(): a request settles with the
// answer of mocks.previewAnswer. Only the answer of the last request counts,
// like RTK Query's.
const usePreviewPropSourceMutation = () => {
  const [state, setState] = useState<PreviewState>({
    isLoading: false,
    isSuccess: false,
    isError: false,
  });
  const trigger = useCallback((request: PreviewRequest) => {
    mocks.previewRequests.push(request);
    setState({
      isLoading: true,
      isSuccess: false,
      isError: false,
      originalArgs: request,
    });
    void Promise.resolve(mocks.previewAnswer(request)).then((answer) =>
      setState((current) =>
        current.originalArgs !== request
          ? current
          : 'error' in answer
            ? {
                isLoading: false,
                isSuccess: false,
                isError: true,
                originalArgs: request,
                error: answer.error,
              }
            : {
                isLoading: false,
                isSuccess: true,
                isError: false,
                originalArgs: request,
                data: answer.data,
              },
      ),
    );
  }, []);
  return [trigger, state] as const;
};

export const componentAndLayoutMocks = {
  usePreviewPropSourceMutation,
  useGetComponentsQuery: () => ({ data: noticeComponents }),
};

// Stands in for the thunk that links a prop to a field or a transform: the
// prop is stored unless mocks.linkError is set, which it returns.
export const layoutModelMocks = {
  _linkPropToEntityValue:
    (payload: { propName: string; newSource: PropSource }) => async () => {
      mocks.updates.push({
        propName: payload.propName,
        source: payload.newSource,
      });
      await mocks.linkHold;
      if (mocks.linkError) {
        return mocks.linkError;
      }
      mocks.storeSource(payload.propName, payload.newSource);
      return undefined;
    },
};

// Stands in for usePatchProp(), which stores a static value of a prop.
export const previewMocks = {
  usePatchProp:
    () =>
    async (
      _inputUIData: unknown,
      propName: string,
      source: PropSource,
      resolved: unknown,
    ) => {
      mocks.updates.push({ propName, source, resolved });
      await mocks.linkHold;
      mocks.storeSource(
        propName,
        { ...source, value: resolved } as PropSource,
        resolved,
      );
      return { data: {} };
    },
};
