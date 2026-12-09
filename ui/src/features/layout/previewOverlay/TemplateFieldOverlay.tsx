import { useMemo } from 'react';
import clsx from 'clsx';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { NameTag } from '@/features/layout/preview/NameTag';
import {
  selectEditorViewPortScale,
  setContextualPanelTab,
  showFieldInContentTab,
} from '@/features/ui/uiSlice';

import type React from 'react';
import type { CanvasRect } from '@drupal-canvas/preview-geometry';
import type { TemplateFieldProp } from '@/features/layout/layoutModelSlice';

import styles from './PreviewOverlay.module.css';

interface TemplateFieldOverlayProps {
  // The `{componentUuid}/{propName}` of the template prop.
  id: string;
  field: TemplateFieldProp;
  rect: CanvasRect;
}

/**
 * Finds the Page data form element that edits an entity field.
 *
 * Drupal names a field's form elements `{fieldName}[…]`.
 */
export const findPageDataFieldElement = (
  fieldName: string,
): HTMLElement | null =>
  Array.from(
    document
      .querySelector('[data-testid="canvas-page-data-form"]')
      ?.querySelectorAll<HTMLElement>('[name]:not([type="hidden"])') ?? [],
  ).find((element) =>
    element.getAttribute('name')?.startsWith(`${fieldName}[`),
  ) ?? null;

/**
 * Per-content editing: a clickable area over an entity field that the
 * template renders.
 *
 * A click opens Page data and focuses the field when Page data edits it.
 * Otherwise it opens the Content tab, whose edit form link then points at the
 * field.
 */
const TemplateFieldOverlay: React.FC<TemplateFieldOverlayProps> = ({
  id,
  field,
  rect,
}) => {
  const dispatch = useAppDispatch();
  const editorViewPortScale = useAppSelector(selectEditorViewPortScale);
  const overlayStyles = useMemo(
    () => ({
      top: `${rect.top * editorViewPortScale}px`,
      left: `${rect.left * editorViewPortScale}px`,
      width: `${rect.width * editorViewPortScale}px`,
      height: `${rect.height * editorViewPortScale}px`,
    }),
    [editorViewPortScale, rect],
  );
  const name = `Edit ${field.label || field.fieldName}`;

  function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const element = findPageDataFieldElement(field.fieldName);
    if (!element) {
      dispatch(showFieldInContentTab(field.fieldName));
      return;
    }
    dispatch(setContextualPanelTab('pageData'));
    // Page data is hidden until the tab change renders.
    requestAnimationFrame(() => element.focus());
  }

  return (
    <button
      type="button"
      aria-label={name}
      data-testid={`canvas-template-field-overlay-${id}`}
      className={clsx(styles.templateFieldOverlay)}
      style={overlayStyles}
      onClick={handleClick}
    >
      <div className={clsx(styles.canvasNameTag, styles.templateFieldTag)}>
        <NameTag name={name} id={id} nodeType="field" />
      </div>
    </button>
  );
};

export default TemplateFieldOverlay;
