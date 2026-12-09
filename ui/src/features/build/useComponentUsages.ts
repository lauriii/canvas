import { useCallback, useEffect, useRef, useState } from 'react';

import { useAppDispatch } from '@/app/hooks';
import { componentAndLayoutApi } from '@/services/componentAndLayout';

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
 * Fetches the usage of several components, a few at a time.
 *
 * There is one usage request per component. Lists ask for the rows in view,
 * so a long list doesn't send them all at once, and at most
 * MAX_CONCURRENT_USAGE_REQUESTS are in flight. Each answer is cached by the
 * query cache, shared with the item page and the breadcrumb, and kept while
 * the list is open. Components added to the list later are queued after the
 * others.
 *
 * @param componentIds
 *   The ids of component config entities, e.g. "js.card". Only components
 *   with a component entity have usage: for code components, those in the
 *   Library.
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
  const isMounted = useRef(true);

  const pump = useCallback(() => {
    while (
      isMounted.current &&
      inFlight.current < MAX_CONCURRENT_USAGE_REQUESTS &&
      queue.current.length
    ) {
      const id = queue.current.shift() as string;
      if (subscriptions.current.has(id)) {
        continue;
      }
      inFlight.current += 1;
      const request = dispatch(
        componentAndLayoutApi.endpoints.getComponentUsageDetails.initiate(id),
      );
      subscriptions.current.set(id, request.unsubscribe);
      setResults((current) => ({ ...current, [id]: { status: 'loading' } }));
      request
        .unwrap()
        .then(
          (usage) => ({ status: 'done' as const, usage: usage ?? null }),
          () => ({ status: 'error' as const }),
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
      ? key.split('\n').filter((id) => !subscriptions.current.has(id))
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

  return results;
};
