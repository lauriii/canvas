import { describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor } from '@testing-library/react';

import BrandKitPanel from '@/features/brandKit/BrandKitPanel';

vi.mock('@/features/brandKit/BrandKitColorsSection', () => ({
  default: () => null,
}));
vi.mock('@/features/brandKit/BrandKitFontsSection', () => ({
  default: () => null,
}));

const renderPanel = (focusOnOpen = false) =>
  render(
    <Theme>
      <input aria-label="Elsewhere" />
      <BrandKitPanel focusOnOpen={focusOnOpen} />
    </Theme>,
  );

describe('BrandKitPanel', () => {
  it('takes focus when opened from the color picker, which is gone', async () => {
    renderPanel(true);
    await waitFor(() =>
      expect(
        screen.getByTestId('canvas-brand-kit-colors-tab-select'),
      ).toHaveFocus(),
    );
  });

  it('leaves focus alone on a plain load of the section', async () => {
    renderPanel();
    await new Promise((resolve) => setTimeout(resolve));
    expect(document.body).toHaveFocus();
  });

  it('leaves focus where it is otherwise', async () => {
    renderPanel(true);
    screen.getByRole('textbox', { name: 'Elsewhere' }).focus();
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.getByRole('textbox', { name: 'Elsewhere' })).toHaveFocus();
  });
});
