import { useEffect, useMemo, useReducer, useRef } from 'react';
import parse from 'html-react-parser';
import { Cross2Icon } from '@radix-ui/react-icons';
import * as Popover from '@radix-ui/react-popover';
import {
  Box,
  Button,
  Flex,
  IconButton,
  Text,
  TextArea,
  TextField,
} from '@radix-ui/themes';

import ColorPicker from '@/components/ColorPicker';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import ErrorCard from '@/components/error/ErrorCard';
import { countUniqueCurrentAndConfigUsages } from '@/features/brandKit/colorUsage';
import { extractErrorMessageFromApiResponse } from '@/features/error-handling/error-handling';
import { validateCssVariableClientSide } from '@/features/validation/validation';
import {
  useCreateColorMutation,
  useGetColorUsageDetailsQuery,
  useUpdateColorMutation,
} from '@/services/brandKit';
import {
  useGetFoldersQuery,
  useUpdateFolderMutation,
} from '@/services/componentAndLayout';
import { getColorAlpha, getColorHex } from '@/utils/brandKitColor';

import type { Measurable } from '@radix-ui/rect';
import type { BrandKitColor, BrandKitColorValue } from '@/types/CodeComponent';

import styles from './ColorFormPopover.module.css';

interface ColorFormPopoverProps {
  operation: 'add' | 'edit';
  color?: BrandKitColor;
  folderId?: string;
  /**
   * Virtual anchor the popover content is positioned against (e.g. the row's
   * dots button). The popover is opened programmatically via `open`.
   */
  anchorRef: React.RefObject<Measurable>;
  align?: 'start' | 'center' | 'end';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// Default color value for new colors (red, sRGB)
const DEFAULT_COLOR_VALUE: BrandKitColorValue = {
  colorSpace: 'srgb',
  components: [1, 0, 0],
  alpha: null,
  hex: '#ff0000',
};

interface FormState {
  colorName: string;
  variableName: string;
  originalVariableName: string;
  description: string;
  originalDescription: string;
  colorValue: BrandKitColorValue;
  displayFormat: 'rgb' | 'hex' | 'hsl' | null;
  variableNameTouched: boolean;
  originalColor: { value: BrandKitColorValue } | null;
  colorNameError: string;
  variableNameError: string;
  folderError: string | null;
  colorValueError: string;
  isColorValueValid: boolean;
}

type FormAction =
  | { type: 'INIT_ADD' }
  | { type: 'INIT_EDIT'; color: BrandKitColor }
  | { type: 'SET_COLOR_NAME'; value: string }
  | { type: 'SET_VARIABLE_NAME'; value: string }
  | { type: 'SET_DESCRIPTION'; value: string }
  | {
      type: 'SET_COLOR_VALUE';
      value: BrandKitColorValue;
      displayFormat: 'rgb' | 'hex' | 'hsl';
    }
  | { type: 'SET_COLOR_VALIDITY'; isValid: boolean }
  | { type: 'SET_FOLDER_ERROR'; error: string }
  | { type: 'SHOW_VALIDATION_ERRORS' };

const INITIAL_FORM_STATE: FormState = {
  colorName: '',
  variableName: '',
  originalVariableName: '',
  description: '',
  originalDescription: '',
  colorValue: DEFAULT_COLOR_VALUE,
  displayFormat: 'rgb',
  variableNameTouched: false,
  originalColor: null,
  colorNameError: '',
  variableNameError: '',
  folderError: null,
  colorValueError: '',
  isColorValueValid: true,
};

function generateVariableName(colorName: string): string {
  return colorName
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'INIT_ADD':
      return { ...INITIAL_FORM_STATE };

    case 'INIT_EDIT':
      return {
        ...INITIAL_FORM_STATE,
        colorName: action.color.name,
        variableName: action.color.cssVariable.startsWith('--')
          ? action.color.cssVariable.slice(2)
          : action.color.cssVariable,
        originalVariableName: action.color.cssVariable.startsWith('--')
          ? action.color.cssVariable.slice(2)
          : action.color.cssVariable,
        description: action.color.description ?? '',
        originalDescription: action.color.description ?? '',
        colorValue: action.color.value,
        displayFormat: action.color.displayFormat ?? null,
        variableNameTouched: true,
        originalColor: { value: action.color.value },
      };

    case 'SET_COLOR_NAME': {
      const colorName = action.value;
      const colorNameError = colorName.trim() ? '' : 'Color name is required.';
      // If the user has manually edited the variable name, leave it alone.
      if (state.variableNameTouched) {
        return { ...state, colorName, colorNameError };
      }
      const generated = generateVariableName(colorName);
      return {
        ...state,
        colorName,
        colorNameError,
        variableName: generated || state.variableName,
        variableNameError: generated
          ? validateCssVariableClientSide(generated)
          : state.variableNameError,
      };
    }

    case 'SET_VARIABLE_NAME':
      return {
        ...state,
        variableName: action.value,
        variableNameTouched: true,
        variableNameError: validateCssVariableClientSide(action.value),
      };

    case 'SET_DESCRIPTION':
      return { ...state, description: action.value };

    case 'SET_COLOR_VALUE':
      return {
        ...state,
        colorValue: action.value,
        displayFormat: action.displayFormat,
      };

    case 'SET_COLOR_VALIDITY':
      return {
        ...state,
        isColorValueValid: action.isValid,
        colorValueError: action.isValid ? '' : 'Must be a valid color.',
      };

    case 'SET_FOLDER_ERROR':
      return { ...state, folderError: action.error };

    case 'SHOW_VALIDATION_ERRORS':
      return {
        ...state,
        colorNameError: state.colorName.trim() ? '' : 'Color name is required.',
        variableNameError: validateCssVariableClientSide(state.variableName),
        colorValueError: state.isColorValueValid
          ? ''
          : 'Must be a valid color.',
      };

    default:
      return state;
  }
}

const ColorFormPopover = ({
  operation,
  color,
  folderId,
  anchorRef,
  align = 'start',
  open,
  onOpenChange,
}: ColorFormPopoverProps) => {
  const [
    createColor,
    {
      isLoading: isCreating,
      isError: isCreateError,
      error: createError,
      reset: resetCreate,
    },
  ] = useCreateColorMutation();
  const [
    updateColor,
    {
      isLoading: isUpdating,
      isError: isUpdateError,
      error: updateError,
      reset: resetUpdate,
    },
  ] = useUpdateColorMutation();
  const [updateFolder] = useUpdateFolderMutation();
  const { data: foldersData } = useGetFoldersQuery();
  const { data: usageData, isLoading: isUsageLoading } =
    useGetColorUsageDetailsQuery(color?.id ?? '', {
      skip: operation !== 'edit' || !open || !color?.id,
    });

  // Form state managed via reducer
  const [formState, updateForm] = useReducer(formReducer, INITIAL_FORM_STATE);
  const {
    colorName,
    variableName,
    originalVariableName,
    description,
    originalDescription,
    colorValue,
    displayFormat,
    originalColor,
    colorNameError,
    variableNameError,
    folderError,
    colorValueError,
    isColorValueValid,
  } = formState;

  // Set while a rejection is reopening this form, so the opening below keeps
  // the entered values and the error instead of starting over.
  const isRetryRef = useRef(false);
  const isOpenedRef = useRef(false);
  // Mark closes triggered by Save so we don't treat them like user dismissals.
  const isSavingCloseRef = useRef(false);

  // Initialize once per open cycle so optimistic cache updates do not
  // overwrite retry values after a failed save.
  useEffect(() => {
    if (!open) {
      // Guard against re-running on dep changes (e.g. an optimistic-patch undo
      // changing `color`) while the popover is already closed: only process the
      // close transition once, when isOpenedRef is still true.
      if (!isOpenedRef.current) {
        return;
      }
      isOpenedRef.current = false;
      // If the user truly closes the popover, clear any old mutation state so
      // the next open starts clean.
      if (!isSavingCloseRef.current) {
        resetCreate();
        resetUpdate();
      }
      isSavingCloseRef.current = false;
      return;
    }
    if (isOpenedRef.current) {
      return;
    }
    isOpenedRef.current = true;
    if (isRetryRef.current) {
      isRetryRef.current = false;
      return;
    }
    resetCreate();
    resetUpdate();
    if (operation === 'edit' && color) {
      updateForm({ type: 'INIT_EDIT', color });
    } else {
      updateForm({ type: 'INIT_ADD' });
    }
  }, [open, operation, color, resetCreate, resetUpdate]);

  /** Reopens this form on what was entered, to show why the save failed. */
  const reopenOnFailure = () => {
    isRetryRef.current = true;
    onOpenChange(true);
  };

  const handleVariableNameChange = (value: string) => {
    updateForm({ type: 'SET_VARIABLE_NAME', value });
  };

  const handleColorNameChange = (value: string) => {
    updateForm({ type: 'SET_COLOR_NAME', value });
  };

  const handleColorPickerChange = (
    newValue: BrandKitColorValue,
    newDisplayFormat: 'rgb' | 'hex' | 'hsl',
  ) => {
    updateForm({
      type: 'SET_COLOR_VALUE',
      value: newValue,
      displayFormat: newDisplayFormat,
    });
  };

  const handleColorValidityChange = (isValid: boolean) => {
    updateForm({ type: 'SET_COLOR_VALIDITY', isValid });
  };

  const handleSave = async () => {
    if (isCreating || isUpdating) return;

    updateForm({ type: 'SHOW_VALIDATION_ERRORS' });

    const hasColorNameError = operation === 'add' && !colorName.trim();
    const hasVariableNameError = !!validateCssVariableClientSide(variableName);
    const hasColorValueError = !isColorValueValid;

    if (hasColorNameError || hasVariableNameError || hasColorValueError) {
      return;
    }

    const cssVariable = `--${variableName.startsWith('--') ? variableName.slice(2) : variableName}`;

    // Dispatch the mutation before closing so the optimistic cache patch
    // (applied synchronously in onQueryStarted) is visible the moment the
    // popover closes and the list re-renders.
    // Mark this as a save-driven close so we keep the current request state.
    isSavingCloseRef.current = true;

    try {
      if (operation === 'add') {
        const createPromise = createColor({
          name: colorName,
          // A blank description is none.
          description: description.trim() || null,
          cssVariable,
          value: colorValue,
          displayFormat: displayFormat ?? undefined,
          weight: 0,
        });
        // Close after dispatching so the optimistic row is already in the list.
        onOpenChange(false);
        const newColor = await createPromise.unwrap();

        if (folderId && foldersData?.folders) {
          const folder = foldersData.folders[folderId];
          if (folder) {
            try {
              await updateFolder({
                id: folderId,
                changes: {
                  name: folder.name,
                  weight: folder.weight,
                  items: [...folder.items, newColor.id],
                },
              }).unwrap();
            } catch (folderErr) {
              console.error('Failed to add color to folder:', folderErr);
              updateForm({
                type: 'SET_FOLDER_ERROR',
                error:
                  'The color was created but could not be added to the folder. You can move it manually.',
              });
              reopenOnFailure();
              return;
            }
          }
        }
      } else if (operation === 'edit' && color) {
        const updatePromise = updateColor({
          id: color.id,
          changes: {
            cssVariable,
            description: description.trim() || null,
            value: colorValue,
            displayFormat: displayFormat ?? undefined,
          },
        });
        // Close after dispatching so the optimistic swatch update is already
        // visible when the popover disappears.
        onOpenChange(false);
        await updatePromise.unwrap();
      }
    } catch (err) {
      console.error('Failed to save color:', err);
      reopenOnFailure();
    }
  };

  const title =
    operation === 'add' ? 'Add color' : (color?.name ?? 'Edit color');
  const confirmText = operation === 'add' ? 'Add' : 'Save';

  const isNameChanged = variableName !== originalVariableName;
  const isColorValueChanged = Boolean(
    originalColor?.value &&
    (originalColor.value.colorSpace !== colorValue.colorSpace ||
      originalColor.value.components.some(
        (component, index) => component !== colorValue.components[index],
      ) ||
      originalColor.value.alpha !== colorValue.alpha),
  );

  // Only these change how the color renders; a description does not.
  const hasChanges = isNameChanged || isColorValueChanged;
  const isDescriptionChanged = description !== originalDescription;

  const isConfirmDisabled = useMemo(() => {
    // Block save if color value is invalid (for both add and edit operations).
    if (!isColorValueValid) {
      return true;
    }
    if (operation === 'add') {
      return (
        !colorName.trim() ||
        !variableName.trim() ||
        !!colorNameError ||
        !!variableNameError
      );
    }
    return (
      !variableName.trim() ||
      !!variableNameError ||
      !(hasChanges || isDescriptionChanged)
    );
  }, [
    colorName,
    variableName,
    colorNameError,
    variableNameError,
    isColorValueValid,
    hasChanges,
    isDescriptionChanged,
    operation,
  ]);

  // Compute total component count from usage data (current + config only)
  const componentCount = countUniqueCurrentAndConfigUsages(usageData);

  const error = folderError
    ? { title: 'Color created with an issue', message: folderError }
    : isCreateError && createError
      ? {
          title: 'Failed to create color',
          message: parse(extractErrorMessageFromApiResponse(createError)),
        }
      : isUpdateError && updateError
        ? {
            title: 'Failed to update color',
            message: parse(extractErrorMessageFromApiResponse(updateError)),
          }
        : null;

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Anchor virtualRef={anchorRef} />
      <Popover.Portal
        container={
          document.querySelector<HTMLElement>('.radix-themes') ?? document.body
        }
      >
        <Popover.Content
          side="bottom"
          align={align}
          sideOffset={4}
          avoidCollisions
          collisionPadding={8}
          className={styles.popoverContent}
          data-testid="canvas-color-form-popover"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
          }}
          onFocusOutside={(e) => {
            e.preventDefault();
          }}
          onInteractOutside={(e) => {
            // When the DropdownMenu that triggered this popover closes, Radix
            // briefly moves focus to the menu content element before removing
            // it from the DOM. Ignore that event so the popover stays open.
            const target = e.target as Element | null;
            if (target?.hasAttribute('data-radix-menu-content')) {
              e.preventDefault();
            }
          }}
        >
          {/* Header with title and close button */}
          <Flex
            justify="between"
            align="center"
            className={styles.header}
            px="3"
            py="3"
            data-testid="canvas-color-form-header"
          >
            <Text size="2" weight="bold" data-testid="color-form-title">
              {title}
            </Text>
            <Popover.Close asChild>
              <IconButton
                variant="ghost"
                size="1"
                aria-label="Close"
                data-testid="color-form-close-button"
              >
                <Cross2Icon />
              </IconButton>
            </Popover.Close>
          </Flex>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
            className={styles.form}
            data-testid="color-form"
          >
            <Flex direction="column" gap="3">
              {operation === 'add' && (
                <>
                  <Flex direction="column" gap="1" px="3">
                    <label htmlFor="colorName" className={styles.fieldLabel}>
                      Color name
                    </label>
                    <TextField.Root
                      id="colorName"
                      value={colorName}
                      onChange={(e) => handleColorNameChange(e.target.value)}
                      placeholder="Enter a name"
                      size="1"
                      data-testid="canvas-color-name-input"
                    />
                    {colorNameError && (
                      <Text size="1" color="red" data-testid="color-name-error">
                        {colorNameError}
                      </Text>
                    )}
                  </Flex>
                </>
              )}

              <Flex
                direction="column"
                gap="1"
                px="3"
                className={styles.verticalPadding}
              >
                <label htmlFor="variableName" className={styles.fieldLabel}>
                  Variable name
                </label>
                <TextField.Root
                  id="variableName"
                  value={variableName}
                  onChange={(e) => handleVariableNameChange(e.target.value)}
                  placeholder="e.g., color-primary"
                  size="1"
                  data-testid="canvas-color-variable-input"
                >
                  <TextField.Slot side="left">--</TextField.Slot>
                </TextField.Root>
                {variableNameError && (
                  <Text size="1" color="red" data-testid="color-variable-error">
                    {variableNameError}
                  </Text>
                )}
              </Flex>

              <Flex direction="column" gap="1" px="3">
                <label htmlFor="colorDescription" className={styles.fieldLabel}>
                  Description
                </label>
                <TextArea
                  id="colorDescription"
                  value={description}
                  onChange={(e) =>
                    updateForm({
                      type: 'SET_DESCRIPTION',
                      value: e.target.value,
                    })
                  }
                  placeholder="When to use this color (optional)"
                  size="1"
                  rows={2}
                  data-testid="canvas-color-description-input"
                />
              </Flex>

              {operation === 'add' && (
                <>
                  <ErrorBoundary
                    title="Color picker unavailable"
                    variant="card"
                  >
                    <ColorPicker
                      value={colorValue}
                      onChange={handleColorPickerChange}
                      onValidityChange={handleColorValidityChange}
                      data-testid="color-picker"
                    />
                  </ErrorBoundary>
                  {colorValueError && (
                    <Box px="3">
                      <Text
                        size="1"
                        color="red"
                        data-testid="color-value-error"
                      >
                        {colorValueError}
                      </Text>
                    </Box>
                  )}

                  {folderId && (
                    <input type="hidden" name="folder" value={folderId} />
                  )}
                </>
              )}

              {operation === 'edit' && (
                <>
                  {/* Current and Preview color display */}
                  <Flex
                    gap="3"
                    px="3"
                    className={styles.previewRow}
                    data-testid="color-preview-row"
                  >
                    <Flex
                      direction="column"
                      gap="1"
                      className={styles.previewColumn}
                      data-testid="color-current-preview"
                    >
                      <Text size="1" className={styles.previewLabel}>
                        Current
                      </Text>
                      <div
                        className={styles.previewSwatch}
                        style={{
                          backgroundColor: originalColor
                            ? `${getColorHex(originalColor.value)}${Math.round(
                                getColorAlpha(originalColor.value) * 255,
                              )
                                .toString(16)
                                .padStart(2, '0')}`
                            : 'transparent',
                        }}
                        aria-label="Current color"
                        data-testid="canvas-color-current-swatch"
                      />
                      <Text
                        size="1"
                        className={styles.previewHex}
                        data-testid="color-current-hex"
                      >
                        {originalColor?.value?.hex?.toUpperCase() ??
                          getColorHex(
                            originalColor?.value ?? DEFAULT_COLOR_VALUE,
                          ).toUpperCase()}
                      </Text>
                    </Flex>
                    <Flex
                      direction="column"
                      gap="1"
                      className={styles.previewColumn}
                      data-testid="color-new-preview"
                    >
                      <Text size="1" className={styles.previewLabel}>
                        Preview
                      </Text>
                      <div
                        className={styles.previewSwatch}
                        style={{
                          backgroundColor: `${getColorHex(colorValue)}${Math.round(
                            getColorAlpha(colorValue) * 255,
                          )
                            .toString(16)
                            .padStart(2, '0')}`,
                        }}
                        aria-label="Preview color"
                        data-testid="canvas-color-preview-swatch"
                      />
                      <Text
                        size="1"
                        className={styles.previewHex}
                        data-testid="color-preview-hex"
                      >
                        {getColorHex(colorValue).toUpperCase()}
                      </Text>
                    </Flex>
                  </Flex>

                  <ErrorBoundary
                    title="Color picker unavailable"
                    variant="card"
                  >
                    <ColorPicker
                      value={colorValue}
                      onChange={handleColorPickerChange}
                      onValidityChange={handleColorValidityChange}
                      data-testid="color-picker"
                    />
                  </ErrorBoundary>
                  {colorValueError && (
                    <Box px="3">
                      <Text
                        size="1"
                        color="red"
                        data-testid="color-value-error"
                      >
                        {colorValueError}
                      </Text>
                    </Box>
                  )}

                  {!isUsageLoading && hasChanges && (
                    <Box px="3" pt="3">
                      <div
                        className={styles.infoBox}
                        data-testid="canvas-color-edit-info"
                      >
                        <svg
                          className={styles.infoIcon}
                          xmlns="http://www.w3.org/2000/svg"
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <path
                            d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"
                            fill="currentColor"
                          />
                        </svg>
                        <Text
                          size="1"
                          className={styles.infoText}
                          data-testid="color-variable-edit-info"
                        >
                          Changing this color will affect {componentCount}{' '}
                          component
                          {componentCount !== 1 ? 's' : ''} across your design.
                        </Text>
                      </div>
                    </Box>
                  )}
                </>
              )}
            </Flex>

            {error && (
              <Box px="3" mt="3" mb="3" data-testid="color-error-card">
                <ErrorCard title={error.title} error={error.message} />
              </Box>
            )}

            {/* Footer with action buttons */}
            <Flex
              gap="2"
              justify="end"
              px="3"
              pb="3"
              pt="3"
              mt="3"
              className={styles.footer}
            >
              <Popover.Close asChild>
                <Button
                  variant="outline"
                  size="1"
                  data-testid="canvas-color-cancel-button"
                >
                  Cancel
                </Button>
              </Popover.Close>
              <Button
                type="submit"
                disabled={isConfirmDisabled}
                loading={isCreating || isUpdating}
                size="1"
                color="blue"
                data-testid="canvas-color-save-button"
              >
                {confirmText}
              </Button>
            </Flex>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

export default ColorFormPopover;
