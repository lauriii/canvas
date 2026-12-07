import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import {
  renderPropForm,
  storedSource,
} from '@tests/vitest/components/PropAdapterForm';
import { mocks, resetMocks } from '@tests/vitest/components/propAdapterMocks';
import {
  booleanStatic,
  literal,
  NOTICE_UUID,
  noticeSources,
  storyCandidates,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import { setCurrentComponent } from '@/features/form/formStateSlice';

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks'))
    .componentAndLayoutMocks,
}));
vi.mock('@/services/preview', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks')).previewMocks,
}));
vi.mock('@/features/layout/layoutModelSlice', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks'))
    .layoutModelMocks,
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

const menuItemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.getAttribute('aria-label') ?? item.textContent);

// The header line of a field menu, which says what a pick does: it
// describes the menu, also to a screen reader.
const menuHeader = (menu: HTMLElement) => {
  const id = menu.getAttribute('aria-describedby')?.split(' ')[0];
  return id ? document.getElementById(id)?.textContent : undefined;
};

// The plain text of "note" is emptied: its field menu replaces the value.
const emptyNote = async (user: ReturnType<typeof renderPropForm>['user']) =>
  user.clear(screen.getByRole('textbox', { name: 'note' }));

// "featured" is linked to a field as it is: it shows the badge, which hides
// its "Add field" (see LinkedFieldBox). Unlinked, as its unlink button
// leaves it, it shows "Add field".
const unlinkFeatured = () =>
  act(() =>
    mocks.storeSource('featured', literal(booleanStatic, false), false),
  );

describe('PropLinker', () => {
  it.each(['featured', 'heading', 'note', 'text'] as const)(
    'shows "Add field" at the end of the label row of %s, outside its label',
    (propName) => {
      renderPropForm([propName]);
      // A prop that shows the badge hides "Add field".
      if (propName === 'featured') {
        unlinkFeatured();
      }

      const button = screen.getByRole('button', {
        name: `Add field to ${propName}`,
      });
      expect(button).toBeVisible();
      expect(button).toHaveTextContent('Add field');
      expect(button.closest('label')).toBeNull();
      const row = button.closest('.canvas-linked-prop-label-wrapper')!;
      expect(row.firstElementChild?.tagName).toBe('LABEL');
      expect(row.lastElementChild).toBe(button);
      // The label is cut short before the button: it shows in full on hover.
      expect(row.firstElementChild).toHaveAttribute('title', propName);
    },
  );

  it('names "Add field" and its menu by the label of the prop, not by its machine name', async () => {
    const { user } = renderPropForm(['featured']);
    unlinkFeatured();
    const label = screen
      .getByRole('button', { name: 'Add field to featured' })
      .closest('.canvas-linked-prop-label-wrapper')!
      .querySelector('label')!;
    label.textContent = 'Featured story';

    await user.click(
      screen.getByRole('button', { name: 'Add field to featured' }),
    );

    expect(
      await screen.findByRole('menu', { name: 'Fields for Featured story' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Add field to Featured story',
        hidden: true,
      }),
    ).toBeInTheDocument();
  });

  describe('the field menu of "Add field"', () => {
    it('lists the fields that fit, then the ones that fit through a conversion', async () => {
      const { user } = renderPropForm(['featured']);
      unlinkFeatured();

      await user.click(
        screen.getByRole('button', { name: 'Add field to featured' }),
      );

      const menu = await screen.findByRole('menu', {
        name: 'Fields for featured',
      });
      expect(menuHeader(menu)).toBe('Replaces the value');
      expect(menuItemNames(menu)).toEqual([
        'Breaking news',
        'Published',
        'Kicker, Is set',
        'Sponsor, Is set',
        'Updated, Is set',
        'Use a transform',
      ]);
    });

    it('opens from the badge of a transform that the panel cannot show, marks the field that it reads, and gives the focus back to the badge', async () => {
      const { user } = renderPropForm(['label']);
      const badge = screen.getByRole('button', {
        name: 'label: Authored on, Calculate. Edit the link',
      });
      await user.click(badge);

      const menu = await screen.findByRole('menu', {
        name: 'Fields for label',
      });
      expect(menuHeader(menu)).toBe('Replaces the value');
      expect(menuItemNames(menu)).toEqual([
        'Title',
        'Kicker',
        'Sponsor',
        'Updated, Date conversion…',
        'Authored on, Date conversion, current',
        'Use a transform',
      ]);

      // Not to its "Add field", which the badge hides.
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(badge).toHaveFocus();
    });

    // Whether the prop is rendered anew when its stored source changes: its
    // "Add field" that had the focus is gone, or the badge hides it.
    it.each([
      ['rendered anew', true],
      ['not rendered anew', false],
    ] as const)(
      'links a field that fits as it is, and the badge of the prop %s takes the focus at once',
      async (_, remount) => {
        const { store, user } = renderPropForm(['featured'], { remount });
        unlinkFeatured();
        let storeUpdate = () => {};
        mocks.linkHold = new Promise((resolve) => {
          storeUpdate = resolve;
        });
        await user.click(
          screen.getByRole('button', { name: 'Add field to featured' }),
        );

        await user.click(
          await screen.findByRole('menuitem', { name: 'Published' }),
        );
        // The menu has given the focus back to "Add field".
        await act(() => vi.advanceTimersByTimeAsync(100));
        // No timer runs before the assertions: the focus must not wait on the
        // page meanwhile, where Backspace deletes the selected component.
        await act(async () => storeUpdate());

        expect(mocks.updates).toEqual([
          { propName: 'featured', source: storyCandidates.published.source },
        ]);
        expect(storedSource(store, 'featured')).toEqual(
          storyCandidates.published.source,
        );
        // The prop shows the badge, which hides "Add field" and takes the
        // focus in its place.
        expect(
          screen.queryByRole('button', { name: 'Add field to featured' }),
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole('button', {
            name: 'featured: Published. Edit the link',
          }),
        ).toHaveFocus();
      },
    );

    it('leaves the focus where the author put it while the link was stored', async () => {
      const { user } = renderPropForm(['featured', 'note']);
      unlinkFeatured();
      let storeUpdate = () => {};
      mocks.linkHold = new Promise((resolve) => {
        storeUpdate = resolve;
      });
      await user.click(
        screen.getByRole('button', { name: 'Add field to featured' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Published' }),
      );

      const note = screen.getByRole('textbox', { name: 'note' });
      await user.click(note);
      await act(async () => storeUpdate());

      expect(
        screen.getByRole('button', {
          name: 'featured: Published. Edit the link',
        }),
      ).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(note).toHaveFocus();
    });

    it('applies a conversion that needs nothing more at once', async () => {
      const { user } = renderPropForm(['featured']);
      unlinkFeatured();
      await user.click(
        screen.getByRole('button', { name: 'Add field to featured' }),
      );

      await user.click(
        await screen.findByRole('menuitem', { name: 'Sponsor, Is set' }),
      );

      expect(mocks.updates).toEqual([
        {
          propName: 'featured',
          source: {
            sourceType: 'adapter:is_set',
            adapterInputs: { value: storyCandidates.sponsor.source },
          },
        },
      ]);
      expect(
        screen.getByRole('button', {
          name: 'featured: Sponsor, Is set. Edit the link',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('keeps the menu open when the form is mounted anew, and links the field picked in it, also between the press and the release', async () => {
      const { store, user, remountForm } = renderPropForm(['note']);
      await emptyNote(user);
      const linkIcon = screen.getByRole('button', {
        name: 'Add field to note',
      });
      await user.click(linkIcon);
      await screen.findByRole('menu', { name: 'Fields for note' });

      // The form is mounted anew, as on an undo or a redo: "Add field" is
      // mounted anew, and its menu with it. The menu still replaces the
      // value: the plain input mounted anew shows the stored text again.
      await remountForm();
      expect(
        menuHeader(
          await screen.findByRole('menu', { name: 'Fields for note' }),
        ),
      ).toBe('Replaces the value');
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
      // The modal menu hides the rest of the page from screen readers.
      const newLinkIcon = screen.getByRole('button', {
        name: 'Add field to note',
        hidden: true,
      });
      expect(newLinkIcon).not.toBe(linkIcon);
      expect(newLinkIcon).toHaveAttribute('aria-expanded', 'true');

      // The form is mounted anew once more while the item is pressed: it is
      // released on the item of the menu mounted anew.
      await user.pointer({
        keys: '[MouseLeft>]',
        target: screen.getByRole('menuitem', {
          name: 'Authored on, Date conversion',
        }),
      });
      await remountForm();
      await user.pointer({
        keys: '[/MouseLeft]',
        target: await screen.findByRole('menuitem', {
          name: 'Authored on, Date conversion',
        }),
      });

      expect(mocks.updates).toHaveLength(1);
      expect(storedSource(store, 'note')).toEqual(mocks.updates[0].source);
      // A text prop shows the transform as a pill in its input.
      expect(
        await within(
          screen.getByRole('group', { name: 'Text of Note' }),
        ).findByRole('button', {
          name: 'Show the settings of Date conversion: Authored on',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(
        screen.getByRole('button', { name: 'Add field to note' }),
      ).toHaveFocus();
    });

    it('opens the panel for a conversion that needs more, with the field bound, and stores nothing', async () => {
      const { user } = renderPropForm(['note']);
      await emptyNote(user);
      await user.click(
        screen.getByRole('button', { name: 'Add field to note' }),
      );

      await user.click(
        await screen.findByRole('menuitem', {
          name: 'Updated, Date conversion…',
        }),
      );

      const panel = await screen.findByRole('dialog', {
        name: 'Transform Note',
      });
      expect(
        within(panel).getByRole('group', { name: 'Step 1: Date conversion' }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Updated');
      expect(
        within(panel).getByRole('combobox', { name: 'Format' }),
      ).toHaveTextContent('Default medium date');
      expect(mocks.updates).toEqual([]);
    });

    it('is not offered for a prop linked to a transform that the panel shows: its badge opens the stored transform, whose field picked again keeps it, and takes the focus back', async () => {
      const { user } = renderPropForm(['visible']);
      expect(
        screen.queryByRole('button', { name: 'Add field to visible' }),
      ).not.toBeInTheDocument();
      const badge = screen.getByRole('button', {
        name: 'visible: Sponsor, Is set. Edit the link',
      });

      await user.click(badge);

      const panel = await screen.findByRole('dialog', {
        name: 'Transform Visible',
      });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Sponsor');
      await user.click(
        within(panel).getByRole('button', {
          name: 'Field of visible: Sponsor',
        }),
      );
      await user.click(
        await screen.findByRole('menuitem', {
          name: 'Sponsor, Is set, current',
        }),
      );
      expect(screen.getByRole('dialog')).toBe(panel);
      expect(
        within(panel).getByRole('group', { name: 'Step 1: Condition' }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Sponsor');
      expect(mocks.updates).toEqual([]);

      // Not to its "Add field", which the badge hides.
      await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(badge).toHaveFocus();
    });

    it.each([
      ['a transform', 'heading', noticeSources.heading],
      ['a field', 'heading', storyCandidates.title.source],
    ] as const)(
      'inserts at the cursor for a text prop linked to %s, which its input shows as one pill',
      async (_, propName, source) => {
        const { user } = renderPropForm([propName]);
        act(() => mocks.storeSource(propName, source));

        await user.click(
          screen.getByRole('button', { name: `Add field to ${propName}` }),
        );

        const menu = await screen.findByRole('menu', {
          name: `Fields to insert into ${propName}`,
        });
        expect(menuHeader(menu)).toBe('Inserted at the cursor');
        expect(menuItemNames(menu)).toEqual([
          'Title',
          'Kicker',
          'Sponsor',
          'Insert transform',
        ]);
      },
    );

    // The text that the input is given, if any, and whether it is selected.
    it.each([
      ['empty', '', false],
      ['fully selected', null, true],
      ['the example value of the prop', 'A note', false],
    ] as const)(
      'replaces the value of a plain text that is %s',
      async (_, text, selectAll) => {
        const { user } = renderPropForm(['note']);
        const input = screen.getByRole('textbox', {
          name: 'note',
        }) as HTMLInputElement;
        await user.click(input);
        if (text !== null) {
          await user.clear(input);
        }
        if (text) {
          await user.type(input, text);
        }
        if (selectAll) {
          input.select();
        }

        await user.click(
          screen.getByRole('button', { name: 'Add field to note' }),
        );

        const menu = await screen.findByRole('menu', {
          name: 'Fields for note',
        });
        expect(menuHeader(menu)).toBe('Replaces the value');
        expect(menuItemNames(menu)).toContain('Authored on, Date conversion');
      },
    );
  });

  describe('the Field row of the panel', () => {
    const openHeadingFieldRow = async () => {
      const rendered = renderPropForm(['heading']);
      const { user } = rendered;
      await user.click(
        screen.getByRole('button', {
          name: 'Show the settings of Date conversion: Updated',
        }),
      );
      const panel = await screen.findByRole('dialog', {
        name: 'Transform Heading',
      });
      await user.click(
        within(panel).getByRole('button', {
          name: 'Field of heading: Updated',
        }),
      );
      const menu = await screen.findByRole('menu', {
        name: 'Fields for heading',
      });
      return { ...rendered, panel, menu };
    };

    it('lists the fields of the menu of "Add field", without its header', async () => {
      const { menu } = await openHeadingFieldRow();

      // It is not opened from "Add field": it replaces the field of the
      // steps, and says nothing about the value.
      expect(menuHeader(menu)).toBeUndefined();
      expect(menuItemNames(menu)).toEqual([
        'Title',
        'Kicker',
        'Sponsor',
        'Updated, Date conversion…, current',
        'Authored on, Date conversion',
        'Use a transform',
      ]);
    });

    it('changes the field of the first step, keeps its settings, and stores it on Apply only', async () => {
      const { user, panel } = await openHeadingFieldRow();
      await user.keyboard('{Escape}');
      // A setting of the step, which the other field keeps.
      await user.click(within(panel).getByRole('combobox', { name: 'Format' }));
      await user.click(
        await screen.findByRole('option', { name: 'Default long date' }),
      );
      await user.click(
        within(panel).getByRole('button', {
          name: 'Field of heading: Updated',
        }),
      );

      await user.click(
        await screen.findByRole('menuitem', {
          name: 'Authored on, Date conversion',
        }),
      );

      expect(
        within(panel).getByRole('button', {
          name: 'Field of heading: Authored on',
        }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Authored on');
      expect(
        within(panel).getByRole('combobox', { name: 'Format' }),
      ).toHaveTextContent('Default long date');
      expect(
        within(panel).getAllByRole('group', { name: /^Step/ }),
      ).toHaveLength(1);
      expect(screen.getByRole('dialog')).toBe(panel);
      expect(mocks.updates).toEqual([]);
    });

    it('lists the other fields that the first step can read, and changes the field of the step to one of them', async () => {
      const { user } = renderPropForm(['visible']);
      await user.click(
        screen.getByRole('button', {
          name: 'visible: Sponsor, Is set. Edit the link',
        }),
      );
      const panel = await screen.findByRole('dialog', {
        name: 'Transform Visible',
      });
      await user.click(
        within(panel).getByRole('button', {
          name: 'Field of visible: Sponsor',
        }),
      );
      const menu = await screen.findByRole('menu', {
        name: 'Fields for visible',
      });
      // Title is never empty: the menu does not offer to test whether it is
      // set, but the condition of the step can test it.
      expect(menuItemNames(menu)).toContain('Title');

      await user.click(within(menu).getByRole('menuitem', { name: 'Title' }));

      expect(
        within(panel).getByRole('button', { name: 'Field of visible: Title' }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Title');
      expect(
        within(panel).getByRole('combobox', { name: 'Operator' }),
      ).toHaveTextContent('is set');
      expect(mocks.updates).toEqual([]);
    });

    it('puts a conversion in the place of steps that cannot read the field, and stores it on Apply only', async () => {
      const { user, panel } = await openHeadingFieldRow();
      await user.keyboard('{Escape}');
      await user.click(
        within(panel).getByRole('button', { name: 'Remove step 1' }),
      );
      await user.click(
        within(panel).getByRole('button', { name: 'Field of heading: none' }),
      );

      await user.click(
        await screen.findByRole('menuitem', {
          name: 'Authored on, Date conversion',
        }),
      );

      expect(
        within(panel).getByRole('group', { name: 'Step 1: Date conversion' }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('adapter-field-above'),
      ).toHaveTextContent('Authored on');
      expect(screen.getByRole('dialog')).toBe(panel);
      expect(mocks.updates).toEqual([]);
    });

    it('puts a transform of "Use a transform" in the place of the steps, and Escape still asks before it discards them', async () => {
      const { user, panel, menu } = await openHeadingFieldRow();

      // The submenu opens from the keyboard: the pointer would leave it on
      // its way to an item, as nothing has a size here.
      within(menu).getByRole('menuitem', { name: 'Use a transform' }).focus();
      await user.keyboard('{ArrowRight}');
      (await screen.findByRole('menuitem', { name: 'Fallback' })).focus();
      await user.keyboard('{Enter}');

      expect(
        within(panel).getByRole('group', { name: 'Step 1: Fallback' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBe(panel);
      expect(mocks.updates).toEqual([]);

      await user.keyboard('{Escape}');

      expect(screen.getByRole('dialog')).toBe(panel);
      expect(
        within(panel).getByRole('group', {
          name: 'Discard the changes to Heading?',
        }),
      ).toBeInTheDocument();
    });

    it('links a field that fits as it is, and closes the panel', async () => {
      const { store, user, menu } = await openHeadingFieldRow();
      let storeUpdate = () => {};
      mocks.linkHold = new Promise((resolve) => {
        storeUpdate = resolve;
      });

      await user.click(within(menu).getByRole('menuitem', { name: 'Title' }));

      expect(mocks.updates).toEqual([
        { propName: 'heading', source: storyCandidates.title.source },
      ]);
      // The panel closes at once, not once the update is stored.
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(storedSource(store, 'heading')).toEqual(noticeSources.heading);
      await act(async () => storeUpdate());
      expect(storedSource(store, 'heading')).toEqual(
        storyCandidates.title.source,
      );
      // A field of Compose text is a pill in the input of the text prop.
      expect(
        within(
          screen.getByRole('group', { name: 'Text of Heading' }),
        ).getByRole('button', { name: 'Show the settings of Title' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('linked-field-label-heading'),
      ).not.toBeInTheDocument();
    });

    it('changes nothing for the current field', async () => {
      const { user, panel, menu } = await openHeadingFieldRow();
      // Escape closes the menu, not the panel.
      await user.keyboard('{Escape}');
      expect(menu).not.toBeInTheDocument();
      // An edit of the steps, which the current field keeps.
      await user.click(within(panel).getByRole('button', { name: 'Add step' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Compose text' }),
      );
      expect(
        within(panel).getAllByRole('group', { name: /^Step/ }),
      ).toHaveLength(2);
      await user.click(
        within(panel).getByRole('button', {
          name: 'Field of heading: Updated',
        }),
      );

      await user.click(
        await within(
          await screen.findByRole('menu', { name: 'Fields for heading' }),
        ).findByRole('menuitem', {
          name: 'Updated, Date conversion…, current',
        }),
      );
      await vi.advanceTimersByTimeAsync(200);

      expect(screen.getByRole('dialog')).toBe(panel);
      expect(
        within(panel).getAllByRole('group', { name: /^Step/ }),
      ).toHaveLength(2);
      expect(mocks.updates).toEqual([]);
    });
  });

  it('closes the panel of a prop when the panel of another prop opens', async () => {
    const { user } = renderPropForm(['visible', 'heading']);
    await user.click(
      screen.getByRole('button', {
        name: 'visible: Sponsor, Is set. Edit the link',
      }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'Transform Visible' }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: 'Show the settings of Date conversion: Updated',
      }),
    );

    expect(
      await screen.findByRole('dialog', { name: 'Transform Heading' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(mocks.updates).toEqual([]);
  });

  describe('when another component is selected', () => {
    const OTHER_UUID = 'other-1';

    it('closes the panel and the menu of a prop, which stay closed when the component is selected again', async () => {
      const { store, user } = renderPropForm(['heading'], { undoRedo: true });
      const select = (uuid: string) =>
        act(() => {
          store.dispatch(setCurrentComponent(uuid));
        });
      await user.click(
        screen.getByRole('button', {
          name: 'Show the settings of Date conversion: Updated',
        }),
      );
      await screen.findByRole('dialog', { name: 'Transform Heading' });
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

      await select(OTHER_UUID);
      await select(NOTICE_UUID);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();

      await user.click(
        screen.getByRole('button', { name: 'Add field to heading' }),
      );
      await screen.findByRole('menu', {
        name: 'Fields to insert into heading',
      });

      await select(OTHER_UUID);
      await select(NOTICE_UUID);

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('keeps them while the selection is cleared for a moment', async () => {
      const { store, user } = renderPropForm(['heading'], { undoRedo: true });
      await user.click(
        screen.getByRole('button', {
          name: 'Show the settings of Date conversion: Updated',
        }),
      );
      await screen.findByRole('dialog', { name: 'Transform Heading' });

      act(() => {
        store.dispatch(setCurrentComponent(''));
      });
      act(() => {
        store.dispatch(setCurrentComponent(NOTICE_UUID));
      });

      expect(
        await screen.findByRole('dialog', { name: 'Transform Heading' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    });
  });

  it('opens the menu and the panel of the "Add field" button that was clicked only, for a prop with the button twice', async () => {
    const { user } = renderPropForm(['featured'], {
      multivalue: ['featured'],
    });
    unlinkFeatured();
    const linkIcons = screen.getAllByRole('button', {
      name: 'Add field to featured',
    });
    expect(linkIcons).toHaveLength(2);
    // Two modal menus or panels would hide each other: they are counted in
    // the DOM.
    const shown = (role: string) =>
      document.querySelectorAll(`[role="${role}"]`).length;

    await user.click(linkIcons[1]);

    const menu = await screen.findByRole('menu', {
      name: 'Fields for featured',
    });
    expect(shown('menu')).toBe(1);
    expect(linkIcons[0]).toHaveAttribute('aria-expanded', 'false');
    expect(linkIcons[1]).toHaveAttribute('aria-expanded', 'true');

    // The submenu opens from the keyboard: the pointer would leave it on
    // its way to an item, as nothing has a size here.
    within(menu).getByRole('menuitem', { name: 'Use a transform' }).focus();
    await user.keyboard('{ArrowRight}');
    (await screen.findByRole('menuitem', { name: 'Condition' })).focus();
    await user.keyboard('{Enter}');

    const panel = await screen.findByRole('dialog', {
      name: 'Transform Featured',
    });
    expect(shown('dialog')).toBe(1);
    await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(shown('dialog')).toBe(0));
    expect(linkIcons[1]).toHaveFocus();
  });

  it('inserts a field into a plain text at the caret, which stores a Compose text', async () => {
    const { store, user } = renderPropForm(['note']);
    const input = screen.getByRole('textbox', { name: 'note' });
    await user.click(input);
    // The caret after "Hello ".
    (input as HTMLInputElement).setSelectionRange(6, 6);

    await user.click(screen.getByRole('button', { name: 'Add field to note' }));
    const menu = await screen.findByRole('menu', {
      name: 'Fields to insert into note',
    });
    expect(menuHeader(menu)).toBe('Inserted at the cursor');
    expect(menuItemNames(menu)).toEqual([
      'Title',
      'Kicker',
      'Sponsor',
      'Insert transform',
    ]);
    await user.click(within(menu).getByRole('menuitem', { name: 'Sponsor' }));

    expect(storedSource(store, 'note')).toEqual({
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: literal(stringStatic, 'Hello {1}world'),
        text_1: noticeSources.text.adapterInputs.text_1,
      },
    });
    // The input with field tokens shows it: the text after the field takes
    // the focus, with the caret at its start.
    const text = screen.getByRole('group', { name: 'Text of Note' });
    const after = within(text).getByRole('textbox', { name: 'Note: text 2' });
    expect(after).toHaveValue('world');
    await waitFor(() => expect(after).toHaveFocus());
    expect((after as HTMLInputElement).selectionStart).toBe(0);
  });
  it('inserts a field at the end of a plain text whose caret was never placed', async () => {
    const { store, user } = renderPropForm(['note']);

    await user.click(screen.getByRole('button', { name: 'Add field to note' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sponsor' }));

    expect(storedSource(store, 'note')).toEqual({
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: literal(stringStatic, 'Hello world{1}'),
        text_1: noticeSources.text.adapterInputs.text_1,
      },
    });
  });

  it('opens the panel for a transform inserted into a plain text, and stores nothing', async () => {
    const { user } = renderPropForm(['note']);
    const input = screen.getByRole('textbox', { name: 'note' });
    await user.click(input);
    // The caret after "Hello ".
    (input as HTMLInputElement).setSelectionRange(6, 6);
    await user.click(screen.getByRole('button', { name: 'Add field to note' }));
    const menu = await screen.findByRole('menu', {
      name: 'Fields to insert into note',
    });

    // The submenu opens from the keyboard: the pointer would leave it on
    // its way to an item, as nothing has a size here.
    within(menu).getByRole('menuitem', { name: 'Insert transform' }).focus();
    await user.keyboard('{ArrowRight}');
    (await screen.findByRole('menuitem', { name: 'Date conversion' })).focus();
    await user.keyboard('{Enter}');

    // The transform is a step before the Compose text, which reads it where
    // the caret was.
    const panel = await screen.findByRole('dialog', { name: 'Transform Note' });
    expect(
      within(panel).getByRole('group', { name: 'Step 1: Date conversion' }),
    ).toBeInTheDocument();
    const step = within(panel).getByRole('group', {
      name: 'Step 2: Compose text',
    });
    expect(
      within(step).getByRole('textbox', { name: 'Combined text 1' }),
    ).toHaveValue('Hello ');
    expect(
      within(step).getByRole('button', {
        name: 'Remove the previous step (Date conversion)',
      }),
    ).toBeInTheDocument();
    expect(
      within(step).getByRole('textbox', { name: 'Combined text 2' }),
    ).toHaveValue('world');
    expect(mocks.updates).toEqual([]);
    // It stays open once the menu has closed.
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByRole('dialog')).toBe(panel);
  });
});
