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

const renderPanel = () =>
  render(
    <Theme>
      <input aria-label="Elsewhere" />
      <BrandKitPanel />
    </Theme>,
  );

describe('BrandKitPanel', () => {
  it('takes focus when it was lost, e.g. after the color picker closed', async () => {
    renderPanel();
    await waitFor(() =>
      expect(
        screen.getByTestId('canvas-brand-kit-colors-tab-select'),
      ).toHaveFocus(),
    );
  });

  it('leaves focus where it is otherwise', async () => {
    renderPanel();
    screen.getByRole('textbox', { name: 'Elsewhere' }).focus();
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.getByRole('textbox', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('says color changes are not drafts', () => {
    renderPanel();
    expect(
      screen.getByText('Color changes are published right away.'),
    ).toBeVisible();
  });
});
