import { useMemo } from 'react';
import { useParams } from 'react-router';

import { getPublishedProps } from '@/features/no-code-component/noCodeComponent';
import useIsNoCodeComponentContext from '@/features/no-code-component/useIsNoCodeComponentContext';
import { useGetPatternsQuery } from '@/services/patterns';

import type { PublishedProp } from '@/features/no-code-component/noCodeComponent';
import type { Pattern } from '@/types/Pattern';

/**
 * The published version of the edited no-code component, and whether the
 * pattern list that has it is loading.
 */
const usePublishedPattern = (): {
  published: Pattern | null | undefined;
  isLoading: boolean;
} => {
  const { patternId } = useParams();
  const isNoCodeComponentContext = useIsNoCodeComponentContext();
  const { data: patterns, isLoading } = useGetPatternsQuery(undefined, {
    skip: !isNoCodeComponentContext,
  });
  if (!patterns) {
    return { published: undefined, isLoading };
  }
  const published = patternId ? patterns[patternId] : undefined;
  return { published: published?.synced ? published : null, isLoading };
};

/**
 * The published version of the edited no-code component.
 *
 * It comes from the pattern list, which has the published patterns.
 *
 * @returns The published pattern, null when the component is not published,
 *   or undefined while the pattern list loads.
 */
const usePublishedNoCodeComponent = (): Pattern | null | undefined =>
  usePublishedPattern().published;

/**
 * The props and slots of the published version of the edited no-code
 * component, which instances depend on.
 *
 * @returns Whether the pattern list loads, the published props keyed by
 *   machine name and the names of the published slots, both undefined without
 *   the pattern list, and the names of the props and slots that the published
 *   component removed.
 */
export const usePublishedNoCodeProps = (): {
  isLoading: boolean;
  props: Map<string, PublishedProp> | undefined;
  slotNames: string[] | undefined;
  retiredNames: Pattern['retiredNames'];
} => {
  const { published, isLoading } = usePublishedPattern();
  const props = useMemo(
    () =>
      published === undefined ? undefined : getPublishedProps(published?.props),
    [published],
  );
  const slotNames = useMemo(
    () =>
      published === undefined ? undefined : Object.keys(published?.slots ?? {}),
    [published],
  );
  return { isLoading, props, slotNames, retiredNames: published?.retiredNames };
};

export default usePublishedNoCodeComponent;
