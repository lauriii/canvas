import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { selectCurrentComponent } from '@/features/form/formStateSlice';
import { setUnappliedEditOpen } from '@/features/ui/uiSlice';

import { isAdaptedSource, sourceToSteps } from './adapterSource';

import type { PropSource } from '@/features/layout/layoutModelSlice';
import type { CombineInsertHandle } from './adapters/CombinePillEditor';
import type { AdapterStep, AdapterSuggestion } from './adapterSource';

/**
 * The state that the props of a component instance form share about their
 * links to fields and transforms.
 *
 * The "Add field" button of a prop (PropLinker), its badge (LinkedFieldBox)
 * and its input with field tokens (TokenTextField) are rendered apart, from
 * the form that the server sends. They share:
 * - the transform panel that is open: one at a time, because the state has
 *   room for one. Opening the panel of another prop closes the open one, as
 *   its Cancel would.
 * - the field menu of the "Add field" button that is open, which the badge
 *   also opens.
 * - the input with field tokens that is rendered for a prop: the field menu
 *   inserts a token into its text as it is edited, at its caret (see
 *   TokenInputHandle).
 * The menu and the panel are those of one "Add field" button: a prop of
 * several values has it twice, with its label and in the header of the
 * table of its values. Only the one that was clicked opens them; the badge
 * and the input with field tokens open those of the first one.
 * - where the focus goes once the form of the component is rendered anew:
 *   linking a prop, applying a transform and unlinking it render its form
 *   element anew, and the element that had the focus is gone. The focus
 *   would drop to the page, where Backspace deletes the selected component.
 *
 * The state lives above the form, which is rendered anew (and its props
 * mounted anew) on every undo and redo and whenever the server sends it
 * anew. The panel and the menu close when another component is selected.
 *
 * @see ui/src/components/ComponentInstanceForm.tsx
 * @see ui/src/components/form/components/drupal/PropSourceSuggestionsContext.ts
 */

// The element of a prop that takes the focus once it is rendered anew: its
// "Add field" button, or a text run of its input with field tokens (from 1, or the
// last one).
export type PropFocusTarget =
  { kind: 'linker' } | { kind: 'text'; textRun: number | 'last' };

interface PropRef {
  componentId: string;
  propName: string;
}

// An "Add field" button of a prop: which one of the buttons of the prop in
// the form, from 0 (see usePropLinkerIndex()).
interface LinkerRef extends PropRef {
  linker: number;
}

export interface PropLinkState {
  // The "Add field" button whose transform panel is open, and the steps it
  // opened with.
  panel: (LinkerRef & { steps: AdapterStep[] }) | null;
  // The "Add field" button whose field menu is open, and whether the menu
  // inserts a token at the caret of the text of the prop, rather than
  // replacing its value: decided when it opens, and kept while the form is
  // mounted anew (see PropLinker).
  menu: (LinkerRef & { inserts: boolean }) | null;
  // The element that takes the focus once it is rendered anew, once.
  focus: (PropRef & { target: PropFocusTarget }) | null;
  // The prop that takes the focus back each time it is rendered anew while
  // the focus is lost: the last text run of its input with field tokens,
  // else its "Add field" button. Set when the stored value of a prop changes while
  // the focus is in its input with field tokens (an undo, a redo): the form
  // is rendered anew more than once then.
  keepFocus: PropRef | null;
}

const INITIAL_STATE: PropLinkState = {
  panel: null,
  menu: null,
  focus: null,
  keepFocus: null,
};

// What the field menu of a prop reaches of its input with field tokens: the
// text as it is edited, not the stored one. A transform token that is
// inserted opens the transform panel with the text.
export type TokenInputHandle = CombineInsertHandle;

export interface PropLinkStore {
  getState: () => PropLinkState;
  subscribe: (listener: () => void) => () => void;
  update: (change: (state: PropLinkState) => PropLinkState) => void;
  // The input with field tokens of each prop that renders one, by
  // tokenInputKey(). Nothing renders from it: it is not state.
  tokenInputs: Map<string, TokenInputHandle>;
}

const tokenInputKey = (componentId: string, propName: string) =>
  JSON.stringify([componentId, propName]);

export const createPropLinkStore = (): PropLinkStore => {
  let state = INITIAL_STATE;
  const listeners = new Set<() => void>();
  return {
    tokenInputs: new Map(),
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update: (change) => {
      const next = change(state);
      if (next !== state) {
        state = next;
        listeners.forEach((listener) => listener());
      }
    },
  };
};

const PropLinkControllerContext = createContext<PropLinkStore | null>(null);

const isProp = (ref: PropRef | null, componentId: string, propName: string) =>
  ref?.componentId === componentId && ref.propName === propName;

// Whether the menu or the panel is that of a button of the prop: of any
// one of them when `linker` is undefined, of none when it is null.
const isLinker = (
  ref: LinkerRef | null,
  componentId: string,
  propName: string,
  linker: number | null | undefined,
) =>
  isProp(ref, componentId, propName) &&
  (linker === undefined || ref?.linker === linker);

// The input with field tokens of a prop, and its text runs: not those of a
// Compose text in a transform pill.
const tokenTextSelector = (propName: string) =>
  `[data-testid="token-text-${CSS.escape(propName)}"]`;
const propTextRuns = (propName: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      `${tokenTextSelector(propName)} input[data-combine-text]`,
    ),
  ].filter((input) => !input.closest('[data-testid="combine-transform"]'));
const linkerSelector = (propName: string) =>
  `[data-prop-linker="${CSS.escape(propName)}"]`;
const propLinker = (propName: string) =>
  document.querySelector<HTMLElement>(linkerSelector(propName));

// Whether the focus is lost: on the page, or on an element that is gone.
// Only a focus that is lost is moved.
export const isFocusLost = () => {
  const active = document.activeElement;
  return !active || active === document.body || !active.isConnected;
};

/**
 * Provides the state of the links of the props of one component instance
 * form. Rendered once, above the form.
 *
 * It mirrors whether a transform panel is open to the editor's store
 * (`ui.unappliedEditOpen`): the Undo and Redo buttons of the editor are
 * disabled meanwhile (see UndoRedo).
 */
export const PropLinkControllerProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [store] = useState(createPropLinkStore);
  const componentId = useAppSelector(selectCurrentComponent) || 'noop';
  const dispatch = useAppDispatch();

  // Another component is selected: the panel and the menu of a prop of the
  // previous one close. Each part of the state names its component, so the
  // props of another component do not read it meanwhile. Nothing is closed
  // while no component is selected, so that a selection that is cleared for
  // a moment does not close them.
  useEffect(() => {
    if (componentId === 'noop') {
      return;
    }
    store.update((state) => {
      const panel =
        state.panel?.componentId === componentId ? state.panel : null;
      const menu = state.menu?.componentId === componentId ? state.menu : null;
      return panel === state.panel && menu === state.menu
        ? state
        : { ...state, panel, menu };
    });
  }, [store, componentId]);

  const panelOpen = useSyncExternalStore(
    store.subscribe,
    () => store.getState().panel?.componentId === componentId,
  );
  useEffect(() => {
    dispatch(setUnappliedEditOpen(panelOpen));
  }, [dispatch, panelOpen]);
  useEffect(
    () => () => {
      dispatch(setUnappliedEditOpen(false));
    },
    [dispatch],
  );

  // A focus request lasts until it is taken, until another one replaces it,
  // or until the author clicks: a click decides where the focus goes. It
  // names its component: the props of another one do not take it. The focus that is kept in a prop is also
  // dropped once the focus moves out of the prop.
  const hasFocusRequest = useSyncExternalStore(store.subscribe, () => {
    const { focus, keepFocus } = store.getState();
    return focus !== null || keepFocus !== null;
  });
  useEffect(() => {
    if (!hasFocusRequest) {
      return;
    }
    const drop = () =>
      store.update((state) =>
        state.focus === null && state.keepFocus === null
          ? state
          : { ...state, focus: null, keepFocus: null },
      );
    const dropKept = (event: FocusEvent) => {
      const { keepFocus } = store.getState();
      if (
        keepFocus &&
        event.target instanceof Element &&
        !event.target.matches(linkerSelector(keepFocus.propName)) &&
        !event.target.closest(tokenTextSelector(keepFocus.propName))
      ) {
        store.update((state) => ({ ...state, keepFocus: null }));
      }
    };
    document.addEventListener('pointerdown', drop, true);
    document.addEventListener('focusin', dropKept, true);
    return () => {
      document.removeEventListener('pointerdown', drop, true);
      document.removeEventListener('focusin', dropKept, true);
    };
  }, [store, hasFocusRequest]);

  return (
    <PropLinkControllerContext.Provider value={store}>
      {children}
    </PropLinkControllerContext.Provider>
  );
};

/**
 * The steps that the transform panel of a linked prop opens with: those of
 * its stored transform, or none for a field linked as it is (the panel then
 * shows its Field row only). Null when the panel cannot show the stored
 * transform: the field menu opens instead.
 */
export const storedPanelSteps = (
  storedSource: PropSource | undefined,
  adapterSuggestions: AdapterSuggestion[],
  linked: boolean,
): AdapterStep[] | null =>
  (storedSource ? sourceToSteps(storedSource, adapterSuggestions) : null) ??
  (linked && !isAdaptedSource(storedSource) ? [] : null);

/**
 * Which one of the "Add field" buttons of a prop in the form the element of
 * `ref` is, from 0, in the order of the page; null until it is rendered.
 * `rendered` tells whether the element is rendered: it is measured each time
 * it is.
 */
export const usePropLinkerIndex = (
  ref: React.RefObject<HTMLElement | null>,
  propName: string,
  rendered: boolean,
) => {
  const [index, setIndex] = useState<number | null>(null);
  // Once the form is in the page: the buttons of a prop are rendered
  // together.
  useLayoutEffect(() => {
    const linker = ref.current;
    if (!rendered || !linker) {
      setIndex(null);
      return;
    }
    const scope = linker.closest('form') ?? linker.ownerDocument;
    setIndex(
      [...scope.querySelectorAll(linkerSelector(propName))].indexOf(linker),
    );
  }, [ref, propName, rendered]);
  return index;
};

/**
 * The links of one prop of the selected component: its transform panel, its
 * field menu, its input with field tokens and its focus requests.
 *
 * `linker` is which "Add field" button of the prop renders the menu and the
 * panel (see usePropLinkerIndex()): they are open for that one only, and are
 * opened for it. Null while it is not known: they are not open for it.
 * Undefined for the badge and the input with field tokens: they open those of
 * the first button, and read whether any one of them is open.
 */
export const usePropLinkController = (
  componentId: string,
  propName: string,
  linker?: number | null,
) => {
  const store = useContext(PropLinkControllerContext);
  if (!store) {
    throw new Error(
      'The links of a prop are rendered in a PropLinkControllerProvider.',
    );
  }
  // The selectors return the same object as long as it does not change.
  const panel = useSyncExternalStore(store.subscribe, () => {
    const state = store.getState().panel;
    return isLinker(state, componentId, propName, linker) ? state : null;
  });
  const menuOpen = useSyncExternalStore(store.subscribe, () =>
    isLinker(store.getState().menu, componentId, propName, linker),
  );
  const menuInserts = useSyncExternalStore(store.subscribe, () => {
    const { menu } = store.getState();
    return isLinker(menu, componentId, propName, linker) && !!menu?.inserts;
  });
  // The button that the menu and the panel are opened for.
  const owner = linker ?? 0;

  // Opens the panel with these steps, in place of what it shows.
  const openTransformWith = useCallback(
    (steps: AdapterStep[]) =>
      store.update((state) => ({
        ...state,
        panel: { componentId, propName, linker: owner, steps },
      })),
    [store, componentId, propName, owner],
  );
  // Opens the panel with the stored transform (see storedPanelSteps()), and
  // tells whether it is open: the panel of the prop that is open keeps what
  // is being edited, and a transform that the panel cannot show (null) does
  // not open it. Used by openStoredLink() only.
  const openTransform = useCallback(
    (storedSteps: AdapterStep[] | null): boolean => {
      if (isProp(store.getState().panel, componentId, propName)) {
        return true;
      }
      if (!storedSteps) {
        return false;
      }
      openTransformWith(storedSteps);
      return true;
    },
    [store, componentId, propName, openTransformWith],
  );
  const closeTransform = useCallback(
    () =>
      store.update((state) =>
        isProp(state.panel, componentId, propName)
          ? { ...state, panel: null }
          : state,
      ),
    [store, componentId, propName],
  );
  // Opens the field menu, as one that inserts a token at the caret when
  // `inserts` is set (see PropLinkState::menu), or closes it. A menu that is
  // open keeps what it does.
  const setMenuOpen = useCallback(
    (open: boolean, inserts: boolean = false) =>
      store.update((state) => {
        if (open) {
          return isLinker(state.menu, componentId, propName, owner)
            ? state
            : {
                ...state,
                menu: { componentId, propName, linker: owner, inserts },
              };
        }
        return isLinker(state.menu, componentId, propName, linker)
          ? { ...state, menu: null }
          : state;
      }),
    [store, componentId, propName, linker, owner],
  );

  // Opens the panel with the stored transform of a linked prop, as its badge
  // does, or the field menu when the panel cannot show it (null). The pill of
  // a text of one pill opens it the same way (see TokenTextField).
  const openStoredLink = useCallback(
    (storedSteps: AdapterStep[] | null) => {
      if (!openTransform(storedSteps)) {
        setMenuOpen(true);
      }
    },
    [openTransform, setMenuOpen],
  );
  // The element of the prop that takes the focus once it is rendered anew,
  // in place of a request made before.
  const requestFocus = useCallback(
    (target: PropFocusTarget) =>
      store.update((state) => ({
        ...state,
        focus: { componentId, propName, target },
      })),
    [store, componentId, propName],
  );
  // Drops the request of the prop: what would have rendered it anew failed.
  const cancelFocusRequest = useCallback(
    () =>
      store.update((state) =>
        isProp(state.focus, componentId, propName)
          ? { ...state, focus: null }
          : state,
      ),
    [store, componentId, propName],
  );
  // Takes the request of the prop for an element of this kind, once. Called
  // where that element is rendered (anew), in an effect.
  const takeFocusRequest = useCallback(
    <K extends PropFocusTarget['kind']>(
      kind: K,
    ): Extract<PropFocusTarget, { kind: K }> | null => {
      const { focus } = store.getState();
      if (!focus || !isProp(focus, componentId, propName)) {
        return null;
      }
      const { target } = focus;
      if (target.kind !== kind) {
        return null;
      }
      store.update((state) => ({ ...state, focus: null }));
      return target as Extract<PropFocusTarget, { kind: K }>;
    },
    [store, componentId, propName],
  );
  // Gives the focus back to the prop that keeps it, if the focus is lost.
  // Called once the "Add field" button or the input with field tokens of a prop is
  // rendered (anew).
  const restoreKeptFocus = useCallback(() => {
    if (!isProp(store.getState().keepFocus, componentId, propName)) {
      return;
    }
    const give = () => {
      if (!isFocusLost()) {
        return;
      }
      const runs = propTextRuns(propName);
      const element = runs[runs.length - 1] ?? propLinker(propName);
      element?.focus();
      if (element instanceof HTMLInputElement) {
        const end = element.value.length;
        element.setSelectionRange(end, end);
      }
    };
    // At once, so that no key reaches the page meanwhile, and again after a
    // menu or a button gave the focus back.
    give();
    window.setTimeout(give);
  }, [store, componentId, propName]);

  // See PropLinkState::keepFocus. The prop takes the focus at once if it is
  // lost.
  const keepFocus = useCallback(() => {
    store.update((state) => ({
      ...state,
      keepFocus: { componentId, propName },
    }));
    restoreKeptFocus();
  }, [store, componentId, propName, restoreKeptFocus]);

  // The input with field tokens of the prop registers itself while it is
  // rendered: the field menu inserts into it (see TokenInputHandle). Returns
  // the function that removes it.
  const registerTokenInput = useCallback(
    (handle: TokenInputHandle) => {
      const key = tokenInputKey(componentId, propName);
      store.tokenInputs.set(key, handle);
      return () => {
        if (store.tokenInputs.get(key) === handle) {
          store.tokenInputs.delete(key);
        }
      };
    },
    [store, componentId, propName],
  );
  // The input with field tokens of the prop, if one is rendered.
  const tokenInput = useCallback(
    (): TokenInputHandle | undefined =>
      store.tokenInputs.get(tokenInputKey(componentId, propName)),
    [store, componentId, propName],
  );

  return useMemo(
    () => ({
      panel,
      menuOpen,
      menuInserts,
      openTransformWith,
      openStoredLink,
      closeTransform,
      setMenuOpen,
      requestFocus,
      cancelFocusRequest,
      takeFocusRequest,
      keepFocus,
      restoreKeptFocus,
      registerTokenInput,
      tokenInput,
    }),
    [
      panel,
      menuOpen,
      menuInserts,
      openTransformWith,
      openStoredLink,
      closeTransform,
      setMenuOpen,
      requestFocus,
      cancelFocusRequest,
      takeFocusRequest,
      keepFocus,
      restoreKeptFocus,
      registerTokenInput,
      tokenInput,
    ],
  );
};
