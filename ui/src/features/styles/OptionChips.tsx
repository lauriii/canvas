import { useState } from 'react';

import styles from './OptionChips.module.css';

export interface OptionChip {
  id: string;
  label: string;
  /** Offered: on. Withdrawn: off, struck through. */
  on: boolean;
  /** A brand kit color to show beside the label. */
  swatch?: string | null;
  /** Can't be toggled; `title` says why, and replaces the hover text. */
  disabled?: boolean;
  title?: string;
  /** Usage guidance for the option, shown on hover before the hint. */
  description?: string;
  /** Quiet text after the label, such as a use count. */
  note?: string;
}

/**
 * A style's choices as toggle chips: click one to offer or withdraw it.
 * With `onRename`, double-click or F2 renames an offered chip in place.
 *
 * Used by the brand kit, which decides what the site offers, and the code
 * editor, which narrows a style's options for one component on every site.
 */
export default function OptionChips({
  chips,
  label,
  onToggle,
  onRename,
}: {
  chips: OptionChip[];
  /** Names the group for assistive technology. */
  label: string;
  onToggle: (id: string, on: boolean) => void;
  onRename?: (id: string, label: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const startRename = (chip: OptionChip) => {
    if (!onRename || !chip.on) return;
    setRenaming(chip.id);
    setDraft(chip.label);
  };
  const commit = (chip: OptionChip) => {
    setRenaming(null);
    if (draft.trim() !== chip.label) onRename?.(chip.id, draft.trim());
  };

  return (
    <div role="group" aria-label={label} className={styles.chips}>
      {chips.map((chip) =>
        renaming === chip.id ? (
          <input
            key={chip.id}
            autoFocus
            className={styles.rename}
            value={draft}
            size={Math.max(draft.length, 4)}
            aria-label={`Name for ${chip.label}`}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => commit(chip)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') setRenaming(null);
            }}
          />
        ) : (
          <button
            key={chip.id}
            type="button"
            className={styles.chip}
            aria-pressed={chip.on}
            disabled={chip.disabled}
            title={
              chip.title ??
              ([
                chip.description,
                onRename && chip.on
                  ? 'Click to turn off. Double-click to rename.'
                  : undefined,
              ]
                .filter(Boolean)
                .join('\n') ||
                undefined)
            }
            data-testid={`canvas-option-chip-${chip.id}`}
            onClick={(event) => {
              if (event.detail < 2) onToggle(chip.id, !chip.on);
            }}
            // The first click withdrew it: offer it again, and rename.
            onDoubleClick={() => {
              if (!onRename || chip.on) return;
              onToggle(chip.id, true);
              setRenaming(chip.id);
              setDraft(chip.label);
            }}
            onKeyDown={(event) => {
              if (event.key === 'F2') startRename(chip);
            }}
          >
            {chip.swatch && (
              <span
                className={styles.swatch}
                style={{ background: chip.swatch }}
                aria-hidden="true"
              />
            )}
            <span className={styles.label}>{chip.label}</span>
            {chip.note && <span className={styles.note}>{chip.note}</span>}
          </button>
        ),
      )}
    </div>
  );
}
