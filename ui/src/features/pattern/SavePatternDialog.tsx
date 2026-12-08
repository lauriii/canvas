import { useCallback, useEffect, useState } from 'react';
import { Flex, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector, useAppStore } from '@/app/hooks';
import Dialog, { DialogFieldLabel } from '@/components/Dialog';
import {
  exposedSlotsToServer,
  findExposedSlotsInSubtree,
} from '@/features/layout/exposedSlots';
import {
  buildNewComponentLayoutModel,
  getLinkedComponentProps,
  replaceNode,
  selectExposedSlots,
  selectLayout,
  selectModel,
  selectNoCodeComponent,
  unlinkComponentPropSources,
} from '@/features/layout/layoutModelSlice';
import {
  findComponentByUuid,
  recurseNodes,
} from '@/features/layout/layoutUtils';
import useIsNoCodeComponentContext from '@/features/no-code-component/useIsNoCodeComponentContext';
import {
  selectDialogOpen,
  setDialogClosed,
  setDialogOpen,
} from '@/features/ui/dialogSlice';
import { selectSelectedComponentUuid } from '@/features/ui/uiSlice';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useGetComponentName from '@/hooks/useGetComponentName';
import {
  componentAndLayoutApi,
  useGetComponentsQuery,
} from '@/services/componentAndLayout';
import { useSavePatternMutation } from '@/services/patterns';
import { waitForComponentUpdates, waitForLayoutSave } from '@/services/preview';

import {
  isNoCodeComponent,
  NO_CODE_COMPONENT_PREFIX,
} from './noCodeComponentId';
import {
  EMPTY_NAME_MESSAGE,
  getPatternErrorMessage,
  getSavePatternDescription,
  PATTERN_NAME_MAX_LENGTH,
} from './savePatternDialogText';
import useComponentNameWarning, {
  getAvailableComponentName,
} from './useComponentNameWarning';

import type React from 'react';
import type { SerializedError } from '@reduxjs/toolkit';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type {
  ComponentModels,
  ComponentNode,
  EvaluatedComponentModel,
} from '@/features/layout/layoutModelSlice';

/**
 * Gets the message of a validation error (422) about the name, if any.
 *
 * The server derives the pattern ID from the name, so errors about either are
 * shown next to the name field.
 */
function getNameErrorMessage(
  error: FetchBaseQueryError | SerializedError | undefined,
): string | null {
  if (!error || !('status' in error) || error.status !== 422) {
    return null;
  }
  const errors = (
    error.data as {
      errors?: { detail?: string; source?: { pointer?: string } }[];
    }
  )?.errors;
  const messages = (Array.isArray(errors) ? errors : [])
    .filter(({ source }) => ['label', 'id'].includes(source?.pointer ?? ''))
    .map(({ detail }) => detail)
    .filter(Boolean);
  return messages.length > 0 ? messages.join(' ') : null;
}

/**
 * Gets the models of a component and its descendants.
 */
function getSubtreeModels(
  node: ComponentNode,
  model: ComponentModels,
): ComponentModels {
  const subtreeModels: ComponentModels = {};
  if (model[node.uuid]) {
    subtreeModels[node.uuid] = model[node.uuid];
  }
  recurseNodes(node, (descendant) => {
    if (model[descendant.uuid]) {
      subtreeModels[descendant.uuid] = model[descendant.uuid];
    }
  });
  return subtreeModels;
}

/**
 * Saves the selected component and its descendants to the library.
 *
 * In `pattern` mode the result is a pattern, which is copied on insert. In
 * `component` mode it is a no-code component (a synced pattern). An instance
 * of it replaces the selection, so the page uses the component, and the
 * component opens in the pattern editor to define its props.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
const SavePatternDialog: React.FC<{ mode?: 'pattern' | 'component' }> = ({
  mode = 'pattern',
}) => {
  const isComponent = mode === 'component';
  const dialogKey = isComponent ? 'saveAsComponent' : 'saveAsPattern';
  const isOpen = useAppSelector(selectDialogOpen)[dialogKey];
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const { navigateToNoCodeComponentEditor } = useEditorNavigation();
  const selectedComponent = useAppSelector(selectSelectedComponentUuid);
  const model = useAppSelector(selectModel);
  const layout = useAppSelector(selectLayout);
  const { data: components } = useGetComponentsQuery();
  // The selection when the dialog opened. Saving a component replaces the
  // selection with an instance of it, under the same UUID, and that must not
  // change what the dialog says or saves. It is kept after closing, so the
  // closing dialog does not change either, and cleared when it opens again.
  const [subject, setSubject] = useState<{
    uuid: string;
    name: string;
  } | null>(null);
  const subjectUuid = subject?.uuid ?? selectedComponent;
  const selectedNode = findComponentByUuid(layout, subjectUuid || '');
  const selectedComponentName = useGetComponentName(selectedNode);
  const subjectName = subject?.name ?? selectedComponentName;
  const exposedSlots = useAppSelector(selectExposedSlots);
  const noCodeComponent = useAppSelector(selectNoCodeComponent);
  const isInComponent = useIsNoCodeComponentContext();
  // A content template's exposed slot cannot move into a component, so a
  // selection that holds one stays as it is.
  const [heldSlot] = selectedNode
    ? findExposedSlotsInSubtree(exposedSlots, selectedNode)
    : [];
  // Slots of the component being edited move into the new component, which
  // gets slots with the same names.
  const carriedSlots =
    isComponent && selectedNode
      ? findExposedSlotsInSubtree(noCodeComponent?.slots, selectedNode)
      : [];
  // Inputs linked to the props of the component being edited. A pattern
  // cannot keep these links, so it gets static values instead.
  const linkedProps =
    selectedNode && noCodeComponent
      ? getLinkedComponentProps(getSubtreeModels(selectedNode, model))
      : [];
  const [patternName, setPatternName] = useState('');
  // Whether the user has edited the name or tried to save, so an empty name
  // gets a message only after that.
  const [isNameTouched, setIsNameTouched] = useState(false);
  // Busy from the click until the dialog closes: saving, replacing the
  // selection, and waiting for the page to save are separate steps.
  const [isBusy, setIsBusy] = useState(false);
  const [savePattern, { isError, error, reset }] = useSavePatternMutation();
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setSubject(null);
      setPatternName('');
      setIsNameTouched(false);
      setIsBusy(false);
    }
  }
  const nameWarning = useComponentNameWarning(
    patternName,
    isComponent && isOpen,
  );

  const handleOpenChange = useCallback(
    (open: boolean) => {
      open
        ? dispatch(setDialogOpen(dialogKey))
        : dispatch(setDialogClosed(dialogKey));
      if (!open) {
        reset();
      }
    },
    [dialogKey, dispatch, reset],
  );

  // Captures the selection and suggests a name once per opening. This waits
  // for the components to load, because the selection's label comes from
  // them.
  useEffect(() => {
    if (!isOpen || subject || !selectedComponent || !selectedComponentName) {
      return;
    }
    setSubject({ uuid: selectedComponent, name: selectedComponentName });
    setPatternName(
      isComponent
        ? getAvailableComponentName(
            components,
            `${selectedComponentName} component`,
          )
        : `${selectedComponentName} pattern`,
    );
  }, [
    isOpen,
    subject,
    selectedComponent,
    selectedComponentName,
    isComponent,
    components,
  ]);

  const handleSaveClick = useCallback(async () => {
    if (!subject || !patternName.trim()) {
      setIsNameTouched(true);
      return;
    }

    // Save what the form shows, including a change it has not saved yet.
    setIsBusy(true);
    await waitForComponentUpdates();
    const state = store.getState();
    const thisNode = findComponentByUuid(selectLayout(state), subject.uuid);
    if (!thisNode) {
      setIsBusy(false);
      return;
    }
    let modelsToSave = getSubtreeModels(thisNode, selectModel(state));

    // A grid child's placement belongs to its place in the grid, not to the
    // pattern. Nested placements stay, because their grid comes along.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { placement, ...root } = thisNode;

    // Inside a component, a new component keeps the links to the props of the
    // component being edited: it gets the same props, and its instance links
    // them to the outer ones. A pattern gets static values instead.
    const carriedProps = getLinkedComponentProps(modelsToSave).filter(
      (prop) => noCodeComponent && Object.hasOwn(noCodeComponent.props, prop),
    );
    const slotsToSave = isComponent
      ? findExposedSlotsInSubtree(selectNoCodeComponent(state)?.slots, thisNode)
      : [];
    if (!isComponent) {
      modelsToSave = unlinkComponentPropSources(
        [root],
        modelsToSave,
        components,
      );
    }
    let savedPattern;
    try {
      savedPattern = await savePattern({
        layout: [root],
        model: modelsToSave,
        name: patternName,
        ...(isComponent && {
          synced: true,
          ...(noCodeComponent &&
            carriedProps.length > 0 && {
              props: Object.fromEntries(
                carriedProps.map((prop) => [prop, noCodeComponent.props[prop]]),
              ),
              required: noCodeComponent.required.filter((prop) =>
                carriedProps.includes(prop),
              ),
            }),
          ...(slotsToSave.length > 0 && {
            slots: exposedSlotsToServer(
              Object.fromEntries(
                slotsToSave.map(({ fieldName, definition }) => [
                  fieldName,
                  definition,
                ]),
              ),
            ),
          }),
        }),
      }).unwrap();
    } catch {
      // The dialog shows the error.
      setIsBusy(false);
      return;
    }

    if (isComponent && !heldSlot) {
      const components = await dispatch(
        componentAndLayoutApi.endpoints.getComponents.initiate(undefined, {
          forceRefetch: true,
          subscribe: false,
        }),
      )
        .unwrap()
        .catch(() => undefined);
      const component =
        components?.[`${NO_CODE_COMPONENT_PREFIX}${savedPattern.id}`];
      if (component) {
        const changedAt = Date.now();
        // The instance keeps the selection's UUID, so the selection and
        // the URL stay valid. The slots of the component being edited move
        // to the instance's slots of the same name.
        const instance = buildNewComponentLayoutModel(component, subject.uuid);
        const instanceModel = instance.model[
          subject.uuid
        ] as EvaluatedComponentModel;
        carriedProps.forEach((prop) => {
          instanceModel.source[prop] = { sourceType: 'component-prop', prop };
        });
        dispatch(replaceNode(instance));
        await waitForLayoutSave(store, changedAt);
      }
    }
    dispatch(setDialogClosed(dialogKey));
    reset();
    // Open the new component in the component editor to define its props. A
    // selection that stays here stays open.
    if (isComponent && !heldSlot) {
      navigateToNoCodeComponentEditor(savedPattern.id);
    }
  }, [
    savePattern,
    subject,
    patternName,
    isComponent,
    noCodeComponent,
    components,
    heldSlot,
    dispatch,
    store,
    dialogKey,
    reset,
    navigateToNoCodeComponentEditor,
  ]);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPatternName(event.target.value);
    setIsNameTouched(true);
    // A server error about the old name no longer applies.
    if (isError) {
      reset();
    }
  };

  useEffect(() => {
    if (isError) {
      console.error('Save failed', error);
    }
  }, [isError, error]);

  if (!subjectUuid) {
    return null;
  }

  const inputId = isComponent ? 'noCodeComponentName' : 'patternName';
  const serverNameError = isError ? getNameErrorMessage(error) : null;
  const nameError =
    isNameTouched && !patternName.trim() ? EMPTY_NAME_MESSAGE : serverNameError;
  const nameMessageId = nameError
    ? `${inputId}Error`
    : nameWarning
      ? `${inputId}Warning`
      : undefined;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={handleOpenChange}
      title={isComponent ? 'Create component' : 'Create pattern'}
      description={getSavePatternDescription({
        isComponent,
        name: subjectName,
        isSynced: isNoCodeComponent(selectedNode?.type),
        isInComponent,
        heldSlotLabel: heldSlot?.definition.label,
      })}
      error={
        isError && !serverNameError
          ? {
              title: isComponent
                ? 'Failed to create component'
                : 'Failed to save pattern',
              message: getPatternErrorMessage(error),
            }
          : undefined
      }
      footer={{
        cancelText: 'Cancel',
        confirmText: isComponent ? 'Create component' : 'Create pattern',
        onConfirm: handleSaveClick,
        isConfirmDisabled: !subject || !patternName.trim(),
        isConfirmLoading: isBusy,
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!isBusy) {
            handleSaveClick();
          }
        }}
      >
        <Flex direction="column" gap="2">
          <label>
            <DialogFieldLabel htmlFor={inputId}>
              {isComponent ? 'Component name' : 'Pattern name'}
            </DialogFieldLabel>
            <TextField.Root
              autoComplete="off"
              value={patternName}
              onChange={handleInputChange}
              placeholder="Enter a name"
              id={inputId}
              name={inputId}
              size="1"
              maxLength={PATTERN_NAME_MAX_LENGTH}
              disabled={isBusy}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameMessageId}
            />
          </label>
          {nameError && (
            <Text id={`${inputId}Error`} color="red" size="1">
              {nameError}
            </Text>
          )}
          {!nameError && nameWarning && (
            <Text id={`${inputId}Warning`} color="amber" size="1">
              {nameWarning}
            </Text>
          )}
          {carriedSlots.length > 0 && (
            <Text size="1">
              {carriedSlots.length === 1
                ? `The slot "${carriedSlots[0].definition.label}" moves into the component.`
                : `The slots ${new Intl.ListFormat('en').format(
                    carriedSlots.map(
                      ({ definition }) => `"${definition.label}"`,
                    ),
                  )} move into the component.`}
            </Text>
          )}
          {!isComponent && linkedProps.length > 0 && (
            <Text size="1">
              The pattern keeps the values of linked settings, not the links.
            </Text>
          )}
        </Flex>
      </form>
    </Dialog>
  );
};

export default SavePatternDialog;
