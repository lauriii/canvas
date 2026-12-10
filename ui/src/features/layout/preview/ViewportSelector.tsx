import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import { Button, DropdownMenu } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import BreakpointIcon from '@/components/BreakpointIcon';
import {
  selectViewportWidth,
  setViewportMinHeight,
  setViewportWidth,
} from '@/features/ui/uiSlice';
import { getViewportSizes } from '@/utils/viewports';

import type React from 'react';
import type { viewportSize } from '@/types/Preview';

import styles from './ViewportToolbar.module.css';

const STORED_VIEWPORT_KEY = 'Canvas.editorFrame.viewportSize';

interface ViewportSelectorProps {
  buttonClassName?: string;
  // "toolbar": a floating chip over the canvas, as in Edit. "bar": a soft
  // gray button in a bar, with the current size checked in its menu, as in
  // Build's brand kit preview.
  variant?: 'toolbar' | 'bar';
}

const ViewportSelector: React.FC<ViewportSelectorProps> = ({
  buttonClassName,
  variant = 'toolbar',
}) => {
  const dispatch = useAppDispatch();
  const currentWidth = useAppSelector(selectViewportWidth);
  const viewportSizes = useMemo(() => getViewportSizes(), []);

  const getViewportByWidth = useCallback(
    (width: number): viewportSize => {
      const viewportSize = viewportSizes.find((vw) => vw.width === width);
      if (!viewportSize) {
        throw new Error(`No viewport found with width: ${width}`);
      }
      return viewportSize;
    },
    [viewportSizes],
  );

  const getViewportById = useCallback(
    (id: string): viewportSize => {
      const viewportSize = viewportSizes.find((vw) => vw.id === id);
      if (!viewportSize) {
        throw new Error(`No viewport found with id: ${id}`);
      }
      return viewportSize;
    },
    [viewportSizes],
  );

  const handleWidthClick = (viewportSize: viewportSize) => {
    dispatch(setViewportWidth(viewportSize.width));
    dispatch(setViewportMinHeight(viewportSize.height));
    localStorage.setItem(STORED_VIEWPORT_KEY, viewportSize.id);
  };

  useLayoutEffect(() => {
    const storedViewportId = localStorage.getItem(STORED_VIEWPORT_KEY);
    const viewportSize = currentWidth
      ? getViewportByWidth(currentWidth)
      : getViewportById(storedViewportId || 'tablet');

    dispatch(setViewportWidth(viewportSize.width));
    dispatch(setViewportMinHeight(viewportSize.height));
  }, [currentWidth, dispatch, getViewportById, getViewportByWidth]);

  const isBar = variant === 'bar';
  // Whether the menu was last used with the pointer: then focus doesn't come
  // back to the button with a ring when it closes.
  const isPointerRef = useRef(false);
  const currentName = currentWidth
    ? getViewportByWidth(currentWidth).name
    : undefined;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <Button
          variant={isBar ? 'soft' : 'surface'}
          size="1"
          color="gray"
          // In a bar, it says what it sets, and keeps one width whatever
          // the size, so what is beside it doesn't move.
          aria-label={
            isBar && currentName ? `Screen size: ${currentName}` : undefined
          }
          className={clsx(buttonClassName, isBar && styles.barTrigger)}
        >
          <BreakpointIcon width={currentWidth} />
          {currentName ?? 'Select viewport'}
          <DropdownMenu.TriggerIcon />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        size="1"
        align={isBar ? 'end' : undefined}
        onPointerDown={() => {
          isPointerRef.current = true;
        }}
        onKeyDown={() => {
          isPointerRef.current = false;
        }}
        onCloseAutoFocus={(event) => {
          if (isBar && isPointerRef.current) {
            event.preventDefault();
          }
          isPointerRef.current = false;
        }}
      >
        {isBar ? (
          <DropdownMenu.RadioGroup value={String(currentWidth)}>
            {viewportSizes.map((viewportSize) => (
              <DropdownMenu.RadioItem
                key={viewportSize.id}
                value={String(viewportSize.width)}
                onSelect={() => handleWidthClick(viewportSize)}
              >
                <BreakpointIcon width={viewportSize.width} />
                {viewportSize.name} ({viewportSize.width}px)
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        ) : (
          viewportSizes.map((viewportSize) => (
            <DropdownMenu.Item
              key={viewportSize.id}
              onClick={() => handleWidthClick(viewportSize)}
              color={viewportSize.width === currentWidth ? 'blue' : undefined}
            >
              <BreakpointIcon width={viewportSize.width} />
              {viewportSize.name} ({viewportSize.width}px)
            </DropdownMenu.Item>
          ))
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
};

export default ViewportSelector;
