import { useCallback } from 'react';

import { useAppSelector } from '@/app/hooks';
import { selectNoCodeComponent } from '@/features/layout/layoutModelSlice';
import { addPropFromInput } from '@/features/no-code-component/noCodeComponent';
import usePublishedNoCodeComponent from '@/features/no-code-component/usePublishedNoCodeComponent';

import type { NewPropFromInput } from '@/features/no-code-component/noCodeComponent';

/**
 * Gets the props of the edited no-code component with a prop made from an
 * input added.
 *
 * @returns A function that takes the prop the server defined for the input and
 *   the input's value, and returns the result of addPropFromInput().
 *
 * @see addPropFromInput()
 */
const useAddPropFromInput = () => {
  const definition = useAppSelector(selectNoCodeComponent);
  const retiredNames = usePublishedNoCodeComponent()?.retiredNames?.props;
  return useCallback(
    (newProp: NewPropFromInput, value: unknown) =>
      definition
        ? addPropFromInput(definition, newProp, value, retiredNames)
        : undefined,
    [definition, retiredNames],
  );
};

export default useAddPropFromInput;
