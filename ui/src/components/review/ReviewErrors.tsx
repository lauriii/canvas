import { useState } from 'react';
import clsx from 'clsx';
import DOMPurify from 'dompurify';
import parse from 'html-react-parser';
import { Link, useParams } from 'react-router';
import * as Collapsible from '@radix-ui/react-collapsible';
import {
  ExclamationTriangleIcon,
  OpenInNewWindowIcon,
} from '@radix-ui/react-icons';
import {
  Box,
  ChevronDownIcon,
  Flex,
  Heading,
  Separator,
  Text,
} from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import ChangeIcon from '@/components/review/changes/ChangeIcon';
import { getGroupLabel } from '@/components/review/utils';
import {
  selectLayout,
  selectNoCodeComponent,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentSlotSelection,
  getPropFocusFromPointer,
} from '@/features/no-code-component/noCodeComponent';
import { clearSelection } from '@/features/ui/uiSlice';
import { removeComponentFromPathname } from '@/utils/route-utils';

import type { ErrorResponse } from '@/services/pendingChangesApi';
import type { UnpublishedChange } from '@/types/Review';

import detailsStyle from '@/components/form/components/AccordionAndDetails.module.css';
import style from '@/components/review/ReviewErrors.module.css';

interface ReviewErrorsProps {
  errorState: ErrorResponse | undefined;
  // The changes the errors are about, which tell a component from a pattern.
  changes?: UnpublishedChange[];
  // Called when an error link is followed, such as to close the review.
  onNavigate?: () => void;
}

interface EntityError {
  detail: string;
  meta?: {
    label?: string;
    entity_type?: string;
    entity_id?: string | number;
  };
  entityLabel: string;
  source: {
    pointer?: string;
  };
}

interface ErrorsByEntity {
  [key: string]: EntityError[];
}

interface ErrorGroupProps {
  errorGroup: EntityError[];
  changes?: UnpublishedChange[];
  onNavigate?: () => void;
}

const getEntityLabel = (
  error: ErrorResponse['errors'][number],
): string | null => {
  if (!error.meta?.label) {
    return null;
  }

  if (error.meta.entity_type === 'brand_kit') {
    return getGroupLabel(error.meta.entity_type);
  }

  return error.meta.label;
};

/**
 * Gets the editor path that shows the source of an error.
 *
 * @param error - The error.
 * @param isComponent - Whether the error is about a no-code component, which
 *   is edited in the component editor.
 * @param findSlotSelection - Finds the component to select for a slot error of
 *   the open component.
 */
const getErrorPath = (
  error: EntityError,
  isComponent: boolean,
  findSlotSelection?: (slotName: string) => string | undefined,
): string | null => {
  if (!error.meta?.entity_type || !error.meta?.entity_id) {
    return null;
  }

  if (error.meta.entity_type === 'brand_kit') {
    return null;
  }

  let errorPath =
    error.meta.entity_type === 'pattern'
      ? `/${isComponent ? 'component' : 'pattern'}/${error.meta.entity_id}`
      : `/editor/${error.meta.entity_type}/${error.meta.entity_id}`;
  let componentId = '';

  if (typeof error.source.pointer === 'string') {
    const sourcePointerParts = error.source.pointer.split('.');
    // Find the UUID in the pointer.
    componentId = sourcePointerParts
      .reverse()
      .filter((part) =>
        part.match(
          /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/,
        ),
      )?.[0];
  }

  // Slot errors of a component name the slot, not the content in it.
  const slotName = error.source.pointer?.match(/^slots\.([^.]+)$/)?.[1];
  if (!componentId && slotName && error.meta.entity_type === 'pattern') {
    componentId = findSlotSelection?.(slotName) ?? '';
  }

  if (componentId) {
    errorPath = `${errorPath}/component/${componentId}`;
  }

  return errorPath;
};

const ErrorGroup: React.FC<ErrorGroupProps> = ({
  errorGroup,
  changes,
  onNavigate,
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const dispatch = useAppDispatch();
  const { patternId } = useParams();
  const layout = useAppSelector(selectLayout);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const { entity_type: entityType = '', entity_id: entityId = '' } =
    errorGroup[0]?.meta ?? {};
  const isComponent = !!changes?.some(
    (change) =>
      change.isComponent &&
      change.entity_type === entityType &&
      String(change.entity_id) === String(entityId),
  );
  // Only the open component's tree is loaded.
  const findSlotSelection =
    entityType === 'pattern' && String(entityId) === patternId
      ? (slotName: string) =>
          findComponentSlotSelection(layout, noCodeComponent?.slots, slotName)
      : undefined;
  return (
    <Collapsible.Root
      data-testid="error-details"
      open={isOpen}
      onOpenChange={setIsOpen}
    >
      <Collapsible.Trigger className={style.collapseButton}>
        <Flex px="1" py="2" gap="2" align="center">
          <ChangeIcon
            entityType={entityType}
            entityId={entityId}
            isComponent={isComponent}
          />
          <Heading as="h4" size="1" weight="regular">
            {errorGroup[0].entityLabel}
          </Heading>
          <ChevronDownIcon
            className={clsx(style.chevron, !isOpen && style.closed)}
            aria-hidden
          />
        </Flex>
      </Collapsible.Trigger>

      <Collapsible.Content
        className={clsx(detailsStyle.content, detailsStyle.detailsContent)}
      >
        {errorGroup.map((error: EntityError, ix: number) => {
          const errorPath = getErrorPath(error, isComponent, findSlotSelection);
          // The Component panel shows the prop that a component error is
          // about.
          const propFocus =
            entityType === 'pattern'
              ? getPropFocusFromPointer(error.source.pointer)
              : undefined;

          return (
            <Flex px="5" py="1" gap="2" align="start" key={ix}>
              <Flex pt="2.5px">
                <ExclamationTriangleIcon color="red" />
              </Flex>
              <Text size="1" data-testid="publish-error-detail">
                {parse(DOMPurify.sanitize(error.detail))}{' '}
                {errorPath && (
                  <Link
                    data-testid="publish-error-link"
                    to={errorPath}
                    state={propFocus}
                    aria-label="Go to the problem"
                    onClick={() => {
                      // Without a component in the route, the selection is
                      // not changed by it. Clearing it shows the editor's own
                      // panel, such as the Component panel.
                      if (
                        removeComponentFromPathname(errorPath) === errorPath
                      ) {
                        dispatch(clearSelection());
                      }
                      onNavigate?.();
                    }}
                  >
                    {
                      <OpenInNewWindowIcon
                        color="blue"
                        width="16"
                        height="16"
                        style={{ position: 'relative', top: '4px' }}
                        aria-hidden
                      />
                    }
                  </Link>
                )}
              </Text>
            </Flex>
          );
        })}
      </Collapsible.Content>
    </Collapsible.Root>
  );
};

const ReviewErrors: React.FC<ReviewErrorsProps> = ({
  errorState,
  changes,
  onNavigate,
}) => {
  const [isOpen, setIsOpen] = useState(true);

  if (errorState?.errors?.length) {
    // Organize errors by entity label.
    const errorsByEntity: ErrorsByEntity = errorState.errors.reduce(
      (carry, error) => {
        const label = getEntityLabel(error);
        if (label) {
          if (!carry[label]) {
            carry[label] = [];
          }
          carry[label].push({
            ...error,
            entityLabel: label,
          });
        }
        return carry;
      },
      {} as ErrorsByEntity,
    );
    return (
      <Box
        data-testid="canvas-review-publish-errors"
        maxWidth="360px"
        className={style.reviewErrors}
      >
        <Box px="4" pb="2" pt="5">
          <Collapsible.Root open={isOpen} onOpenChange={setIsOpen}>
            <Collapsible.Trigger className={style.collapseButton}>
              <Flex gap="2" mb="1" align="center">
                <ExclamationTriangleIcon color="red" />
                <Heading as="h3" size="1" mb="0">
                  {errorState.errors.length} Error
                  {errorState.errors.length > 1 ? 's' : ''}
                </Heading>
                <ChevronDownIcon
                  className={clsx(style.chevron, !isOpen && style.closed)}
                />
              </Flex>
            </Collapsible.Trigger>

            <Collapsible.Content
              className={clsx(
                detailsStyle.content,
                detailsStyle.detailsContent,
              )}
            >
              {Object.values(errorsByEntity).map(
                (errorGroup: EntityError[], ix: number) => (
                  <ErrorGroup
                    key={ix}
                    errorGroup={errorGroup}
                    changes={changes}
                    onNavigate={onNavigate}
                  />
                ),
              )}
            </Collapsible.Content>
          </Collapsible.Root>
        </Box>
        <Separator my="3" size="4" />
      </Box>
    );
  }
  return null;
};

export default ReviewErrors;
