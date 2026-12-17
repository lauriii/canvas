import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// The raw component is tested; withRHF only adds form plumbing around it.
import { DrupalIconPicker } from '@/components/form/components/drupal/DrupalIconPicker';

import type { IconPack } from '@/types/Icons';

const triggerChange = vi.fn();

vi.mock('@/components/form/contexts/FieldContext', () => ({
  useFieldContext: () => ({ triggerChange }),
}));

// The real withRHF pulls in the whole form component map (a circular import
// in a test context); the raw component under test does not need it.
vi.mock('@/components/form/react-hook-form/withRHF', () => ({
  withRHF: (component: unknown) => component,
}));

const useOfferedIconPacksMock = vi.fn();
const useIconPacksForResolutionMock = vi.fn();

vi.mock('@/services/icons', () => ({
  useOfferedIconPacks: (...args: unknown[]) => useOfferedIconPacksMock(...args),
  useIconPacksForResolution: (...args: unknown[]) =>
    useIconPacksForResolutionMock(...args),
}));

const packs: IconPack[] = [
  {
    id: 'canvas_test',
    label: 'Canvas test icons',
    description: '',
    iconCount: 2,
    offered: true,
    icons: [
      {
        id: 'canvas_test:arrow-up',
        name: 'arrow-up',
        label: 'Arrow Up',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>',
      },
      {
        id: 'canvas_test:star',
        name: 'star',
        label: 'Star',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1"/></svg>',
      },
    ],
  },
  {
    id: 'other_pack',
    label: 'Other pack',
    description: '',
    iconCount: 1,
    offered: true,
    icons: [
      {
        id: 'other_pack:arrow-down',
        name: 'arrow-down',
        label: 'Arrow Down',
        url: '/files/arrow-down.svg',
      },
    ],
  },
];

describe('DrupalIconPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useOfferedIconPacksMock.mockReturnValue(packs);
    useIconPacksForResolutionMock.mockReturnValue(packs);
  });

  it('shows the placeholder when no icon is set', () => {
    render(<DrupalIconPicker attributes={{}} />);
    expect(
      screen.getByRole('button', { name: 'Choose icon' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Clear icon' }),
    ).not.toBeInTheDocument();
  });

  it('shows the selected icon label', () => {
    render(<DrupalIconPicker attributes={{ value: 'canvas_test:star' }} />);
    expect(
      screen.getByRole('button', { name: 'Icon: Star' }),
    ).toBeInTheDocument();
  });

  it('resolves the stored value across all packs, not just the scoped ones', () => {
    // The value's pack is outside the prop's scope: the component still
    // renders it (matching server-side resolution), so the control shows it
    // rather than a broken state.
    render(
      <DrupalIconPicker
        attributes={{
          value: 'canvas_test:star',
          'data-canvas-icon-packs': 'other_pack',
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Icon: Star' }),
    ).toBeInTheDocument();
  });

  it('resolves the stored value against packs the site does not offer', async () => {
    // The site's allow-list leaves `other_pack` out of the offered packs, but
    // a stored value from it still renders, so the control still shows it.
    useOfferedIconPacksMock.mockReturnValue([packs[0]]);
    render(
      <DrupalIconPicker attributes={{ value: 'other_pack:arrow-down' }} />,
    );
    expect(
      screen.getByRole('button', { name: 'Icon: Arrow Down' }),
    ).toBeInTheDocument();
    // The picker offers only the allowed packs.
    await userEvent.click(
      screen.getByRole('button', { name: 'Icon: Arrow Down' }),
    );
    expect(screen.getByTitle('star')).toBeInTheDocument();
    expect(screen.queryByTitle('arrow-down')).not.toBeInTheDocument();
  });

  it('is labelled by the field label and the current value', async () => {
    render(
      <>
        <label htmlFor="edit-leading-icon">Leading icon</label>
        <DrupalIconPicker
          attributes={{ id: 'edit-leading-icon', value: 'canvas_test:star' }}
        />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Leading icon Star' });
    expect(trigger).toHaveAttribute('id', 'edit-leading-icon');
    // Clicking the label opens the picker.
    await userEvent.click(screen.getByText('Leading icon'));
    expect(screen.getByTitle('arrow-up')).toBeInTheDocument();
  });

  it('is labelled by the field label and the placeholder when empty', () => {
    render(
      <>
        <label htmlFor="edit-leading-icon">Leading icon</label>
        <DrupalIconPicker attributes={{ id: 'edit-leading-icon' }} />
      </>,
    );
    expect(
      screen.getByRole('button', { name: 'Leading icon Choose icon' }),
    ).toBeInTheDocument();
  });

  it('marks a value no pack resolves as not available', () => {
    render(<DrupalIconPicker attributes={{ value: 'gone:icon' }} />);
    expect(screen.getByText('gone:icon')).toHaveAttribute(
      'title',
      'Icon not available: gone:icon',
    );
    // The set value still announces as an icon, by its raw id.
    expect(
      screen.getByRole('button', { name: 'Icon: gone:icon' }),
    ).toBeInTheDocument();
  });

  it('clears the value through the field context', async () => {
    render(<DrupalIconPicker attributes={{ value: 'canvas_test:star' }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear icon' }));
    expect(triggerChange).toHaveBeenCalledWith('');
    expect(
      screen.getByRole('button', { name: 'Choose icon' }),
    ).toBeInTheDocument();
  });

  it('follows an externally changed value', () => {
    const { rerender } = render(
      <DrupalIconPicker attributes={{ value: 'canvas_test:star' }} />,
    );
    expect(
      screen.getByRole('button', { name: 'Icon: Star' }),
    ).toBeInTheDocument();
    rerender(
      <DrupalIconPicker attributes={{ value: 'canvas_test:arrow-up' }} />,
    );
    expect(
      screen.getByRole('button', { name: 'Icon: Arrow Up' }),
    ).toBeInTheDocument();
  });

  it('offers only the scoped packs in the picker', async () => {
    render(
      <DrupalIconPicker
        attributes={{ 'data-canvas-icon-packs': 'other_pack' }}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Choose icon' }));
    expect(screen.getByTitle('arrow-down')).toBeInTheDocument();
    expect(screen.queryByTitle('star')).not.toBeInTheDocument();
  });

  it('selects an icon from the picker', async () => {
    render(<DrupalIconPicker attributes={{}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Choose icon' }));
    await userEvent.click(screen.getByTitle('star'));
    expect(triggerChange).toHaveBeenCalledWith('canvas_test:star');
    expect(
      screen.getByRole('button', { name: 'Icon: Star' }),
    ).toBeInTheDocument();
  });
});
