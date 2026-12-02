import { useContext, useMemo } from 'react';
import clsx from 'clsx';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Box, Flex } from '@radix-ui/themes';

import {
  expandPropSuggestions,
  linkedFieldKind,
  linkedSourceBadge,
  propOutputSchema,
  textTokenStep,
} from '@/components/form/components/drupal/adapterSource';
import FieldTypeIcon from '@/components/form/components/drupal/FieldTypeIcon';
import InputDescription from '@/components/form/components/drupal/InputDescription';
import {
  focusPropLinkerWhenRendered,
  OPEN_PROP_LINKER_EVENT,
  OPEN_TRANSFORM_PANEL_EVENT,
  stopDeleteKeys,
} from '@/components/form/components/drupal/PropLinker';
import PropSourceSuggestionsContext from '@/components/form/components/drupal/PropSourceSuggestionsContext';
import TokenTextField from '@/components/form/components/drupal/TokenTextField';
import { isEvaluatedComponentModel } from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { usePatchProp } from '@/services/preview';

import type { AdapterSuggestion } from '@/components/form/components/drupal/adapterSource';
import type { OpenTransformPanelDetail } from '@/components/form/components/drupal/PropLinker';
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
 * "Is set / not set: Sponsor". Clicking the badge of a transform opens the
 * transform panel; clicking the badge of a field opens the menu of the prop,
 * where the field is checked. The field of a transform is changed in that
 * menu, through the link icon of the prop.
 *
 * A text prop that holds a Compose text shows no badge: its input shows the
 * text with its fields as tokens (see TokenTextField), when that input can
 * show the stored value.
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
  const adapterSuggestions = useMemo(
    () =>
      expandPropSuggestions(propSourceSuggestions, propName).filter(
        (item): item is AdapterSuggestion => !!item.adapter,
      ),
    [propSourceSuggestions, propName],
  );
  const badge = useMemo(
    () => linkedSourceBadge(title, storedSource),
    [title, storedSource],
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
    );
  }, [badge, propSourceSuggestions, adapterSuggestions]);
  // The text step that the input with field tokens shows, if it can.
  const tokenStep = useMemo(
    () => textTokenStep(storedSource, adapterSuggestions),
    [storedSource, adapterSuggestions],
  );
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
    focusPropLinkerWhenRendered(selectedComponent, propName);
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
    // A transform opens in the panel. The prop linker cancels the event when
    // it opened the panel; when the panel cannot show the stored transform,
    // the menu opens instead.
    const panelOpened =
      badge.adapted &&
      !event.currentTarget.dispatchEvent(
        new CustomEvent<OpenTransformPanelDetail>(OPEN_TRANSFORM_PANEL_EVENT, {
          bubbles: true,
          cancelable: true,
          detail: { propName, steps: null },
        }),
      );
    if (panelOpened) {
      return;
    }
    event.currentTarget.dispatchEvent(
      new CustomEvent(OPEN_PROP_LINKER_EVENT, {
        bubbles: true,
        detail: { propName },
      }),
    );
  };

  return (
    // Backspace and Delete on the badge, the unlink button or the input with
    // field tokens must not delete the selected component (see
    // stopDeleteKeys).
    <Box
      mb="4"
      onKeyDown={stopDeleteKeys}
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
              aria-haspopup={badge.adapted ? 'dialog' : 'menu'}
              aria-label={`${propName}: ${[badge.fieldPath ?? name, badge.hint]
                .filter(Boolean)
                .join(
                  ', ',
                )}. ${badge.adapted ? 'Edit the transform' : 'Change the link'}`}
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
        )}
      </InputDescription>
    </Box>
  );
};

export default LinkedFieldBox;
