import { describe, expect, it } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen } from '@testing-library/react';

import ConflictWarning from '@/features/editor/ConflictWarning';

describe('ConflictWarning', () => {
  it('shows the external-edit message and a Refresh button by default', () => {
    render(
      <Theme>
        <ConflictWarning />
      </Theme>,
    );

    expect(
      screen.getByText(/content was modified elsewhere/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });

  it('shows a given message as text without the Refresh button', () => {
    render(
      <Theme>
        <ConflictWarning message='This content has pending changes in the "Campaign" workspace. Publish or discard them there first, or switch to that workspace to continue editing.' />
      </Theme>,
    );

    expect(
      screen.getByText(/pending changes in the "Campaign" workspace/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Refresh' }),
    ).not.toBeInTheDocument();
  });

  it('renders markup in the message as text, keeping angle-bracket names intact', () => {
    render(
      <Theme>
        <ConflictWarning message='This content has pending changes in the "Campaign <Spring>" workspace.' />
      </Theme>,
    );

    expect(
      screen.getByText(/pending changes in the "Campaign <Spring>" workspace/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});
