import { useContext, useMemo } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Box, Flex } from '@radix-ui/themes';

import {
  conditionHint,
  expandPropSuggestions,
  isAdaptedSource,
  isAdapterConfigurable,
  linkedFieldKind,
  linkedSourceBadge,
  parseLinkedSourceDescription,
  propOutputSchema,
  textTokenStep,
} from '@/components/form/components/drupal/adapterSource';
import FieldTypeIcon from '@/components/form/components/drupal/FieldTypeIcon';
import InputDescription from '@/components/form/components/drupal/InputDescription';
import {
  storedPanelSteps,
  usePropLinkController,
} from '@/components/form/components/drupal/PropLinkController';
import PropSourceSuggestionsContext from '@/components/form/components/drupal/PropSourceSuggestionsContext';
import TokenTextField from '@/components/form/components/drupal/TokenTextField';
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
 * "Is set / not set: Sponsor". A condition says what it tests, as the title
 * of the panel does: "Published" with "Is on", not "Equals". The badge is one button: it opens the
 * transform panel, whose field row changes the field and whose steps the
 * transform. A field without a transform opens the panel with its field row
 * only.
 *
 * A text prop that takes field tokens shows no badge when its input can show
 * the stored value: the input shows the text with its fields as tokens (see
 * TokenTextField and textTokenStep). That is a Compose text, and also a
 * plain text field of the text inputs of Compose text that is linked as it
 * is, or one transform that a pill can hold: a text of one pill (ADR 0025
 * decision 47). Every other prop, and every other stored value, shows the
 * badge.
 *
 * @see ui/src/components/form/components/drupal/PropLinker.tsx
 */
const LinkedFieldBox = ({
  title,
  sourceDescription,
  propName,
  description,
  descriptionDisplay,
}: {
  title: string;
  // What the title names, part by part (see LinkedSourceDescription): the
  // JSON of the attribute, which the form parses.
  sourceDescription?: unknown;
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
  const adapterSuggestions = useMemo(
    () =>
      expandPropSuggestions(propSourceSuggestions, propName).filter(
        (item): item is AdapterSuggestion => !!item.adapter,
      ),
    [propSourceSuggestions, propName],
  );
  // The transform that reads the field, as the panel shows it: the badge
  // names the operator of a condition, as the title of the panel does.
  const fieldStep = useMemo(() => {
    const step = storedPanelSteps(storedSource, adapterSuggestions, true)?.[0];
    return step
      ? {
          id: step.adapter.id,
          hint: conditionHint(step, {
            suggestions: adapterSuggestions.filter((item) =>
              isAdapterConfigurable(item.adapter),
            ),
            propSchema: propOutputSchema(adapterSuggestions),
          }),
        }
      : undefined;
  }, [storedSource, adapterSuggestions]);
  const badge = useMemo(
    () =>
      linkedSourceBadge(
        parseLinkedSourceDescription(sourceDescription),
        isAdaptedSource(storedSource),
        fieldStep,
      ),
    [sourceDescription, storedSource, fieldStep],
  );
  const kind = useMemo(() => {
    const key = JSON.stringify(badge.fieldSource);
    const candidate = badge.fieldSource
      ? Object.values(propSourceSuggestions?.candidates ?? {}).find(
          (item) => JSON.stringify(item.source) === key,
        )
      : undefined;
    return linkedFieldKind(
      badge,
      candidate,
      propOutputSchema(adapterSuggestions),
      adapterSuggestions,
    );
  }, [badge, propSourceSuggestions, adapterSuggestions]);
  // The text step that the input with field tokens shows, if it can.
  const tokenStep = useMemo(
    () => textTokenStep(storedSource, adapterSuggestions),
    [storedSource, adapterSuggestions],
  );
  const name = badge.field ?? title;

  const { openStoredLink, requestFocus, cancelFocusRequest } =
    usePropLinkController(selectedComponent, propName);
  const patchProp = usePatchProp();
  const unlinkField = async () => {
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
    requestFocus({ kind: 'linker' });
    const result = await patchProp(
      inputUIData,
      propName,
      {
        expression: propData.expression,
        sourceType: propData.sourceType,
        sourceTypeSettings: propData.sourceTypeSettings,
      },
      default_values.resolved,
    );
    if (result && 'error' in result && result.error) {
      cancelFocusRequest();
    }
  };
  // The panel of the prop, rendered with its "Add field" button (see
  // PropLinker), opens with the stored transform. When it cannot show it,
  // the field menu of "Add field" opens instead, as one that replaces the
  // value.
  const editLink = () =>
    openStoredLink(storedPanelSteps(storedSource, adapterSuggestions, true));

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
        {tokenStep ? (
          <TokenTextField
            propName={propName}
            storedSource={storedSource}
            storedStep={tokenStep}
          />
        ) : (
          <Flex className={styles.wrapper} mb="2" title={fullLabel}>
            <button
              type="button"
              className={styles.badgeButton}
              aria-haspopup="dialog"
              aria-label={`${propName}: ${[badge.fieldPath ?? name, badge.hint].filter(Boolean).join(', ')}. Edit the link`}
              onClick={editLink}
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
                  className={styles.hint}
                  data-testid={`linked-field-hint-${propName}`}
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
        )}
      </InputDescription>
    </Box>
  );
};

export default LinkedFieldBox;
