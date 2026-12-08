import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';
import { QuestionMarkCircledIcon } from '@radix-ui/react-icons';
import { Box, Flex, Heading, Spinner, Text, Tooltip } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import { selectCodeComponentProperty } from '@/features/code-editor/codeEditorSlice';
import Props, {
  getPropField,
} from '@/features/code-editor/component-data/Props';
import { getSlotNameField } from '@/features/code-editor/component-data/Slots';
import { getPropMachineName } from '@/features/code-editor/utils/utils';
import {
  getLinkedComponentProps,
  selectModel,
} from '@/features/layout/layoutModelSlice';
import ComponentSlots from '@/features/no-code-component/ComponentSlots';
import {
  getUnlinkedPropIds,
  NO_CODE_EXCLUDED_PROP_TYPES,
} from '@/features/no-code-component/noCodeComponent';
import useNoCodeComponentSync from '@/features/no-code-component/useNoCodeComponentSync';

import type React from 'react';
import type { PropFocusState } from '@/features/no-code-component/noCodeComponent';

const SectionHeading: React.FC<{ title: string; help: string }> = ({
  title,
  help,
}) => (
  <Flex align="center" gap="1" mb="2">
    <Heading as="h3" size="2" weight="medium">
      {title}
    </Heading>
    <Tooltip content={help}>
      <QuestionMarkCircledIcon aria-label={help} />
    </Tooltip>
  </Flex>
);

/**
 * Scrolls to a prop or slot field and focuses it, once its panel is shown.
 *
 * The link that asks for the field can also change the selection, which shows
 * this panel only on a later render.
 */
const revealField = (getField: () => HTMLElement | null, frames = 30) => {
  const field = getField();
  if (!field) {
    return;
  }
  if (field.closest('[hidden]')) {
    if (frames > 0) {
      requestAnimationFrame(() => revealField(getField, frames - 1));
    }
    return;
  }
  // Test environments such as jsdom do not implement scrolling.
  field.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  field.focus({ preventScroll: true });
};

/**
 * Pattern editor: the props and slots of a synced pattern.
 *
 * Props and slots are edited with the code editor's props and slots UI.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
const NoCodeComponentPanel: React.FC = () => {
  const {
    isLoaded,
    flushPendingSync,
    reservedPropNames,
    namedPropIds,
    checkPropName,
    hasInvalidProps,
    slotNameErrors,
  } = useNoCodeComponentSync();
  const props = useAppSelector(selectCodeComponentProperty('props'));
  const slots = useAppSelector(selectCodeComponentProperty('slots'));
  const model = useAppSelector(selectModel);
  // A link, such as one from a Review error, can ask for a prop by its machine
  // name, and a slot's menu for a slot by its ID. It is shown once for each
  // navigation.
  const location = useLocation();
  const focus = location.state as PropFocusState | null;
  const focusedLocationRef = useRef<string>();
  useEffect(() => {
    if (!isLoaded || focusedLocationRef.current === location.key) {
      return;
    }
    const prop = props.find(
      ({ name }) =>
        !!focus?.focusProp && getPropMachineName(name) === focus.focusProp,
    );
    const slot = slots.find(({ id }) => id === focus?.focusSlotId);
    if (prop) {
      focusedLocationRef.current = location.key;
      revealField(() => getPropField(prop.id, !!focus?.focusExample));
    } else if (slot) {
      focusedLocationRef.current = location.key;
      revealField(() => getSlotNameField(slot.id));
    }
  }, [isLoaded, props, slots, focus, location.key]);
  const propNotes = useMemo(
    () =>
      new Map(
        [...getUnlinkedPropIds(props, getLinkedComponentProps(model))].map(
          (id) => [id, 'Not linked'],
        ),
      ),
    [props, model],
  );

  return (
    <Flex
      direction="column"
      gap="5"
      my="4"
      data-testid="canvas-component-panel"
    >
      {/* Leaving a prop or slot field saves its change right away, before a
          click elsewhere, such as on another pattern, leaves the pattern
          editor. */}
      <Text size="1" color="gray">
        Pages show the published version. Publish to update them.
      </Text>
      <Box onBlur={flushPendingSync}>
        <SectionHeading
          title="Props"
          help="Content creators fill in props on each instance. Link a prop in the settings of a component inside this one."
        />
        {hasInvalidProps && (
          <Text as="p" size="1" color="red" mb="2" role="status">
            Fix the highlighted props to save them.
          </Text>
        )}
        {isLoaded ? (
          <ErrorBoundary title="An unexpected error has occurred while displaying props.">
            <Props
              excludedPropTypes={NO_CODE_EXCLUDED_PROP_TYPES}
              reservedNames={reservedPropNames}
              namedPropIds={namedPropIds}
              checkPropName={checkPropName}
              propNotes={propNotes}
              lockedPropsNotice="Published props keep their name, type, and options, because pages use them. Removing a prop clears its value on every page."
              hideLockedNoticeWhenRemoved
            />
          </ErrorBoundary>
        ) : (
          <Spinner />
        )}
      </Box>
      <Box onBlur={flushPendingSync} data-testid="canvas-component-slots">
        <SectionHeading
          title="Slots"
          help="Content creators add content to slots on each instance. Each slot uses an empty slot of a component inside this one."
        />
        {slotNameErrors.size > 0 && (
          <Text as="p" size="1" color="red" mb="2" role="status">
            Fix the highlighted slots to save them.
          </Text>
        )}
        {isLoaded ? (
          <ErrorBoundary title="An unexpected error has occurred while displaying slots.">
            <ComponentSlots nameErrors={slotNameErrors} />
          </ErrorBoundary>
        ) : (
          <Spinner />
        )}
      </Box>
    </Flex>
  );
};

export default NoCodeComponentPanel;
