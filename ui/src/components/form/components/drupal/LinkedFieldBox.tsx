import clsx from 'clsx';
import { Cross2Icon, TextIcon } from '@radix-ui/react-icons';
import { Box, Flex, Text } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import InputDescription from '@/components/form/components/drupal/InputDescription';
import derivedPropTypes from '@/features/code-editor/component-data/derivedPropTypes';
import { deserializeProps } from '@/features/code-editor/utils/utils';
import {
  isComponentPropSource,
  isEvaluatedComponentModel,
  selectNoCodeComponent,
} from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { usePatchProp } from '@/services/preview';

import type {
  CanvasComponent,
  DefaultValues,
  FieldDataItem,
  PropSourceComponent,
} from '@/types/Component';

import styles from './LinkedFieldBox.module.css';

const ARROW_SEPARATOR = ' → ';
const SLASH_SEPARATOR = ' / ';

const LinkedFieldBox = ({
  title,
  propName,
  description,
  descriptionDisplay,
  warning,
}: {
  title: string;
  propName: string;
  description: string;
  descriptionDisplay?: 'before' | 'after' | 'invisible';
  warning?: string;
}) => {
  const inputUIData = useInputUIData();
  const { components, selectedComponentType, model, selectedComponent } =
    inputUIData;
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const selectedModel = model?.[selectedComponent];
  const linkedSource =
    selectedModel && isEvaluatedComponentModel(selectedModel)
      ? selectedModel.source[propName]
      : undefined;
  // The server labels a link to a no-code component's prop with the prop's
  // title once the prop is auto-saved, so show its current title instead.
  const linkedPropName = isComponentPropSource(linkedSource)
    ? linkedSource.prop
    : undefined;
  const linkedProp = linkedPropName
    ? noCodeComponent?.props[linkedPropName]
    : undefined;
  const label = linkedProp?.title || title;
  // A link to a component prop shows the prop's type. A link to a field keeps
  // the text icon.
  const linkedPropType =
    linkedPropName && linkedProp
      ? deserializeProps({ [linkedPropName]: linkedProp })[0]?.derivedType
      : undefined;
  const TypeIcon =
    derivedPropTypes.find((type) => type.type === linkedPropType)?.icon ??
    TextIcon;

  // Convert arrows to slashes for the full label display
  const fullLabel = label.replaceAll(ARROW_SEPARATOR, SLASH_SEPARATOR);
  // Extract just the last segment for the short title
  const parts = fullLabel.split(SLASH_SEPARATOR);
  const shortTitle = parts[parts.length - 1];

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

  return (
    <Box mb="4" data-testid={`linked-field-box-${propName}`}>
      <InputDescription
        description={description}
        descriptionDisplay={descriptionDisplay}
      >
        <Flex className={styles.wrapper} mb="2" title={fullLabel}>
          <Text className={clsx(styles.linkIcon, styles.iconBox)}>
            <TypeIcon />
          </Text>
          <Text
            data-testid={`linked-field-label-${propName}`}
            className={styles.text}
          >
            {shortTitle}
          </Text>
          <button
            className={clsx(styles.iconBox, styles.closeIcon)}
            onClick={unlinkField}
            aria-label={`Unlink ${shortTitle}`}
          >
            <Cross2Icon />
          </button>
        </Flex>
        {warning && (
          <Text
            as="p"
            mb="2"
            color="red"
            size="1"
            role="alert"
            data-testid={`linked-field-warning-${propName}`}
          >
            {warning}
          </Text>
        )}
      </InputDescription>
    </Box>
  );
};

export default LinkedFieldBox;
