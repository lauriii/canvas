import { useContext, useMemo } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Box, Flex } from '@radix-ui/themes';

import {
  expandPropSuggestions,
  fieldValueKind,
  linkedSourceBadge,
  propOutputSchema,
} from '@/components/form/components/drupal/adapterSource';
import FieldTypeIcon from '@/components/form/components/drupal/FieldTypeIcon';
import InputDescription from '@/components/form/components/drupal/InputDescription';
import {
  focusPropLinkerWhenRendered,
  OPEN_PROP_LINKER_EVENT,
} from '@/components/form/components/drupal/PropLinker';
import PropSourceSuggestionsContext from '@/components/form/components/drupal/PropSourceSuggestionsContext';
import { isEvaluatedComponentModel } from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { usePatchProp } from '@/services/preview';

import type { AdapterSuggestion } from '@/components/form/components/drupal/adapterSource';
import type {
  CanvasComponent,
  DefaultValues,
  FieldDataItem,
  PropSourceComponent,
} from '@/types/Component';

import styles from './LinkedFieldBox.module.css';

const ARROW_SEPARATOR = ' → ';
const SLASH_SEPARATOR = ' / ';

/**
 * The badge of a prop that is linked to a field.
 *
 * It names the field, with the icon of its kind of value, and what is done
 * with it when the prop holds a transform: "Sponsor" with "Is set", not
 * "Is set / not set: Sponsor". Clicking it opens the menu of the prop, where
 * the field is checked and "Edit transform" is the first item.
 *
 * @see ui/src/components/form/components/drupal/PropLinker.tsx
 */
const LinkedFieldBox = ({
  title,
  propName,
  description,
  descriptionDisplay,
}: {
  title: string;
  propName: string;
  description: string;
  descriptionDisplay?: 'before' | 'after' | 'invisible';
}) => {
  // Convert arrows to slashes for the full label display
  const fullLabel = title.replaceAll(ARROW_SEPARATOR, SLASH_SEPARATOR);

  const inputUIData = useInputUIData();
  const { components, selectedComponentType, model, selectedComponent } =
    inputUIData;
  const selectedModel = model?.[selectedComponent];
  const storedSource =
    selectedModel && isEvaluatedComponentModel(selectedModel)
      ? selectedModel.source?.[propName]
      : undefined;
  const propSourceSuggestions = useContext(PropSourceSuggestionsContext);
  const badge = useMemo(
    () => linkedSourceBadge(title, storedSource),
    [title, storedSource],
  );
  // The kind of value of the field: what the server says about the field,
  // else, for a field that is linked as it is, the shape of the prop.
  const kind = useMemo(() => {
    if (!badge.fieldSource) {
      return fieldValueKind(undefined);
    }
    const key = JSON.stringify(badge.fieldSource);
    const candidate = Object.values(
      propSourceSuggestions?.candidates ?? {},
    ).find((item) => JSON.stringify(item.source) === key);
    if (candidate) {
      return fieldValueKind(candidate.schema, candidate.options);
    }
    if (badge.adapted) {
      return fieldValueKind(undefined);
    }
    const adapterSuggestions = expandPropSuggestions(
      propSourceSuggestions,
      propName,
    ).filter((item): item is AdapterSuggestion => !!item.adapter);
    return fieldValueKind(propOutputSchema(adapterSuggestions));
  }, [badge, propSourceSuggestions, propName]);
  const name = badge.field ?? title;

  const patchProp = usePatchProp();
  const unlinkField = () => {
    const component: CanvasComponent | undefined =
      components?.[selectedComponentType];
    if (!component) {
      return;
    }

    const propData: FieldDataItem | undefined = (
      component as PropSourceComponent
    ).propSources?.[propName];
    if (!propData) {
      return;
    }
    const default_values: DefaultValues = propData?.default_values || {};
    // The badge goes away with the button that has the focus.
    focusPropLinkerWhenRendered(propName);
    patchProp(
      inputUIData,
      propName,
      {
        expression: propData.expression,
        sourceType: propData.sourceType,
        sourceTypeSettings: propData.sourceTypeSettings,
      },
      default_values.resolved,
    );
  };
  const openLinker = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.dispatchEvent(
      new CustomEvent(OPEN_PROP_LINKER_EVENT, {
        bubbles: true,
        detail: { propName },
      }),
    );
  };

  return (
    <Box
      mb="4"
      data-testid={`linked-field-box-${propName}`}
      data-linked-transform={badge.adapted || undefined}
    >
      <InputDescription
        description={description}
        descriptionDisplay={descriptionDisplay}
      >
        <Flex className={styles.wrapper} mb="2" title={fullLabel}>
          <button
            type="button"
            className={styles.badgeButton}
            aria-haspopup="menu"
            aria-label={`${propName}: ${[badge.fieldPath ?? name, badge.hint]
              .filter(Boolean)
              .join(', ')}. Change the link`}
            onClick={openLinker}
          >
            <span className={clsx(styles.linkIcon, styles.iconBox)}>
              <FieldTypeIcon kind={kind} />
            </span>
            <span
              data-testid={`linked-field-label-${propName}`}
              className={styles.text}
            >
              {name}
            </span>
            {badge.hint && (
              <span
                data-testid={`linked-field-hint-${propName}`}
                className={styles.hint}
              >
                {badge.hint}
              </span>
            )}
          </button>
          <button
            type="button"
            className={clsx(styles.iconBox, styles.closeIcon)}
            aria-label={`Unlink ${propName}`}
            onClick={unlinkField}
          >
            <Cross2Icon aria-hidden />
          </button>
        </Flex>
      </InputDescription>
    </Box>
  );
};

export default LinkedFieldBox;
