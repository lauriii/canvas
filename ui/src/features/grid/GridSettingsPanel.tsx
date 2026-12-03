import { useEffect, useState } from 'react';
import { MinusIcon, PlusIcon } from '@radix-ui/react-icons';
import { Flex, IconButton, Slider, Text, TextField } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  GRID_LIMITS,
  gridSettingsOf,
} from '@/features/grid/gridLayout';
import {
  selectModel,
  setGridSettings,
} from '@/features/layout/layoutModelSlice';
import { notePreviewEdit } from '@/features/layout/preview/previewEdits';

import type { GridSettings } from '@/features/grid/gridLayout';

import styles from './GridSettingsPanel.module.css';

const clamp = (name: keyof GridSettings, value: number) => {
  const [min, max] = GRID_LIMITS[name];
  return Math.min(max, Math.max(min, Math.round(value) || 0));
};

const CSS_PROPERTY: Record<keyof GridSettings, string> = {
  gap: '--canvas-grid-gap',
  rows: '--canvas-grid-rows',
};

/**
 * Shows a setting on the grid while it is dragged, ahead of the server render.
 *
 * The preview double-buffers its iframe, so every frame showing the grid gets
 * the value.
 */
const showLive = (uuid: string, name: keyof GridSettings, value: number) => {
  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    frame.contentDocument
      ?.querySelector<HTMLElement>(`[data-canvas-grid="${uuid}"]`)
      ?.style.setProperty(
        CSS_PROPERTY[name],
        name === 'gap' ? `${value}px` : String(value),
      );
  }
};

/**
 * The settings of a selected grid:
 * the gap between cells and the number of rows.
 */
const GridSettingsPanel: React.FC<{ uuid: string }> = ({ uuid }) => {
  const dispatch = useAppDispatch();
  const model = useAppSelector(selectModel)[uuid];
  const stored = gridSettingsOf(model);
  // The values shown while a control is being dragged or typed in.
  const [draft, setDraft] = useState<GridSettings>(stored);
  useEffect(() => setDraft(stored), [stored.gap, stored.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const preview = (name: keyof GridSettings, value: number) => {
    const next = clamp(name, value);
    setDraft((d) => ({ ...d, [name]: next }));
    showLive(uuid, name, next);
  };

  const commit = (name: keyof GridSettings, value: number) => {
    const next = clamp(name, value);
    setDraft((d) => ({ ...d, [name]: next }));
    showLive(uuid, name, next);
    if (next === stored[name]) return;
    notePreviewEdit();
    dispatch(setGridSettings({ uuid, settings: { ...stored, [name]: next } }));
  };

  return (
    <Flex direction="column" gap="4" mt="3" data-testid="canvas-grid-settings">
      <Flex direction="column" gap="2">
        <Flex justify="between" align="center">
          <Text as="label" size="1" weight="medium" htmlFor="canvas-grid-gap">
            Gap
          </Text>
          <TextField.Root
            id="canvas-grid-gap"
            size="1"
            type="number"
            min={GRID_LIMITS.gap[0]}
            max={GRID_LIMITS.gap[1]}
            value={draft.gap}
            className={styles.number}
            onChange={(e) => preview('gap', Number(e.target.value))}
            onBlur={(e) => commit('gap', Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit('gap', draft.gap);
            }}
          >
            <TextField.Slot side="right">
              <Text size="1" color="gray">
                px
              </Text>
            </TextField.Slot>
          </TextField.Root>
        </Flex>
        <Slider
          size="1"
          aria-label="Gap"
          min={GRID_LIMITS.gap[0]}
          max={80}
          step={1}
          value={[Math.min(draft.gap, 80)]}
          onValueChange={([value]) => preview('gap', value)}
          onValueCommit={([value]) => commit('gap', value)}
        />
      </Flex>

      <Flex justify="between" align="center">
        <Text as="label" size="1" weight="medium" htmlFor="canvas-grid-rows">
          Rows
        </Text>
        <Flex align="center" gap="1">
          <IconButton
            size="1"
            variant="soft"
            color="gray"
            aria-label="Remove a row"
            disabled={draft.rows <= GRID_LIMITS.rows[0]}
            onClick={() => commit('rows', draft.rows - 1)}
          >
            <MinusIcon />
          </IconButton>
          <TextField.Root
            id="canvas-grid-rows"
            size="1"
            type="number"
            min={GRID_LIMITS.rows[0]}
            max={GRID_LIMITS.rows[1]}
            value={draft.rows}
            className={styles.rows}
            onChange={(e) => preview('rows', Number(e.target.value))}
            onBlur={(e) => commit('rows', Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit('rows', draft.rows);
            }}
          />
          <IconButton
            size="1"
            variant="soft"
            color="gray"
            aria-label="Add a row"
            disabled={draft.rows >= GRID_LIMITS.rows[1]}
            onClick={() => commit('rows', draft.rows + 1)}
          >
            <PlusIcon />
          </IconButton>
        </Flex>
      </Flex>
      <Text size="1" color="gray">
        The grid grows to fit what you place below its last row.
      </Text>
    </Flex>
  );
};

export default GridSettingsPanel;
