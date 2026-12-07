import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import {
  CheckIcon,
  MagnifyingGlassIcon,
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
  firstStepFieldCandidates,
  isAdaptedSource,
  isAdapterConfigurable,
  isChainComplete,
  isStepComplete,
  propOutputSchema,
  sameSource,
  stepsFieldSource,
  stepsToSource,
  textTokensCombineSuggestion,
  textTokensSinglePill,
  textTokensSource,
  textTokensStoredSource,
  textTokenStep,
  textTokensToSteps,
  textWithToken,
  transformMenuItems,
  withFirstStepFieldReplaced,
} from './adapterSource';
import CandidateTreeMenuItems from './CandidateTreeMenu';
import FieldTypeIcon from './FieldTypeIcon';
import {
  isFocusLost,
  usePropLinkController,
  usePropLinkerIndex,
} from './PropLinkController';
import PropSourceSuggestionsContext from './PropSourceSuggestionsContext';

import type {
  ComponentModel,
  EvaluatedComponentModel,
  PropSource,
} from '@/features/layout/layoutModelSlice';
import type { PropSourceComponent } from '@/types/Component';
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

// The steps of a panel that is closed.
const NO_STEPS: AdapterStep[] = [];

export interface PropLinkerProps {
  propName: string;
  linked: boolean;
}

// What the field menu of "Add field" does with a pick, decided when it opens:
// it replaces the value of the prop (links the whole prop), or inserts a
// token at the caret of its text.
type FieldMenuMode = 'replace' | 'insert';

// The plain input of a prop: the one that the label next to the "Add field"
// button labels.
const plainInputOf = (
  linker: HTMLElement | null,
): HTMLInputElement | HTMLTextAreaElement | null => {
  const labelFor = linker
    ?.closest('.canvas-linked-prop-label-wrapper')
    ?.querySelector('label')
    ?.getAttribute('for');
  const input = labelFor ? document.getElementById(labelFor) : null;
  return input instanceof HTMLInputElement ||
    input instanceof HTMLTextAreaElement
    ? input
    : null;
};

// The badge button of a prop that is linked as a whole (see LinkedFieldBox).
const badgeButtonOf = (propName: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(
    `[data-testid="linked-field-box-${propName}"] button[aria-haspopup]`,
  );

// The label of the prop that "Add field" is next to: the label in its label
// row, or the heading of the table of the values of a prop of several
// values. Null when it has none.
const propLabelOf = (linker: HTMLElement | null): HTMLElement | null =>
  linker
    ?.closest(
      '.canvas-linked-prop-label-wrapper, .canvas-linked-prop-label-wrapper--multiple-values',
    )
    ?.querySelector<HTMLElement>('label, h4') ?? null;

// Where the field menu is shown: from "Add field", or as the field row of
// the transform panel. `current` is the source whose field is checked, and
// `entries` are the fields that the menu lists. In the panel, `steps` are
// the steps being edited, and `replaceSteps` puts others in their place.
type FieldMenuContext = { current: unknown; entries: FieldMenuEntry[] } & (
  | { inPanel: false }
  | {
      inPanel: true;
      steps: AdapterStep[];
      replaceSteps: (steps: AdapterStep[]) => void;
    }
);

/**
 * Appears as "+ Add field" at the end of the label row of a prop: the one
 * field entry point of the prop, text or not. A prop that shows the badge
 * hides it: the badge is the control of a field linked as a whole (ADR 0025
 * decision 48). When clicked, a
 * menu lists the fields that can populate the prop. A header line at its
 * top says what a pick does, decided when the menu opens (ADR 0025
 * decision 46):
 *
 * - "Replaces the value": for every prop that is not a text, and for a plain
 *   text that is empty, fully selected or the example value of the prop. The
 *   menu is field first: it lists the fields that fit the prop as they are
 *   (the direct suggestions), and the ones that fit through a conversion
 *   that it applies when the field is picked: "Is set" for a text field on a
 *   boolean prop, a date format for a date on a text prop, a Mapping for a
 *   list field on a prop with allowed values: each transform declares its
 *   conversion (see fieldMenuEntries in adapters/model/fieldMenu.ts). Every
 *   transform stays reachable through "Use a transform", where the
 *   transforms that test a value are one "Condition" entry (see
 *   transformMenuItems). A pick links the whole prop.
 * - "Inserted at the cursor": for a plain text with other text in it, and
 *   for a text that the input with field tokens shows (see TokenTextField),
 *   which is also a text prop linked to a field of Compose text, or to one
 *   transform, as a text of one pill (ADR 0025 decision 47).
 *   The menu lists the fields of the text inputs of Compose text, and
 *   "Insert transform". A pick inserts a token at the caret, else at the
 *   end. Into a plain text, it stores the text as a Compose text and shows
 *   it as the input with field tokens; a transform token, and a text that is
 *   not complete with its token, open the panel instead. Into the input with
 *   field tokens, it goes into the text as it is edited (see
 *   TokenInputHandle), and a transform token opens the panel with that
 *   text.
 *
 * The transform panel is also opened by the badge of the prop and by the
 * pills of the input with field tokens: which panel is open is shared state
 * of the form (see PropLinkController). The field menu is also the field row
 * of the panel (see renderFieldRow).
 *
 * The suggestions are those of the prop in the suggestions that the server
 * sent with the component instance form. They are generated by
 * \Drupal\canvas\ShapeMatcher\PropSourceSuggester.
 *
 * @param {string} propName
 *   The machine name of the prop being linked. The button and its menu are
 *   named by the label of the prop next to it, else by this name.
 * @param {boolean} linked
 *   Whether the field is currently linked.
 *
 * @see ui/src/components/form/components/drupal/PropSourceSuggestionsContext.ts
 * @see ui/src/components/form/components/drupal/PropLinkController.tsx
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
  const linkerRef = useRef<HTMLButtonElement>(null);
  // A prop of several values has its "Add field" button twice: the menu and
  // the panel are those of the one that was clicked.
  const linkerIndex = usePropLinkerIndex(linkerRef, propName, !!selectedModel);
  const {
    panel,
    menuOpen: linkerOpen,
    menuInserts,
    setMenuOpen: setLinkerOpen,
    openTransformWith,
    closeTransform,
    requestFocus,
    cancelFocusRequest,
    takeFocusRequest,
    restoreKeptFocus,
    tokenInput,
  } = usePropLinkController(selectedComponentId, propName, linkerIndex);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [fieldRowMenuOpen, setFieldRowMenuOpen] = useState(false);
  // The button and its menus are named by the label of the prop, as it is
  // shown next to them. The label is cut short before the button: it shows
  // the whole label on hover. It is read once the button is rendered, and
  // again when its menu opens.
  const [propLabel, setPropLabel] = useState(propName);
  const rendered = !!selectedModel;
  useLayoutEffect(() => {
    const label = propLabelOf(linkerRef.current);
    const text = label?.textContent?.trim();
    if (label && text && !label.title) {
      label.title = text;
    }
    setPropLabel(text || propName);
  }, [propName, rendered, linkerOpen]);
  const headerId = useId();
  const capId = useId();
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
  const propSchema = useMemo(
    () => propOutputSchema(adapterSuggestions),
    [adapterSuggestions],
  );
  const conditionContext = useMemo(
    () => ({ suggestions: configurableAdapterSuggestions, propSchema }),
    [configurableAdapterSuggestions, propSchema],
  );
  // The transforms of "Use a transform": the ones that test a value are one
  // "Condition" entry.
  const transformItems = useMemo(
    () => transformMenuItems(conditionContext),
    [conditionContext],
  );
  const storedSource =
    selectedModel && isEvaluatedComponentModel(selectedModel)
      ? selectedModel.source?.[propName]
      : undefined;
  // A plain text takes field tokens: Compose text is offered for the prop,
  // and the prop holds its static value.
  const combineSuggestion = useMemo(
    () => textTokensCombineSuggestion(adapterSuggestions),
    [adapterSuggestions],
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
  // The input with field tokens shows the stored text (see LinkedFieldBox),
  // also a field or a transform of a linked prop, as a text of one pill.
  const showsTokenText = useMemo(
    () => textTokenStep(storedSource, adapterSuggestions) !== null,
    [storedSource, adapterSuggestions],
  );
  // The stored source as that input writes it: a Compose text of one pill
  // that an earlier version stored is the field linked as it is, or the
  // transform alone. The panel opens it as such (see TokenTextField).
  const storedLinkSource = useMemo(
    () => textTokensStoredSource(storedSource, adapterSuggestions),
    [storedSource, adapterSuggestions],
  );
  // A prop that shows the badge hides "Add field": a field could only
  // replace its value there, which the badge does (it opens the panel, or
  // the field menu, and its unlink button removes the field). The hidden
  // button stays in place as the anchor of that menu and of the panel, and
  // the badge takes the focus that the button would (ADR 0025 decision 48).
  const showsBadge = linked && !showsTokenText;
  const showsBadgeRef = useRef(showsBadge);
  showsBadgeRef.current = showsBadge;
  const focusRef = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return (
          (showsBadgeRef.current ? badgeButtonOf(propName) : null) ??
          linkerRef.current
        );
      },
    }),
    [propName],
  );
  // Whether a pick of the field menu can be inserted into the text.
  const canInsert =
    tokenCandidates.length > 0 && (takesTokens || showsTokenText);
  // The field menu of a prop whose text cannot take a token replaces its
  // value, also when it was opened as one that inserts (a stale state).
  const menuMode: FieldMenuMode =
    canInsert && menuInserts ? 'insert' : 'replace';

  // Whether the author placed the caret in the plain input of the prop: a
  // token goes at the end of a text whose caret was never placed.
  const caretPlacedRef = useRef(false);
  useEffect(() => {
    const input = takesTokens ? plainInputOf(linkerRef.current) : null;
    if (!input) {
      return;
    }
    if (document.activeElement === input) {
      caretPlacedRef.current = true;
    }
    const placed = () => {
      caretPlacedRef.current = true;
    };
    input.addEventListener('focus', placed);
    return () => input.removeEventListener('focus', placed);
  }, [takesTokens]);

  // The search field takes the focus when the menu opens, after the menu
  // focused itself or its first item.
  useEffect(() => {
    if (!linkerOpen && !fieldRowMenuOpen) {
      return;
    }
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [linkerOpen, fieldRowMenuOpen]);

  // Linking or unlinking a prop renders its form element anew, with a new
  // "Add field" button: the element that had the focus is gone. The button
  // takes the focus (see PropLinkController), or the badge of a prop that
  // shows it. "Add field" that a link hid while it had the focus (the form
  // element is not rendered anew) gives it to the badge too.
  useEffect(() => {
    if (takeFocusRequest('linker')) {
      const give = () => {
        if (
          isFocusLost() ||
          (showsBadgeRef.current &&
            document.activeElement === linkerRef.current)
        ) {
          focusRef.current?.focus();
        }
      };
      // At once, so that no key reaches the page meanwhile, and again after
      // a menu or a button gave the focus back.
      give();
      window.setTimeout(give);
    }
    restoreKeptFocus();
  }, [takeFocusRequest, restoreKeptFocus, linked, focusRef]);

  // A menu item that opens the panel opens it once its menu has closed (see
  // closeMenu()): a panel that opens while the menu closes would take the
  // dismissal of the menu as its own, and close at once.
  const menuShownRef = useRef(false);
  const panelAfterMenuRef = useRef<AdapterStep[] | null>(null);
  // Set when a pick inserted a token into the input with field tokens: the
  // caret goes after a field token, and the panel that a transform token
  // opens takes the focus (see CombinePillEditor), not "Add field".
  const focusInTextRef = useRef(false);
  useEffect(() => {
    if (linkerOpen) {
      menuShownRef.current = true;
    }
  }, [linkerOpen]);
  const openAdapterPanel = (steps: AdapterStep[]) => {
    if (menuShownRef.current) {
      panelAfterMenuRef.current = steps;
      return;
    }
    openTransformWith(steps);
  };
  // The menu of "Add field" has closed, and gives the focus back to its
  // trigger, unless an item of it opens the panel: the panel takes the
  // focus. A token inserted into the input with field tokens moves the caret
  // after itself, or opens the panel (see CombinePillEditor). The menu
  // closes with an animation, after that panel may have taken the focus.
  const closeMenu = (event: Event) => {
    menuShownRef.current = false;
    if (focusInTextRef.current) {
      focusInTextRef.current = false;
      event.preventDefault();
    }
    const steps = panelAfterMenuRef.current;
    if (steps) {
      panelAfterMenuRef.current = null;
      event.preventDefault();
      openTransformWith(steps);
    }
    // The hidden "Add field" of a prop with the badge takes no focus.
    if (!event.defaultPrevented && showsBadge) {
      event.preventDefault();
      focusRef.current?.focus();
    }
  };

  if (!selectedModel) {
    return null;
  }
  // Focuses "Add field" once the form is rendered anew, unless `focus` is
  // false: something else takes the focus then.
  const linkSource = async (newSource: PropSource, focus: boolean = true) => {
    if (focus) {
      requestFocus({ kind: 'linker' });
    }
    const error = await dispatch(
      _linkPropToEntityValue({
        componentToUpdateId: selectedComponentId,
        propName,
        newSource,
        inputUIData,
      }),
    );
    // The form element of the prop is not rendered anew.
    if (error) {
      cancelFocusRequest();
    }
    return error;
  };
  // Picking a field links it, or applies its conversion. A conversion that
  // needs more from the author opens the panel with the field bound, and so
  // does one that the server rejects: the panel shows why. Picking the field
  // that the prop reads again changes nothing: the transform that reads it
  // is not replaced (the badge opens it, see LinkedFieldBox).
  // In the field row of the panel, the field of the first step is replaced
  // when that step can read the picked field: its operator, its value to
  // compare with, its branches and its settings are kept (see
  // withFirstStepFieldReplaced). Otherwise a field without a conversion is
  // linked and closes the panel, and a conversion replaces the steps in the
  // panel, and is stored on Apply.
  const handleEntrySelect = async (
    entry: FieldMenuEntry,
    menu: FieldMenuContext,
  ) => {
    const entrySource = entry.conversion?.candidate.source ?? entry.source;
    // The other shape of the field that the first step reads (a list field
    // by its keys or by its labels) is another field to the step.
    if (menu.inPanel && entrySource && !sameSource(entrySource, menu.current)) {
      const replaced = withFirstStepFieldReplaced(
        menu.steps,
        { source: entrySource, label: entry.label },
        conditionContext,
      );
      if (replaced) {
        menu.replaceSteps(replaced);
        return;
      }
    }
    if (
      fieldMenuEntryIsLinked(
        entry,
        menu.current,
        adapterSuggestions,
        propSourceSuggestions?.adapters,
      )
    ) {
      return;
    }
    if (!entry.conversion) {
      if (entry.source) {
        closeTransform();
        linkSource(entry.source);
      }
      return;
    }
    const step = createConversionStep({
      ...entry,
      conversion: entry.conversion,
    });
    const source = stepsToSource([step]);
    // The panel is open: its steps are replaced at once.
    if (menu.inPanel) {
      menu.replaceSteps([step]);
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
  // A caret that the author never placed is none: a token goes at the end.
  const readPlainText = (): {
    text: string;
    caret: { start: number; end: number } | null;
  } => {
    const input = plainInputOf(linkerRef.current);
    if (input) {
      return {
        text: input.value,
        caret:
          !caretPlacedRef.current || input.selectionStart === null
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
  // What the field menu does with a pick, when it opens: it inserts into a
  // text with field tokens, and into a plain text with other text in it
  // than its example value; it replaces an empty text, a text that is fully
  // selected, the example value, and the value of any other prop.
  const decideMenuMode = (): FieldMenuMode => {
    if (!canInsert) {
      return 'replace';
    }
    if (showsTokenText) {
      return 'insert';
    }
    const { text, caret } = readPlainText();
    // The type says an object: the example of a text prop is its text.
    const example: unknown = (
      inputUIData.components?.[inputUIData.selectedComponentType] as
        PropSourceComponent | undefined
    )?.propSources?.[propName]?.default_values?.resolved;
    const fullySelected =
      caret !== null && caret.start === 0 && caret.end === text.length;
    return text === '' || fullySelected || text === example
      ? 'replace'
      : 'insert';
  };
  // Inserts a token at the caret: into the text that the input with field
  // tokens edits, else into the plain text. In the plain text, a text that
  // is complete with a field token is stored at once, and the caret goes
  // after the token in the input with field tokens. A transform token needs
  // its settings, and a text of optional fields only needs a field that is
  // never empty for a required prop: the panel opens with the text.
  const insertToken = async (token: CombinePart) => {
    if (showsTokenText) {
      const input = tokenInput();
      if (input) {
        focusInTextRef.current = true;
        input.insert(token);
      }
      return;
    }
    if (!combineSuggestion) {
      return;
    }
    const { text, caret } = readPlainText();
    const step = textWithToken(combineSuggestion, text, caret, token);
    const steps = textTokensToSteps(step);
    const source = textTokensSource(step);
    if (token.kind === 'transform' || !source || !isChainComplete(steps)) {
      openAdapterPanel(steps);
      return;
    }
    const before = text.slice(0, caret?.start ?? text.length);
    requestFocus({ kind: 'text', textRun: before === '' ? 1 : 2 });
    if (await linkSource(source, false)) {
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
  // A Compose text of one field pill and no text is stored as the input with
  // field tokens stores it: that field linked as it is, when the prop takes
  // it so (see textTokensSource). A step added after a transform is stored as
  // the author built it.
  const handleAdapterApply = async (newSource: PropSource) => {
    const textStep = textTokenStep(newSource, adapterSuggestions);
    const error = await linkSource(
      (textStep &&
        textTokensSinglePill(textStep)?.kind === 'field' &&
        textTokensSource(textStep)) ||
        newSource,
    );
    if (error) {
      return normalizeError(error).message;
    }
    closeTransform();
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
      propSourceSuggestions?.adapters,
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

  // The content of the field menu that replaces the value: the one of "Add
  // field", and the one of the field row of the transform panel, whose
  // current field is that of the transform being edited.
  const renderFieldMenu = (menu: FieldMenuContext) => {
    const sections = fieldMenuSections(menu.entries);
    const showSearch = menu.entries.length >= FIELD_MENU_SEARCH_MIN;
    const results = query.trim()
      ? filterFieldMenuEntries(menu.entries, query)
      : null;
    return (
      <>
        {showSearch && (
          <div className={styles.search}>
            <TextField.Root
              ref={searchRef}
              size="1"
              type="search"
              placeholder="Search fields…"
              aria-label={`Search the fields for ${propLabel}`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // The arrow keys lead into the list. Every other key but
                // Escape is typed: the menu would read it as a search
                // among its items.
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  const search = event.currentTarget;
                  // The first item after the search field.
                  [
                    ...(search
                      .closest('[role="menu"]')
                      ?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
                      []),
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
              renderEntry(
                entry,
                entry.label,
                'search',
                `result-${index}`,
                menu,
              ),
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
                    // In the field row, the transform takes the place of
                    // the steps like a conversion does: what the panel
                    // opened with stays, so a discard still asks.
                    onSelect={() =>
                      menu.inPanel
                        ? menu.replaceSteps([item.create()])
                        : openAdapterPanel([item.create()])
                    }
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
  };

  // The fields that the field row of the transform panel lists: those of the
  // field menu, and the other fields that the first step can read in its
  // input that reads the field (see firstStepFieldCandidates). The field row
  // is the one control of that input: the step does not show its own.
  const panelEntries = (steps: AdapterStep[]): FieldMenuEntry[] => {
    const labels = new Set(entries.map((entry) => entry.label));
    return [
      ...entries,
      ...firstStepFieldCandidates(steps, conditionContext)
        .filter((candidate) => !labels.has(candidate.label))
        .map((candidate) => ({
          label: candidate.label,
          source: candidate.source,
          candidate,
        })),
    ];
  };

  // The field that the field row of the transform panel names: the field
  // that the steps read first, and its entry in the field menu. A prop
  // linked to a field without a transform has no step: its field is the
  // stored one. A transform whose steps were all removed reads no field.
  const fieldRowField = (steps: AdapterStep[]) => {
    const current =
      steps.length > 0
        ? stepsFieldSource(steps)
        : isAdaptedSource(storedLinkSource)
          ? undefined
          : storedLinkSource;
    const entry = current
      ? panelEntries(steps).find((item) =>
          fieldMenuEntryIsLinked(
            item,
            current,
            adapterSuggestions,
            propSourceSuggestions?.adapters,
          ),
        )
      : undefined;
    return { current, entry };
  };

  // The field row of the transform panel: the field that the steps read
  // first, which opens the field menu. It is the one control of that field:
  // the first step does not show one of its own (see `fieldAbove` of
  // AdapterStepsEditor).
  const renderFieldRow = (
    steps: AdapterStep[],
    replaceSteps: (steps: AdapterStep[]) => void,
  ) => {
    const { current, entry } = fieldRowField(steps);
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
              aria-label={`Field of ${propLabel}: ${entry ? candidateShortLabel(entry.label) : 'none'}`}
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
            aria-label={`Fields for ${propLabel}`}
          >
            {renderFieldMenu({
              current,
              entries: panelEntries(steps),
              inPanel: true,
              steps,
              replaceSteps,
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Flex>
    );
  };

  // Once the text that the input with field tokens edits holds as many
  // fields and transforms as it can: why no token can be inserted.
  const capMessage =
    linkerOpen && menuMode === 'insert' && showsTokenText
      ? (tokenInput()?.capMessage() ?? null)
      : null;
  // The content of the field menu that inserts a token at the caret. At the
  // cap, the items stay and cannot be picked: the menu says why, also to a
  // screen reader (see its description).
  const renderInsertMenu = () => {
    return (
      <>
        {capMessage && (
          <div
            id={capId}
            className={styles.empty}
            data-testid={`field-menu-cap-${propName}`}
          >
            {capMessage}
          </div>
        )}
        <CandidateTreeMenuItems
          candidates={tokenCandidates}
          onSelect={insertFieldToken}
          disabled={capMessage !== null}
        />
        {transformItems.length > 0 && (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger
                disabled={capMessage !== null}
                data-token-transform-menu={propName}
              >
                Insert transform
              </DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent>
                {transformItems.map((item) => (
                  <DropdownMenu.Item
                    key={item.id}
                    disabled={capMessage !== null}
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
      </>
    );
  };

  return (
    <>
      <DropdownMenu.Root
        open={linkerOpen}
        onOpenChange={(open) => {
          // What a pick does is decided now, from the caret and the text as
          // they are before the menu takes the focus.
          setLinkerOpen(open, open && decideMenuMode() === 'insert');
          if (!open) {
            setQuery('');
          }
        }}
      >
        <DropdownMenu.Trigger>
          <Button
            ref={linkerRef}
            size="1"
            variant="ghost"
            className={styles.addField}
            style={showsBadge ? { visibility: 'hidden' } : undefined}
            aria-label={`Add field to ${propLabel}`}
            data-prop-linker={propName}
            data-canvas-link-suggestions={JSON.stringify(flatSuggestions)}
          >
            <PlusIcon aria-hidden />
            Add field
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="end"
          side="bottom"
          className={clsx(styles.menu, styles.fieldMenu)}
          // Named by its label, not by its trigger: Radix names a menu by
          // its trigger unless it is told otherwise. Described by its header
          // line, which a screen reader does not read among the items, and
          // by why nothing can be inserted.
          aria-labelledby={undefined}
          aria-label={
            menuMode === 'insert'
              ? `Fields to insert into ${propLabel}`
              : `Fields for ${propLabel}`
          }
          aria-describedby={capMessage ? `${headerId} ${capId}` : headerId}
          onCloseAutoFocus={closeMenu}
        >
          <DropdownMenu.Label id={headerId} className={styles.menuHeader}>
            {menuMode === 'insert'
              ? 'Inserted at the cursor'
              : 'Replaces the value'}
          </DropdownMenu.Label>
          {menuMode === 'insert'
            ? renderInsertMenu()
            : renderFieldMenu({
                current: storedSource,
                entries,
                inPanel: false,
              })}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <AdapterConfigPanel
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeTransform();
          }
        }}
        propName={propName}
        initialSteps={panel?.steps ?? NO_STEPS}
        adapterSuggestions={adapterSuggestions}
        onApply={handleAdapterApply}
        returnFocusRef={focusRef}
        renderFieldRow={renderFieldRow}
        fieldRowSource={(steps) => {
          const { current, entry } = fieldRowField(steps);
          return entry ? (current as PropSource) : undefined;
        }}
        field={
          linked && !isAdaptedSource(storedLinkSource)
            ? storedLinkSource
            : undefined
        }
      />
    </>
  );
};

export default PropLinker;
