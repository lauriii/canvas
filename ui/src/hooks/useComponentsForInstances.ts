import { useMemo } from 'react';

import {
  useGetComponentsQuery,
  useGetDisabledComponentsQuery,
} from '@/services/componentAndLayout';
import { mergeComponentLists } from '@/services/componentsForInstances';

/**
 * Gets the components to look existing instances up in.
 *
 * These are the components that may be added, and those that may only be
 * seen, such as disabled ones still in use, flagged as disabled. Use this
 * for the names, slot titles, and props of components already placed. Where
 * components are added, use useGetComponentsQuery() instead.
 *
 * @returns The merged list as `data`, once both lists are loaded, or when the
 *   second one fails to load: then existing instances of disabled components
 *   are shown as unavailable, and everything else keeps working. `error` is
 *   the error of the component list only.
 *
 * @see selectComponentsForInstances
 */
const useComponentsForInstances = () => {
  const { data: addable, error, isLoading } = useGetComponentsQuery();
  const {
    data: disabled,
    isError: disabledFailed,
    isLoading: disabledLoading,
  } = useGetDisabledComponentsQuery();
  const disabledSettled = disabled !== undefined || disabledFailed;

  const data = useMemo(
    () =>
      addable && disabledSettled
        ? mergeComponentLists(addable, disabled)
        : undefined,
    [addable, disabled, disabledSettled],
  );

  return { data, error, isLoading: isLoading || disabledLoading };
};

export default useComponentsForInstances;
