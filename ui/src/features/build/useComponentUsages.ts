import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shallowEqual } from 'react-redux';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { componentAndLayoutApi } from '@/services/componentAndLayout';

import type { RootState } from '@/app/store';
import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';

/**
 * How many usage requests a list sends at a time.
 */
export const MAX_CONCURRENT_USAGE_REQUESTS = 4;

export type ComponentUsageResult =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'done'; usage: ComponentUsageDetailsResponse | null };

/**
 * Whether a failed usage request means the component entity doesn't exist.
 *
 * A code component that was never in the Library has no component entity, so
 * nothing uses it.
 */
const isNotFound = (error: unknown) =>
  !!error &&
  typeof error === 'object' &&
  (error as { status?: unknown }).status === 404;

/**
 * Returns the usage the query cache holds for components, by id.
 *
 * Components the cache has no answer for are undefined; null means unused.
 */
const selectCachedUsages = (
  state: RootState,
  ids: string[],
): Record<string, ComponentUsageDetailsResponse | null | undefined> =>
  Object.fromEntries(
    ids.map((id) => {
      const entry =
        componentAndLayoutApi.endpoints.getComponentUsageDetails.select(id)(
          state,
        );
      return [id, entry.isSuccess ? (entry.data ?? null) : undefined];
    }),
  );

/**
 * Fetches the usage of several components, a few at a time.
 *
 * There is one usage request per component. Lists ask for the rows in view,
 * so a long list doesn't send them all at once, and at most
 * MAX_CONCURRENT_USAGE_REQUESTS are in flight. Each answer is cached by the
 * query cache, shared with the item page and the breadcrumb, and kept while
 * the list is open: when another view fetches a component's usage again, the
 * list shows the new answer. Components added to the list later are queued
 * after the others, and so are those whose request failed, to try again.
 *
 * @param componentIds
 *   The ids of component config entities, e.g. "js.card". Only components
 *   with a component entity have usage: for code components, those that are
 *   or were in the Library. A component without one has no usage.
 *
 * @return
 *   The usage of each component asked for so far, by id. Components still
 *   queued are missing.
 *
 * @todo Replace with one request when the usage API can list several components, see build-workspace spec section 8.
 */
export const useComponentUsages = (
  componentIds: string[],
): Record<string, ComponentUsageResult> => {
  const dispatch = useAppDispatch();
  const [results, setResults] = useState<Record<string, ComponentUsageResult>>(
    {},
  );
  const queue = useRef<string[]>([]);
  const inFlight = useRef(0);
  const subscriptions = useRef(new Map<string, () => void>());
  const failed = useRef(new Set<string>());
  const isMounted = useRef(true);

  const pump = useCallback(() => {
    while (
      isMounted.current &&
      inFlight.current < MAX_CONCURRENT_USAGE_REQUESTS &&
      queue.current.length
    ) {
      const id = queue.current.shift() as string;
      if (subscriptions.current.has(id) && !failed.current.has(id)) {
        continue;
      }
      // Try a failed request again.
      subscriptions.current.get(id)?.();
      failed.current.delete(id);
      inFlight.current += 1;
      const request = dispatch(
        componentAndLayoutApi.endpoints.getComponentUsageDetails.initiate(id),
      );
      subscriptions.current.set(id, request.unsubscribe);
      setResults((current) => ({ ...current, [id]: { status: 'loading' } }));
      request
        .unwrap()
        .then(
          (usage): ComponentUsageResult => ({
            status: 'done',
            usage: usage ?? null,
          }),
          (error): ComponentUsageResult => {
            if (isNotFound(error)) {
              return { status: 'done', usage: null };
            }
            failed.current.add(id);
            return { status: 'error' };
          },
        )
        .then((result) => {
          inFlight.current -= 1;
          if (isMounted.current) {
            setResults((current) => ({ ...current, [id]: result }));
            pump();
          }
        });
    }
  }, [dispatch]);

  const key = componentIds.join('\n');
  useEffect(() => {
    queue.current = key
      ? key
          .split('\n')
          .filter(
            (id) => !subscriptions.current.has(id) || failed.current.has(id),
          )
      : [];
    pump();
  }, [key, pump]);

  useEffect(() => {
    isMounted.current = true;
    const current = subscriptions.current;
    return () => {
      isMounted.current = false;
      current.forEach((unsubscribe) => unsubscribe());
      current.clear();
    };
  }, []);

  // What the cache holds wins: another view may have fetched it again.
  const ids = useMemo(() => Object.keys(results), [results]);
  const cached = useAppSelector(
    (state) => selectCachedUsages(state, ids),
    shallowEqual,
  );
  return useMemo(
    () =>
      Object.fromEntries(
        Object.entries(results).map(([id, result]) => [
          id,
          cached[id] !== undefined
            ? { status: 'done', usage: cached[id] }
            : result,
        ]),
      ),
    [results, cached],
  );
};
