import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector, useAppStore } from '@/app/hooks';
import { markPageDataFollowUp } from '@/app/undoGroup';
import TextField from '@/components/form/components/TextField';
import { useFieldContext } from '@/components/form/contexts/FieldContext';
import { withRHF } from '@/components/form/react-hook-form/withRHF';
import { selectLatestUndoRedoActionId } from '@/features/ui/uiSlice';
import { useEntityTitle } from '@/hooks/useEntityTitle';
import { a2p } from '@/local_packages/utils.js';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import { getDrupalSettings } from '@/utils/drupal-globals';

import type { Attributes } from '@/types/DrupalAttribute';
import type { transliterate as TransliterateType } from '@/types/transliterate';

const getTransliterate = (): TransliterateType => {
  const { transliterate: drupalTransliterate } = window;
  return drupalTransliterate;
};

const drupalSettings = getDrupalSettings();

const getPathAlias = (titleValue: string) => {
  const drupalTransliterate = getTransliterate();
  const alias = titleValue
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/_+/g, '-')
    .replace(/--+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');

  if (alias.length) {
    const langcode = drupalSettings.langcode;
    const languageOverrides =
      drupalSettings?.transliteration_language_overrides?.[langcode];

    const replace: Record<string, string> = {};
    if (languageOverrides) {
      Object.keys(languageOverrides).forEach((key) => {
        replace[String.fromCharCode(parseInt(key, 10))] =
          languageOverrides[key];
      });
    }

    return `/${drupalTransliterate(alias, { replace })}`;
  }

  return '';
};

/**
 * Path widget with automatic URL alias generation from title.
 */
const DrupalPathWidget = ({
  attributes = {},
}: {
  attributes?: Attributes;
  children?: React.ReactNode;
}) => {
  const initialValue = attributes?.value || '';
  const [pathValue, setPathValue] = useState<string>(initialValue.toString());
  const [lastGeneratedPath, setLastGeneratedPath] = useState<string>('');
  const [initialTitle, setInitialTitle] = useState<string | null>(null);
  const [userHasEditedPath, setUserHasEditedPath] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const fieldContext = useFieldContext();
  const store = useAppStore();
  const latestUndoRedoActionId = useAppSelector(selectLatestUndoRedoActionId);
  const undoRedoActionIdRef = useRef(latestUndoRedoActionId);

  const { entityId, entityType } = useParams();
  const titleInput = useEntityTitle();
  const { data: fetchedLayout } = useGetPageLayoutQuery(
    entityId && entityType ? { entityId, entityType } : skipToken,
  );
  const isPublished = fetchedLayout?.isPublished;

  // Initialize state on first render by checking if initial path matches generated path
  useEffect(() => {
    if (isInitialized || !titleInput) return;

    setInitialTitle(titleInput);

    const generatedPathFromInitialTitle = getPathAlias(titleInput);
    const initialPathValue = initialValue.toString();

    if (
      initialPathValue &&
      initialPathValue !== generatedPathFromInitialTitle
    ) {
      // Initial path exists but doesn't match what would be generated
      // This means it was manually customized - don't overwrite it
      setUserHasEditedPath(true);
      setLastGeneratedPath(initialPathValue);
    } else if (initialPathValue) {
      // Initial path matches generated path - treat as auto-generated
      setLastGeneratedPath(initialPathValue);
    }

    setIsInitialized(true);
  }, [titleInput, isInitialized, initialValue]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setPathValue(e.target.value);
      // Pass through the event to trigger form state update
      fieldContext?.triggerChange(e);
    },
    [fieldContext],
  );

  const handleManualChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      // User manually edited the path - set the flag to stop auto-generation
      setUserHasEditedPath(true);
      handleChange(e);
    },
    [handleChange],
  );

  // Auto-generate path from title
  useEffect(() => {
    // Undo and redo restore the alias together with the title. Show the
    // restored alias instead of generating it again, which would add an undo
    // step and empty the redo stack. This runs even when the restored title is
    // empty, so the next title change is not taken for an undo or redo.
    if (undoRedoActionIdRef.current !== latestUndoRedoActionId) {
      undoRedoActionIdRef.current = latestUndoRedoActionId;
      if (fieldContext) {
        const restoredPath = String(
          store.getState().pageData.present[fieldContext.fieldName] ?? '',
        );
        setPathValue(restoredPath);
        if (!restoredPath || restoredPath === getPathAlias(titleInput ?? '')) {
          setLastGeneratedPath(restoredPath);
        }
      }
      // An empty alias is generated only after the title changes from the
      // restored title. Otherwise an undo that restores an empty alias but
      // keeps a changed title generates the alias again.
      setInitialTitle(titleInput ?? null);
      return;
    }

    if (!titleInput || !isInitialized) return;

    const generatedPath = getPathAlias(titleInput);

    // Never update if published with a path
    if (isPublished && pathValue) {
      return;
    }

    const pathMatchesGenerated = pathValue === lastGeneratedPath;
    const titleHasChanged = titleInput !== initialTitle;

    // If user has manually edited the path, check if they've changed it back to match generated
    if (userHasEditedPath) {
      // If the current path matches what we would generate, resume auto-generation
      if (pathValue === generatedPath) {
        setUserHasEditedPath(false);
      } else {
        // User has diverged from auto-generated path, don't auto-generate
        return;
      }
    }

    let shouldGenerate = false;

    if (pathMatchesGenerated && pathValue) {
      // Path matches what we generated, so keep auto-generating
      shouldGenerate = true;
    } else if (!pathValue && titleHasChanged) {
      // No path exists and title has changed from initial
      shouldGenerate = true;
    }

    if (shouldGenerate) {
      setLastGeneratedPath(generatedPath);
      // The generated alias joins the title change's undo step.
      if (fieldContext) {
        markPageDataFollowUp(
          fieldContext.fieldName,
          generatedPath,
          store.getState().pageData.group,
        );
      }
      const syntheticEvent = {
        target: {
          value: generatedPath,
          name: attributes.name,
        },
      } as React.ChangeEvent<HTMLInputElement>;
      handleChange(syntheticEvent);
    }
  }, [
    titleInput,
    pathValue,
    lastGeneratedPath,
    isPublished,
    initialTitle,
    userHasEditedPath,
    isInitialized,
    handleChange,
    attributes.name,
    fieldContext,
    latestUndoRedoActionId,
    store,
  ]);

  const processedAttrs = a2p(attributes, {
    onChange: handleManualChange,
    value: pathValue,
  });

  return <TextField attributes={processedAttrs} />;
};

export default withRHF(DrupalPathWidget);
