import { createContext } from 'react';

import type { PropSourceSuggestions } from './adapterSource';

/**
 * The prop source suggestions of the component instance form that is shown.
 *
 * The server sends them once with the form of a content template, not with
 * every prop: the suggestions of the props refer to the same field
 * candidates. A prop linker finds the suggestions of its prop here.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::buildComponentInstanceForm()
 * @see ui/src/components/ComponentInstanceForm.tsx
 * @see ui/src/components/form/components/drupal/PropLinker.tsx
 */
const PropSourceSuggestionsContext = createContext<
  PropSourceSuggestions | undefined
>(undefined);

export default PropSourceSuggestionsContext;
