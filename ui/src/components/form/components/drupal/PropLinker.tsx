import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  CheckIcon,
  Link1Icon,
  LinkNone1Icon,
  MagnifyingGlassIcon,
  Pencil1Icon,
  PlusIcon,
} from '@radix-ui/react-icons';
import {
  Button,
  DropdownMenu,
  Flex,
  Separator,
  Text,
  TextField,
} from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import {
  _linkPropToEntityValue,
  isEvaluatedComponentModel,
} from '@/features/layout/layoutModelSlice';
import useInputUIData from '@/hooks/useInputUIData';
import { normalizeError } from '@/utils/rtkQuery-error';

import AdapterConfigPanel from './AdapterConfigPanel';
import {
  buildCandidateTree,
  candidateShortLabel,
  combineTextCandidates,
  conversionOpensPanel,
  createConversionStep,
  expandPropSuggestions,
  FIELD_MENU_SEARCH_MIN,
  fieldMenuEntries,
  fieldMenuEntryHint,
  fieldMenuEntryIsLinked,
  fieldMenuEntryKind,
  fieldMenuSections,
  filterFieldMenuEntries,
  isAdaptedSource,
  isAdapterConfigurable,
  isChainComplete,
  isStepComplete,
  propOutputSchema,
  sourceToSteps,
  stepsFieldSource,
  stepsToSource,
  textTokensToSteps,
  textWithToken,
  transformMenuItems,
} from './adapterSource';
import CandidateTreeMenuItems from './CandidateTreeMenu';
import FieldTypeIcon from './FieldTypeIcon';
import PropSourceSuggestionsContext from './PropSourceSuggestionsContext';

import type {
  ComponentModel,
  EvaluatedComponentModel,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type {
  AdapterStep,
  AdapterSuggestion,
  CandidateTreeNode,
  CombinePart,
  FieldMenuEntry,
  PropSuggestion,
  SlotCandidate,
} from './adapterSource';

import styles from './PropLinker.module.css';

export type LinkSuggestion = PropSuggestion;

export interface PropLinkerProps {
  propName: string;
  linked: boolean;
}

// Where the field menu is shown: from the link icon, or as the field row of
// the transform panel. `current` is the source whose field is checked.
interface FieldMenuContext {
  current: unknown;
  inPanel: boolean;
}

// The event that the badge of a linked prop dispatches to open the menu of
// its prop: the badge and the link icon are rendered apart.
// @see ui/src/components/form/components/drupal/LinkedFieldBox.tsx
export const OPEN_PROP_LINKER_EVENT = 'canvas:open-prop-linker';

// The event that the input with field tokens of a text prop dispatches to
// open its transform in the panel ("Advanced"). Its detail names the prop,
// and holds the steps to open with: the text as it is being edited, so that
// nothing typed there is lost. Without steps, the panel opens with the
// stored transform.
// @see ui/src/components/form/components/drupal/TokenTextField.tsx
export const OPEN_TRANSFORM_PANEL_EVENT = 'canvas:open-transform-panel';
export interface OpenTransformPanelDetail {
  propName: string;
  steps: AdapterStep[] | null;
}

// One transform panel is open at a time: the panel does not close on a click
// outside it, so opening the panel of another prop closes the open one, as
// its Cancel would.
let closeOpenTransformPanel: (() => void) | null = null;

// Linking or unlinking a prop renders its form element anew, with a new link
// icon: the element that had the focus is gone, and the focus would drop to
// the page, where Backspace deletes the selected component. The prop that
// was (un)linked last is kept here, with its component, and its new link
// icon takes the focus. The link icon of a prop of another component, or one
// rendered later than the form is, does not.
let pendingFocus: {
  componentId: string;
  propName: string;
  until: number;
} | null = null;
export const focusPropLinkerWhenRendered = (
  componentId: string,
  propName: string,
) => {
  pendingFocus = { componentId, propName, until: Date.now() + 10000 };
};

// Inserting the first field into the plain text of a prop renders its form
// element anew, as the input with field tokens: the text run after the
// token takes the focus there (see TokenTextField), with the caret at its
// start. Applying a text with tokens does the same for its last text run.
let pendingTokenFocus: {
  componentId: string;
  propName: string;
  // The number of the text run, from 1, or `last`.
  textRun: number | 'last';
  until: number;
} | null = null;
export const focusTokenTextWhenRendered = (
  componentId: string,
  propName: string,
  textRun: number | 'last',
) => {
  pendingTokenFocus = {
    componentId,
    propName,
    textRun,
    until: Date.now() + 10000,
  };
};
// The stored value of a prop changed while the focus was in its input with
// field tokens (an undo, a redo): it is rendered anew, or gives way to a
// badge or the plain input, and the element that had the focus is gone. The
// form of the component can be rendered anew once more a moment later, with
// a new link icon. The focus would drop to the page, where Backspace deletes
// the selected component. The prop takes it back each time it is rendered
// (see restorePropFocus()): the last text run of its input with field
// tokens, else its link icon. Only a focus that is lost is moved.
// @see ui/src/components/form/components/drupal/TokenTextField.tsx
let keepFocus: {
  componentId: string;
  propName: string;
  until: number;
} | null = null;
export const keepFocusInProp = (componentId: string, propName: string) => {
  keepFocus = { componentId, propName, until: Date.now() + 10000 };
  restorePropFocus(componentId, propName);
};
// Called once the link icon or the input with field tokens of a prop is
// rendered (anew).
export const restorePropFocus = (componentId: string, propName: string) => {
  if (
    keepFocus?.componentId !== componentId ||
    keepFocus.propName !== propName ||
    keepFocus.until <= Date.now()
  ) {
    return;
  }
  // After the render, and after a menu or a button gave the focus back.
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) {
      return;
    }
    const name = CSS.escape(propName);
    const runs = [
      ...document.querySelectorAll<HTMLElement>(
        `[data-testid="token-text-${name}"] input[data-combine-text]`,
      ),
    ].filter(
      // Not the text runs of a Compose text in a transform pill.
      (input) => !input.closest('[data-testid="combine-transform"]'),
    );
    const element =
      runs[runs.length - 1] ??
      document.querySelector<HTMLElement>(`[data-prop-linker="${name}"]`);
    element?.focus();
    if (element instanceof HTMLInputElement) {
      const end = element.value.length;
      element.setSelectionRange(end, end);
    }
  });
};

// The text run of a prop that takes the focus once it is rendered, once.
export const takeTokenTextFocus = (
  componentId: string,
  propName: string,
): number | 'last' | null => {
  if (
    pendingTokenFocus?.componentId !== componentId ||
    pendingTokenFocus.propName !== propName ||
    pendingTokenFocus.until <= Date.now()
  ) {
    return null;
  }
  const { textRun } = pendingTokenFocus;
  pendingTokenFocus = null;
  return textRun;
};

/**
 * Appears as a link icon. When clicked, a menu lists the fields that can
 * populate the prop, so that the prop can be linked to one of them.
 *
 * The menu is field first: it lists the fields that fit the prop as they
 * are (the direct suggestions), and the ones that fit through a conversion
 * that it applies when the field is picked: "Is set" for a text field on a
 * boolean prop, a date format for a date on a text prop, a Mapping for a
 * list field on a prop with allowed values (see FIELD_CONVERSIONS in
 * adapterSource.ts). Every transform stays reachable through "Use a
 * transform", where the transforms that test a value are one "Condition"
 * entry (see transformMenuItems), and a prop that holds a transform offers
 * "Edit transform". The panel that they open is also opened by the badge of
 * the prop, and by the input with field tokens of a text prop, as
 * "Advanced" (see OPEN_TRANSFORM_PANEL_EVENT). The same menu is the field
 * row of the panel (see renderFieldRow).
 *
 * A plain text prop that is not linked also gets "Insert a field": it puts a
 * field token into its text, at the caret, which stores the text as a
 * Compose text and shows it as the input with field tokens (see
 * TokenTextField). A transform token, and a text that is not complete with
 * its token, open the panel instead.
 *
 * The suggestions are those of the prop in the suggestions that the server
 * sent with the component instance form. They are generated by
 * \Drupal\canvas\ShapeMatcher\PropSourceSuggester.
 *
 * @param {string} propName
 *   The machine name of the prop being linked.
 * @param {boolean} linked
 *   Whether the field is currently linked.
 *
 * @see ui/src/components/form/components/drupal/PropSourceSuggestionsContext.ts
 */
const PropLinker = ({ propName, linked }: PropLinkerProps) => {
  const propSourceSuggestions = useContext(PropSourceSuggestionsContext);
  const suggestions = useMemo(
    () => expandPropSuggestions(propSourceSuggestions, propName),
    [propSourceSuggestions, propName],
  );
  const inputUIData = useInputUIData();
  const { model, selectedComponent: selectedComponentId } = inputUIData;
  const dispatch = useAppDispatch();
  const selectedModel: ComponentModel | EvaluatedComponentModel | boolean =
    model?.[selectedComponentId] || false;
  const [linkerOpen, setLinkerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const linkerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [adapterPanelOpen, setAdapterPanelOpen] = useState(false);
  const [fieldRowMenuOpen, setFieldRowMenuOpen] = useState(false);
  const [adapterInitialSteps, setAdapterInitialSteps] = useState<AdapterStep[]>(
    [],
  );
  useEffect(() => {
    if (!adapterPanelOpen) {
      return;
    }
    const close = () => setAdapterPanelOpen(false);
    closeOpenTransformPanel?.();
    closeOpenTransformPanel = close;
    return () => {
      if (closeOpenTransformPanel === close) {
        closeOpenTransformPanel = null;
      }
    };
  }, [adapterPanelOpen]);
  // Transform suggestions carry an `adapter` key instead of `source`.
  const fieldSuggestions = useMemo(
    () => suggestions.filter((item) => !item.adapter),
    [suggestions],
  );
  const adapterSuggestions = useMemo(
    () =>
      suggestions.filter(
        (item): item is LinkSuggestion & AdapterSuggestion => !!item.adapter,
      ),
    [suggestions],
  );
  // The transforms offered in the menus. `adapterSuggestions` stays complete:
  // it also resolves the adapters of an already stored source.
  const configurableAdapterSuggestions = useMemo(
    () =>
      adapterSuggestions.filter((item) => isAdapterConfigurable(item.adapter)),
    [adapterSuggestions],
  );
  const entries = useMemo(
    () => fieldMenuEntries(fieldSuggestions, adapterSuggestions),
    [fieldSuggestions, adapterSuggestions],
  );
  const sections = useMemo(() => fieldMenuSections(entries), [entries]);
  const propSchema = useMemo(
    () => propOutputSchema(adapterSuggestions),
    [adapterSuggestions],
  );
  // The transforms of "Use a transform": the ones that test a value are one
  // "Condition" entry.
  const transformItems = useMemo(
    () =>
      transformMenuItems({
        suggestions: configurableAdapterSuggestions,
        propSchema,
      }),
    [configurableAdapterSuggestions, propSchema],
  );
  const storedSource =
    selectedModel && isEvaluatedComponentModel(selectedModel)
      ? selectedModel.source?.[propName]
      : undefined;
  // When the prop is already linked to an adapter source, unwrap it so the
  // panel can be re-opened pre-filled via the "Edit transform" item.
  const currentAdapterSteps = useMemo(
    () =>
      storedSource ? sourceToSteps(storedSource, adapterSuggestions) : null,
    [storedSource, adapterSuggestions],
  );
  // A plain text takes field tokens: Compose text is offered for the prop,
  // and the prop holds its static value.
  const combineSuggestion = useMemo(
    () =>
      configurableAdapterSuggestions.find(
        (item) => item.adapter.id === 'combine',
      ),
    [configurableAdapterSuggestions],
  );
  const takesTokens =
    !linked &&
    combineSuggestion !== undefined &&
    (storedSource === undefined ||
      String(storedSource.sourceType).startsWith('static:'));
  const tokenCandidates = useMemo(
    () =>
      combineSuggestion
        ? combineTextCandidates(combineSuggestion.adapter.inputs)
        : [],
    [combineSuggestion],
  );

  // The badge of the prop opens this menu.
  useEffect(() => {
    const open = (event: Event) => {
      if ((event as CustomEvent).detail?.propName === propName) {
        setLinkerOpen(true);
      }
    };
    document.addEventListener(OPEN_PROP_LINKER_EVENT, open);
    return () => document.removeEventListener(OPEN_PROP_LINKER_EVENT, open);
  }, [propName]);

  // The input with field tokens ("Advanced") and the badge of a transform
  // open the panel. No menu closes first: the panel opens at once. The event
  // is canceled when the panel opened, so that the badge can open the menu
  // when the panel cannot show the stored transform.
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<OpenTransformPanelDetail>).detail;
      if (detail?.propName !== propName) {
        return;
      }
      // The badge of a prop whose panel is open keeps what is being edited.
      if (!detail.steps && adapterPanelOpen) {
        event.preventDefault();
        return;
      }
      // A prop linked to a field without a transform opens with no step: the
      // panel shows its field row.
      const steps =
        detail.steps ??
        currentAdapterSteps ??
        (linked && !isAdaptedSource(storedSource) ? [] : null);
      if (steps) {
        event.preventDefault();
        setAdapterInitialSteps(steps);
        setAdapterPanelOpen(true);
      }
    };
    document.addEventListener(OPEN_TRANSFORM_PANEL_EVENT, open);
    return () => document.removeEventListener(OPEN_TRANSFORM_PANEL_EVENT, open);
  }, [propName, currentAdapterSteps, linked, storedSource, adapterPanelOpen]);

  // The search field takes the focus when the menu opens, after the menu
  // focused itself or its first item.
  useEffect(() => {
    if (!linkerOpen && !fieldRowMenuOpen) {
      return;
    }
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [linkerOpen, fieldRowMenuOpen]);

  // See focusPropLinkerWhenRendered() and keepFocusInProp().
  useEffect(() => {
    if (
      pendingFocus?.propName === propName &&
      pendingFocus.componentId === selectedComponentId &&
      pendingFocus.until > Date.now()
    ) {
      pendingFocus = null;
      linkerRef.current?.focus();
    }
    restorePropFocus(selectedComponentId, propName);
  }, [selectedComponentId, propName, linked]);

  if (!selectedModel) {
    return null;
  }
  // Focuses the link icon once the form is rendered anew, unless `focus` is
  // false: something else takes the focus then.
  const linkSource = async (newSource: PropSource, focus: boolean = true) => {
    if (focus) {
      focusPropLinkerWhenRendered(selectedComponentId, propName);
    }
    return dispatch(
      _linkPropToEntityValue({
        componentToUpdateId: selectedComponentId,
        propName,
        newSource,
        inputUIData,
      }),
    );
  };
  // TRICKY: the panel is a popover opened from a dropdown menu item.
  // Opening it synchronously loses a race: the closing menu's dismissal
  // events land on the freshly mounted popover and immediately close it.
  // Defer the open until the menu teardown has completed.
  const openAdapterPanel = (steps: AdapterStep[]) => {
    setAdapterInitialSteps(steps);
    window.setTimeout(() => setAdapterPanelOpen(true), 150);
  };
  const handleEditTransformClick = () => {
    if (currentAdapterSteps) {
      openAdapterPanel(currentAdapterSteps);
    }
  };
  // Picking a field links it, or applies its conversion. A conversion that
  // needs more from the author opens the panel with the field bound, and so
  // does one that the server rejects: the panel shows why. Picking the field
  // that the prop reads again changes nothing, except that the transform
  // that reads it, whichever it is, opens for editing: it is not replaced.
  // In the field row of the panel, a field without a conversion is linked
  // and closes the panel; a conversion replaces the steps in the panel, and
  // is stored on Apply.
  const handleEntrySelect = async (
    entry: FieldMenuEntry,
    menu: FieldMenuContext,
  ) => {
    if (fieldMenuEntryIsLinked(entry, menu.current, adapterSuggestions)) {
      if (!menu.inPanel && currentAdapterSteps) {
        handleEditTransformClick();
      }
      return;
    }
    if (!entry.conversion) {
      if (entry.source) {
        setAdapterPanelOpen(false);
        linkSource(entry.source);
      }
      return;
    }
    const step = createConversionStep({
      ...entry,
      conversion: entry.conversion,
    });
    const source = stepsToSource([step]);
    if (menu.inPanel) {
      openAdapterPanel([step]);
      return;
    }
    if (
      conversionOpensPanel(entry.conversion) ||
      !source ||
      !isStepComplete(step, 0)
    ) {
      openAdapterPanel([step]);
      return;
    }
    if (await linkSource(source)) {
      openAdapterPanel([step]);
    }
  };
  // The plain text of the prop and the caret in it, as the input shows them:
  // the stored value may not hold what was typed last yet.
  const readPlainText = (): {
    text: string;
    caret: { start: number; end: number } | null;
  } => {
    const labelFor = linkerRef.current
      ?.closest('.canvas-linked-prop-label-wrapper')
      ?.querySelector('label')
      ?.getAttribute('for');
    const input = labelFor ? document.getElementById(labelFor) : null;
    if (
      input instanceof HTMLInputElement ||
      input instanceof HTMLTextAreaElement
    ) {
      return {
        text: input.value,
        caret:
          input.selectionStart === null
            ? null
            : {
                start: input.selectionStart,
                end: input.selectionEnd ?? input.selectionStart,
              },
      };
    }
    const resolved =
      selectedModel && isEvaluatedComponentModel(selectedModel)
        ? selectedModel.resolved?.[propName]
        : undefined;
    return {
      text: typeof resolved === 'string' ? resolved : '',
      caret: null,
    };
  };
  // Inserts a token into the plain text, at the caret. A text that is
  // complete with a field token is stored at once, and the caret goes after
  // the token in the input with field tokens. A transform token needs its
  // settings, and a text of optional fields only needs a field that is never
  // empty for a required prop: the panel opens with the text.
  const insertToken = async (token: CombinePart) => {
    if (!combineSuggestion) {
      return;
    }
    const { text, caret } = readPlainText();
    const step = textWithToken(combineSuggestion, text, caret, token);
    const steps = textTokensToSteps(step);
    const source = stepsToSource(steps);
    if (token.kind === 'transform' || !source || !isChainComplete(steps)) {
      openAdapterPanel(steps);
      return;
    }
    const before = text.slice(0, caret?.start ?? text.length);
    focusTokenTextWhenRendered(
      selectedComponentId,
      propName,
      before === '' ? 1 : 2,
    );
    if (await linkSource(source, false)) {
      pendingTokenFocus = null;
      openAdapterPanel(steps);
    }
  };
  const insertFieldToken = (candidate: SlotCandidate) =>
    insertToken({
      kind: 'field',
      label: candidateShortLabel(candidate.label),
      source: candidate.source,
      candidateId: candidate.id,
    });

  // The panel closes only once the layout update succeeded: a rejected update
  // keeps it open, so the configuration is not lost, and returns the message.
  const handleAdapterApply = async (newSource: PropSource) => {
    const error = await linkSource(newSource);
    if (error) {
      return normalizeError(error).message;
    }
    setAdapterPanelOpen(false);
    return null;
  };

  // Flatten the direct suggestions to a list of linkable items with their
  // full path as the label for testing purposes.
  const flatSuggestions = fieldSuggestions
    .reduce((acc: LinkSuggestion[], suggestion) => {
      const addSuggestionWithPath = (
        item: LinkSuggestion,
        path: string = '',
      ): void => {
        const currentPath = path ? `${path} > ${item.label}` : item.label;
        // Only add items that have a 'source' property (linkable items)
        if (item.source) {
          // An item with both a source AND children appears ONLY in its own
          // submenu, as "myself", NOT as a standalone item.
          if (item.items && item.items.length > 0) {
            const myselfPath = `${currentPath} > ${item.label}`;
            acc.push({ ...item, label: myselfPath });
          } else {
            acc.push({ ...item, label: currentPath });
          }
        }
        if (item.items && item.items.length > 0) {
          item.items.forEach((subItem) =>
            addSuggestionWithPath(subItem, currentPath),
          );
        }
      };
      addSuggestionWithPath(suggestion);
      return acc;
    }, [])
    .map((item) => item.label);

  // One field of the menu. `label` is what it shows: the last part of the
  // path in a submenu, the whole path among search results.
  const renderEntry = (
    entry: FieldMenuEntry,
    label: string,
    childOf: string,
    key: string,
    menu: FieldMenuContext,
  ) => {
    const isLinked = fieldMenuEntryIsLinked(
      entry,
      menu.current,
      adapterSuggestions,
    );
    const hint = fieldMenuEntryHint(entry);
    const name = [label, hint, isLinked ? 'current' : null]
      .filter(Boolean)
      .join(', ');
    return (
      <DropdownMenu.Item
        key={key}
        onSelect={() => handleEntrySelect(entry, menu)}
        className={clsx(styles.entry, { [styles.current]: isLinked })}
        aria-label={name === label ? undefined : name}
        data-link-suggestion-option={label}
        data-child-of={childOf}
        data-field-conversion={entry.conversion?.suggestion.adapter.id}
        data-current={isLinked || undefined}
      >
        <FieldTypeIcon
          className={styles.typeIcon}
          kind={fieldMenuEntryKind(entry, propSchema)}
        />
        <span className={styles.entryLabel}>{label}</span>
        {hint && <span className={styles.hint}>{hint}</span>}
        {isLinked && <CheckIcon className={styles.check} aria-hidden />}
      </DropdownMenu.Item>
    );
  };

  // The fields as a tree by their paths: a submenu for each part that is
  // shared. A field that has fields of its own is listed first in its
  // submenu.
  const renderTree = (
    nodes: CandidateTreeNode<FieldMenuEntry>[],
    parent: string,
    keyPath: string,
    menu: FieldMenuContext,
  ): React.ReactNode[] =>
    nodes.map((node, index) => {
      const key = `${keyPath}-${index}`;
      if (!node.children || node.children.length === 0) {
        return node.candidate
          ? renderEntry(node.candidate, node.label, parent, key, menu)
          : null;
      }
      return (
        <DropdownMenu.Sub key={key}>
          <DropdownMenu.SubTrigger
            data-link-suggestion-option={node.label}
            data-child-of={parent}
          >
            {node.label}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent
            className={clsx(styles.menu, styles.fieldMenu)}
          >
            {node.candidate && (
              <>
                {renderEntry(
                  node.candidate,
                  node.label,
                  'myself',
                  `${key}-0`,
                  menu,
                )}
                <Separator orientation="horizontal" size="4" my="2" />
              </>
            )}
            {renderTree(node.children, node.label, key, menu)}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
      );
    });

  const showSearch = entries.length >= FIELD_MENU_SEARCH_MIN;
  const results = query.trim() ? filterFieldMenuEntries(entries, query) : null;

  // The content of the field menu: the one of the link icon, and the one of
  // the field row of the transform panel, whose current field is that of the
  // transform being edited.
  const renderFieldMenu = (menu: FieldMenuContext) => (
    <>
      {!menu.inPanel && currentAdapterSteps && (
        <>
          <DropdownMenu.Item
            data-testid={`edit-transform-${propName}`}
            onSelect={handleEditTransformClick}
          >
            <Pencil1Icon aria-hidden />
            Edit transform
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
        </>
      )}
      {showSearch && (
        <div className={styles.search}>
          <TextField.Root
            ref={searchRef}
            size="1"
            type="search"
            placeholder="Search fields…"
            aria-label={`Search the fields for ${propName}`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // The arrow keys lead into the list. Every other key but
              // Escape is typed: the menu would read it as a search
              // among its items.
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                const search = event.currentTarget;
                // The first item after the search field: "Edit
                // transform" comes before it.
                [
                  ...(search
                    .closest('[role="menu"]')
                    ?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
                ]
                  .find(
                    (item) =>
                      search.compareDocumentPosition(item) &
                      Node.DOCUMENT_POSITION_FOLLOWING,
                  )
                  ?.focus();
              } else if (event.key !== 'Escape') {
                event.stopPropagation();
              }
            }}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon aria-hidden />
            </TextField.Slot>
          </TextField.Root>
        </div>
      )}
      {results &&
        (results.length > 0 ? (
          results.map((entry, index) =>
            renderEntry(entry, entry.label, 'search', `result-${index}`, menu),
          )
        ) : (
          <div className={styles.empty} role="status">
            No field matches.
          </div>
        ))}
      {!results &&
        renderTree(buildCandidateTree(sections.main), 'root', 'main', menu)}
      {!results && sections.more.length > 0 && (
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger data-more-fields={propName}>
            More fields
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent
            className={clsx(styles.menu, styles.fieldMenu)}
          >
            {renderTree(
              buildCandidateTree(sections.more),
              'more',
              'more',
              menu,
            )}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
      )}
      {transformItems.length > 0 && (
        <>
          <DropdownMenu.Separator />
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger data-transform-menu={propName}>
              Use a transform
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent
              className={clsx(styles.menu, styles.fieldMenu)}
            >
              {transformItems.map((item) => (
                <DropdownMenu.Item
                  key={item.id}
                  data-transform-option={item.id}
                  onSelect={() => openAdapterPanel([item.create()])}
                >
                  {item.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
        </>
      )}
    </>
  );

  // The field row of the transform panel: the field that the steps read
  // first, which opens the field menu. A prop linked to a field without a
  // transform has no step: its field is the stored one.
  const renderFieldRow = (steps: AdapterStep[]) => {
    // A transform whose steps were all removed reads no field.
    const current =
      steps.length > 0
        ? stepsFieldSource(steps)
        : isAdaptedSource(storedSource)
          ? undefined
          : storedSource;
    const entry = current
      ? entries.find((item) =>
          fieldMenuEntryIsLinked(item, current, adapterSuggestions),
        )
      : undefined;
    return (
      <Flex align="center" gap="2" className={styles.fieldRow}>
        <Text size="1" weight="medium">
          Field
        </Text>
        <DropdownMenu.Root
          open={fieldRowMenuOpen}
          onOpenChange={(open) => {
            setFieldRowMenuOpen(open);
            if (!open) {
              setQuery('');
            }
          }}
        >
          <DropdownMenu.Trigger>
            <Button
              size="1"
              variant="surface"
              color="gray"
              className={styles.fieldRowButton}
              aria-label={`Field of ${propName}: ${entry ? candidateShortLabel(entry.label) : 'none'}`}
              data-testid={`transform-field-${propName}`}
            >
              {entry && (
                <FieldTypeIcon kind={fieldMenuEntryKind(entry, propSchema)} />
              )}
              <span className={styles.fieldRowLabel}>
                {entry ? candidateShortLabel(entry.label) : 'Choose a field'}
              </span>
              <DropdownMenu.TriggerIcon />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="start"
            side="bottom"
            className={clsx(styles.menu, styles.fieldMenu)}
            // Named by its label, not by its trigger: Radix names a menu by
            // its trigger unless it is told otherwise.
            aria-labelledby={undefined}
            aria-label={`Fields for ${propName}`}
          >
            {renderFieldMenu({ current, inPanel: true })}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Flex>
    );
  };

  return (
    <>
      {takesTokens && tokenCandidates.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <button
              type="button"
              className={styles.linker}
              aria-label={`Insert a field into ${propName}`}
              title="Insert a field into the text"
              data-testid={`insert-token-${propName}`}
            >
              <PlusIcon className={styles.default} aria-hidden />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="end"
            side="bottom"
            className={styles.menu}
            // Named by its label, not by its trigger: Radix names a menu by
            // its trigger unless it is told otherwise.
            aria-labelledby={undefined}
            aria-label={`Fields to insert into ${propName}`}
          >
            <CandidateTreeMenuItems
              candidates={tokenCandidates}
              onSelect={insertFieldToken}
            />
            {transformItems.length > 0 && (
              <>
                <DropdownMenu.Separator />
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger data-token-transform-menu={propName}>
                    Insert transform
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent>
                    {transformItems.map((item) => (
                      <DropdownMenu.Item
                        key={item.id}
                        data-token-transform-option={item.id}
                        onSelect={() =>
                          insertToken({
                            kind: 'transform',
                            step: item.create(),
                          })
                        }
                      >
                        {item.label}
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
      <DropdownMenu.Root
        open={linkerOpen}
        onOpenChange={(open) => {
          setLinkerOpen(open);
          if (!open) {
            setQuery('');
          }
        }}
      >
        <DropdownMenu.Trigger>
          <button
            ref={linkerRef}
            className={clsx(styles.linker, {
              [styles.linkerOpen]: linkerOpen,
            })}
            aria-label={`Link ${propName} to an other field`}
            data-prop-linker={propName}
            data-canvas-link-suggestions={JSON.stringify(flatSuggestions)}
          >
            {linked && <Link1Icon className={styles.default} />}
            {!linked && <LinkNone1Icon className={styles.default} />}
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="end"
          side="bottom"
          className={clsx(styles.menu, styles.fieldMenu)}
          // Named by its label, not by its trigger: Radix names a menu by
          // its trigger unless it is told otherwise.
          aria-labelledby={undefined}
          aria-label={`Fields for ${propName}`}
        >
          {renderFieldMenu({ current: storedSource, inPanel: false })}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <AdapterConfigPanel
        open={adapterPanelOpen}
        onOpenChange={setAdapterPanelOpen}
        propName={propName}
        initialSteps={adapterInitialSteps}
        adapterSuggestions={adapterSuggestions}
        onApply={handleAdapterApply}
        returnFocusRef={linkerRef}
        renderFieldRow={renderFieldRow}
        field={
          linked && !isAdaptedSource(storedSource) ? storedSource : undefined
        }
      />
    </>
  );
};

export default PropLinker;
