import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import {
  initialState as codeEditorInitialState,
  initializeCodeEditor,
  resetCodeEditor,
  selectCodeComponentProperty,
  setCodeComponentProperty,
  setSavedPropIds,
  setSavedSlotIds,
} from '@/features/code-editor/codeEditorSlice';
import {
  DUPLICATE_PROP_NAME_MESSAGE,
  DUPLICATE_SLOT_NAME_MESSAGE,
  getPropMachineName,
  getPropNameErrors,
  hasMissingListOptions,
} from '@/features/code-editor/utils/utils';
import {
  selectIsInitialized,
  selectNoCodeComponent,
  updateNoCodeComponentProps,
} from '@/features/layout/layoutModelSlice';
import {
  deserializeNoCodeProps,
  deserializeNoCodeSlots,
  getComponentSlotNameError,
  getPropMachineNames,
  getPropNameChanges,
  getPublishedPropNameError,
  getSavableProps,
  getSavedProps,
  getSavedSlotIds,
  isSameNoCodeComponent,
  keepHeldBackProps,
  keepSavedSlotName,
  serializeNoCodeComponent,
} from '@/features/no-code-component/noCodeComponent';
import { usePublishedNoCodeProps } from '@/features/no-code-component/usePublishedNoCodeComponent';

import type { NoCodeComponentDefinition } from '@/features/layout/layoutModelSlice';
import type { SavedProp } from '@/features/no-code-component/noCodeComponent';
import type {
  CodeComponentProp,
  CodeComponentSlot,
} from '@/types/CodeComponent';

// Typing in a prop or slot field saves once the typing pauses, as one undo
// step.
const SYNC_DELAY_MS = 300;

type PendingChange = NoCodeComponentDefinition &
  ReturnType<typeof getPropNameChanges> & {
    editorProps: CodeComponentProp[];
    editorSlots: CodeComponentSlot[];
  };

/**
 * Edits a synced pattern's props and slots with the code editor's props and
 * slots UI.
 *
 * The code editor slice holds the props and slots while the pattern editor
 * shows them: they are loaded into it once the pattern's layout is loaded,
 * and each change is copied back to the layout slice, which saves it with the
 * tree. A change in the layout slice made elsewhere, such as by an undo, is
 * loaded again.
 *
 * Props of the published pattern keep their name, type, and options, like the
 * props of a code component in the library, because instances depend on them.
 * Slots of the published pattern keep their name. They are locked once the
 * published pattern has them, such as right after a publish. A prop that takes
 * the name of a published prop with another shape, or a prop or slot that
 * takes the name of one that the published pattern removed, is not copied
 * until it changes, because the server would reject it.
 *
 * Inputs in the tree that are linked to a prop follow it when it is renamed,
 * and are unlinked when it is removed or its type or options change, in the
 * same undo step.
 *
 * A prop with an error keeps the version last copied, and a slot with an error
 * keeps the name last copied, or they are not copied if they were never
 * copied, while changes to the others are copied. Errors are a name that is
 * taken by another prop or slot, because props and slots are keyed by name, a
 * cleared name, so the prop keeps its links, and a list without options,
 * because instance inputs cannot use it. These held back changes stay when
 * the props and slots are loaded again.
 *
 * @returns Whether the props and slots are loaded into the code editor slice,
 *   a function that copies a pending change to the layout slice right away,
 *   the names that props cannot use, the IDs of props whose name cannot be
 *   cleared, a check of a prop against the published props, whether a prop
 *   has a name error that keeps its changes from being copied, and the name
 *   error of each slot, keyed by slot ID.
 */
const useNoCodeComponentSync = (): {
  isLoaded: boolean;
  flushPendingSync: () => void;
  reservedPropNames: { names: string[]; message: string };
  namedPropIds: ReadonlySet<string>;
  checkPropName: (prop: CodeComponentProp) => string | undefined;
  hasInvalidProps: boolean;
  slotNameErrors: ReadonlyMap<string, string>;
} => {
  const dispatch = useAppDispatch();
  const isInitialized = useAppSelector(selectIsInitialized);
  const definition = useAppSelector(selectNoCodeComponent);
  const editorProps = useAppSelector(selectCodeComponentProperty('props'));
  const editorRequired = useAppSelector(
    selectCodeComponentProperty('required'),
  );
  const editorSlots = useAppSelector(selectCodeComponentProperty('slots'));
  // Without the pattern list, every loaded prop and slot counts as published.
  const {
    isLoading: isPublishedLoading,
    props: publishedProps,
    slotNames: publishedSlotNames,
    retiredNames,
  } = usePublishedNoCodeProps();
  // Props and slots are both inputs of the component, keyed by name, so each
  // shows a name that the other uses as an error while it is typed.
  const reservedPropNames = useMemo(
    () => ({
      names: [...getPropMachineNames(editorSlots).values()],
      message: DUPLICATE_SLOT_NAME_MESSAGE,
    }),
    [editorSlots],
  );
  const reservedSlotNames = useMemo(
    () => ({
      names: [...getPropMachineNames(editorProps).values()],
      message: DUPLICATE_PROP_NAME_MESSAGE,
    }),
    [editorProps],
  );
  const retiredPropNames = retiredNames?.props;
  const retiredSlotNames = retiredNames?.slots;
  const checkPropName = useCallback(
    (prop: CodeComponentProp) =>
      getPublishedPropNameError(prop, publishedProps, retiredPropNames),
    [publishedProps, retiredPropNames],
  );
  const checkSlotName = useCallback(
    (slot: CodeComponentSlot) =>
      getComponentSlotNameError(slot, retiredSlotNames),
    [retiredSlotNames],
  );

  const [isLoaded, setIsLoaded] = useState(false);
  // The props and slots last copied in either direction, in the server format.
  const lastSyncedRef = useRef<NoCodeComponentDefinition | undefined>(
    undefined,
  );
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The change waiting for the typing to pause.
  const pendingRef = useRef<PendingChange | null>(null);
  // The machine name of each prop last copied in either direction, keyed by
  // prop ID, to tell a renamed prop from a removed one.
  const syncedNamesRef = useRef(new Map<string, string>());
  // The IDs of the props in syncedNamesRef, for the props UI.
  const [namedPropIds, setNamedPropIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // The IDs of the slots last copied in either direction, whose name cannot
  // be cleared.
  const [namedSlotIds, setNamedSlotIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // The props and slots last copied in either direction, keyed by ID, so one
  // with an error keeps that version. Those that cannot be saved, such as a
  // new prop without a name, are left out.
  const syncedPropsRef = useRef(new Map<string, CodeComponentProp>());
  const syncedSlotsRef = useRef(new Map<string, CodeComponentSlot>());
  const setSynced = useCallback(
    (
      synced: NoCodeComponentDefinition,
      props: CodeComponentProp[],
      slots: CodeComponentSlot[],
      names = getPropMachineNames(props),
    ) => {
      lastSyncedRef.current = synced;
      syncedPropsRef.current = new Map(
        props
          .filter((prop) => getPropMachineName(prop.name))
          .map((prop) => [prop.id, prop]),
      );
      syncedNamesRef.current = names;
      setNamedPropIds(new Set(names.keys()));
      syncedSlotsRef.current = new Map(
        slots
          .filter((slot) => getPropMachineName(slot.name) && slot.target)
          .map((slot) => [slot.id, slot]),
      );
      setNamedSlotIds(new Set(getPropMachineNames(slots).keys()));
    },
    [],
  );
  // The props with an error in the props UI, and whether one has a name
  // error. A list without options is held back too, but the props UI reports
  // it next to the options only once they are left, so it is not counted.
  const { invalidPropIds, hasNameErrors } = useMemo(() => {
    const ids = new Set(
      getPropNameErrors(
        editorProps,
        reservedPropNames,
        namedPropIds,
        checkPropName,
      ).keys(),
    );
    const hasNameErrors = ids.size > 0;
    editorProps
      .filter((prop) => prop.name && hasMissingListOptions(prop))
      .forEach((prop) => ids.add(prop.id));
    return { invalidPropIds: ids, hasNameErrors };
  }, [editorProps, reservedPropNames, namedPropIds, checkPropName]);
  const slotNameErrors = useMemo(
    () =>
      getPropNameErrors(
        editorSlots,
        reservedSlotNames,
        namedSlotIds,
        checkSlotName,
        DUPLICATE_SLOT_NAME_MESSAGE,
      ),
    [editorSlots, reservedSlotNames, namedSlotIds, checkSlotName],
  );
  const editorPropsRef = useRef(editorProps);
  editorPropsRef.current = editorProps;
  const editorSlotsRef = useRef(editorSlots);
  editorSlotsRef.current = editorSlots;
  const editorRequiredRef = useRef(editorRequired);
  editorRequiredRef.current = editorRequired;
  // The IDs of the props and slots last held back.
  const heldBackPropIdsRef = useRef<ReadonlySet<string>>(new Set());
  const heldBackSlotIdsRef = useRef<ReadonlySet<string>>(new Set());
  // The props whose name and type are locked, keyed by machine name, so a
  // locked prop that is loaded again, such as by an undo, stays locked.
  const savedPropsRef = useRef(new Map<string, SavedProp>());

  const cancelPendingSync = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    pendingRef.current = null;
  }, []);

  const flushPendingSync = useCallback(() => {
    const pending = pendingRef.current;
    cancelPendingSync();
    if (pending) {
      const {
        props,
        required,
        slots,
        renamed,
        removed,
        names,
        editorProps,
        editorSlots,
      } = pending;
      setSynced({ props, required, slots }, editorProps, editorSlots, names);
      dispatch(
        updateNoCodeComponentProps({
          props,
          required,
          slots,
          renamed,
          removed,
        }),
      );
    }
  }, [dispatch, cancelPendingSync, setSynced]);

  // Load the props and slots once the pattern's layout is loaded. Loading
  // another pattern sets isInitialized to FALSE first, so they load again.
  useEffect(() => {
    if (!isInitialized || !definition) {
      // The layout slice no longer holds this pattern, so a pending change
      // cannot be saved anymore.
      cancelPendingSync();
      setIsLoaded(false);
      return;
    }
    if (isLoaded || isPublishedLoading) {
      return;
    }
    const { props, required } = deserializeNoCodeProps(definition);
    const slots = deserializeNoCodeSlots(definition.slots);
    savedPropsRef.current = getSavedProps(props, publishedProps);
    dispatch(
      initializeCodeEditor({
        codeComponent: {
          ...codeEditorInitialState.codeComponent,
          // Locks the name and type of saved props, and the name of saved
          // slots.
          status: true,
          props,
          required,
          slots,
        },
        globalAssetLibrary: codeEditorInitialState.globalAssetLibrary,
        brandKit: codeEditorInitialState.brandKit,
        savedPropIds: Array.from(
          savedPropsRef.current.values(),
          ({ id }) => id,
        ),
        savedSlotIds: getSavedSlotIds(slots, publishedSlotNames),
      }),
    );
    setSynced(serializeNoCodeComponent(props, required, slots), props, slots);
    setIsLoaded(true);
  }, [
    dispatch,
    isInitialized,
    definition,
    isLoaded,
    isPublishedLoading,
    publishedProps,
    publishedSlotNames,
    cancelPendingSync,
    setSynced,
  ]);

  // Lock the props and slots that the published pattern has, such as after a
  // publish.
  useEffect(() => {
    if (!isLoaded) {
      return;
    }
    savedPropsRef.current = getSavedProps(
      editorPropsRef.current,
      publishedProps,
      savedPropsRef.current,
    );
    dispatch(
      setSavedPropIds(
        Array.from(savedPropsRef.current.values(), ({ id }) => id),
      ),
    );
    dispatch(
      setSavedSlotIds(
        getSavedSlotIds(editorSlotsRef.current, publishedSlotNames),
      ),
    );
  }, [dispatch, isLoaded, publishedProps, publishedSlotNames]);

  // Copy changes made with the props and slots UI to the layout slice.
  useEffect(() => {
    if (!isLoaded) {
      return;
    }
    cancelPendingSync();
    const { props, heldBackIds } = getSavableProps(
      editorProps,
      invalidPropIds,
      syncedPropsRef.current,
    );
    const { props: slots, heldBackIds: heldBackSlotIds } = getSavableProps(
      editorSlots,
      new Set(slotNameErrors.keys()),
      syncedSlotsRef.current,
      keepSavedSlotName,
    );
    heldBackPropIdsRef.current = heldBackIds;
    heldBackSlotIdsRef.current = heldBackSlotIds;
    // A held back prop keeps whether it was required, too.
    const requiredIds = [
      ...editorRequired.filter((id) => !heldBackIds.has(id)),
      ...props
        .filter(
          (prop) =>
            heldBackIds.has(prop.id) &&
            lastSyncedRef.current?.required.includes(
              getPropMachineName(prop.name),
            ),
        )
        .map((prop) => prop.id),
    ];
    const next = serializeNoCodeComponent(props, requiredIds, slots);
    const changes = getPropNameChanges(
      syncedNamesRef.current,
      props,
      lastSyncedRef.current?.props,
    );
    if (
      isSameNoCodeComponent(next, lastSyncedRef.current) &&
      !Object.keys(changes.renamed).length &&
      !changes.removed.length
    ) {
      return;
    }
    pendingRef.current = {
      ...next,
      ...changes,
      editorProps: props,
      editorSlots: slots,
    };
    timeoutRef.current = setTimeout(flushPendingSync, SYNC_DELAY_MS);
  }, [
    isLoaded,
    editorProps,
    editorRequired,
    editorSlots,
    invalidPropIds,
    slotNameErrors,
    cancelPendingSync,
    flushPendingSync,
  ]);

  // Load props and slots changed in the layout slice elsewhere, such as by an
  // undo.
  useEffect(() => {
    if (!isLoaded || !definition) {
      return;
    }
    if (isSameNoCodeComponent(definition, lastSyncedRef.current)) {
      return;
    }
    cancelPendingSync();
    const syncedProps = syncedPropsRef.current;
    const syncedSlots = syncedSlotsRef.current;
    // Props and slots keep their IDs by the names last copied, which held
    // back ones do not show.
    const loaded = deserializeNoCodeProps(
      definition,
      [...syncedProps.values()],
      savedPropsRef.current,
    );
    const loadedSlots = deserializeNoCodeSlots(definition.slots, [
      ...syncedSlots.values(),
    ]);
    setSynced(
      serializeNoCodeComponent(loaded.props, loaded.required, loadedSlots),
      loaded.props,
      loadedSlots,
    );
    const heldBackPropIds = heldBackPropIdsRef.current;
    const props = keepHeldBackProps(
      loaded.props,
      editorPropsRef.current,
      heldBackPropIds,
      syncedProps,
    );
    // A held back prop keeps whether it is required in the props UI, too.
    const required = [
      ...loaded.required.filter((id) => !heldBackPropIds.has(id)),
      ...editorRequiredRef.current.filter(
        (id) => heldBackPropIds.has(id) && props.some((prop) => prop.id === id),
      ),
    ];
    const slots = keepHeldBackProps(
      loadedSlots,
      editorSlotsRef.current,
      heldBackSlotIdsRef.current,
      syncedSlots,
      (loadedSlot, editedSlot) => ({ ...loadedSlot, name: editedSlot.name }),
    );
    dispatch(
      setCodeComponentProperty(['props', props, { needsAutoSave: false }]),
    );
    dispatch(
      setCodeComponentProperty([
        'required',
        required,
        { needsAutoSave: false },
      ]),
    );
    dispatch(
      setCodeComponentProperty(['slots', slots, { needsAutoSave: false }]),
    );
    // A published slot that comes back, such as by an undo, is locked again.
    dispatch(setSavedSlotIds(getSavedSlotIds(slots, publishedSlotNames)));
  }, [
    dispatch,
    isLoaded,
    definition,
    publishedSlotNames,
    cancelPendingSync,
    setSynced,
  ]);

  // Save a pending change, and leave the code editor slice as the code editor
  // expects to find it.
  useEffect(
    () => () => {
      flushPendingSync();
      dispatch(resetCodeEditor());
    },
    [dispatch, flushPendingSync],
  );

  return {
    isLoaded,
    flushPendingSync,
    reservedPropNames,
    namedPropIds,
    checkPropName,
    hasInvalidProps: hasNameErrors,
    slotNameErrors,
  };
};

export default useNoCodeComponentSync;
