import { useCallback } from 'react';

import { useAppSelector } from '@/app/hooks';
import {
  isComponentPropSource,
  isEvaluatedComponentModel,
  selectNoCodeComponent,
} from '@/features/layout/layoutModelSlice';
import { getLinkedInputExampleProps } from '@/features/no-code-component/noCodeComponent';
import { usePublishedNoCodeProps } from '@/features/no-code-component/usePublishedNoCodeComponent';

import type {
  ComponentModel,
  NoCodeComponentDefinition,
  PropSource,
} from '@/features/layout/layoutModelSlice';

/**
 * Gets the props to save with a link from an input to a component prop.
 *
 * In the pattern editor, linking an input with a static value to a prop that
 * is not published yet makes the value the prop's example.
 *
 * @returns A function that takes the input's name, its component's model, and
 *   the new source, and returns the props with the new example, or undefined
 *   when the props stay.
 *
 * @see getLinkedInputExampleProps()
 */
const useLinkedInputExample = () => {
  const definition = useAppSelector(selectNoCodeComponent);
  const publishedProps = usePublishedNoCodeProps().props;
  return useCallback(
    (
      inputName: string,
      model: ComponentModel,
      newSource: PropSource,
    ): NoCodeComponentDefinition['props'] | undefined => {
      const source = isEvaluatedComponentModel(model)
        ? model.source[inputName]
        : undefined;
      if (
        !definition ||
        !publishedProps ||
        !isComponentPropSource(newSource) ||
        !source?.sourceType.startsWith('static:')
      ) {
        return undefined;
      }
      return getLinkedInputExampleProps(
        definition.props,
        newSource.prop,
        model.resolved[inputName],
        publishedProps,
      );
    },
    [definition, publishedProps],
  );
};

export default useLinkedInputExample;
