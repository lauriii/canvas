/**
 * The suggestions of the server: expanding the pooled response, telling
 * an adapted source, and the labels and menu tree of field candidates.
 */

import type { AdaptedPropSource } from '@/features/layout/layoutModelSlice';
import type {
  AdapterInputSlot,
  PooledAdapterInputSlot,
  PooledRepeatedInputSlots,
  PropSourceSuggestions,
  PropSuggestion,
  SlotCandidate,
} from './types';

export const ADAPTER_SOURCE_TYPE_PREFIX = 'adapter:';

// The slots that the server describes once for input slots that repeat: the
// slots of each repetition, named by counting up the number their names end
// in. A slot whose name has no number cannot repeat: it is listed once.
const expandRepeatedInputSlots = (
  item: PooledAdapterInputSlot | PooledRepeatedInputSlots,
): PooledAdapterInputSlot[] => {
  if (!('repeat' in item)) {
    return [item];
  }
  const slots: PooledAdapterInputSlot[] = [];
  for (let step = 0; step < item.repeat; step++) {
    item.inputs.forEach((slot) => {
      const numbered = /^(.*?)(\d+)$/.exec(slot.name);
      if (numbered) {
        slots.push({
          ...slot,
          name: `${numbered[1]}${Number(numbered[2]) + step}`,
        });
      } else if (step === 0) {
        slots.push(slot);
      }
    });
  }
  return slots;
};

// Expands the suggestions for one prop from the form in which the server
// sends them into the form the editor uses: every input slot of an adapter
// is listed, also the ones the server describes once because they repeat,
// and gets the candidates of the candidate set and the literal template it
// refers to. This is the only place that reads the server's form.
//
// A slot holds every candidate of its candidate set, also when it only offers
// the ones that are never empty (`requiredCandidatesOnly`): which of them it
// offers is decided where the chain is known (see offeredCandidates).
//
// The slots that refer to the same candidate set share one array, and a
// candidate is the same object wherever it is listed. A reference that the
// response does not hold is left out: the slot then offers fewer fields or
// none, or no literal.
export const expandPropSuggestions = (
  suggestions: PropSourceSuggestions | undefined,
  propName: string,
): PropSuggestion[] => {
  if (!suggestions) {
    return [];
  }
  const candidates = new Map<string, SlotCandidate>();
  const candidateOfId = (id: string): SlotCandidate | undefined => {
    if (!candidates.has(id) && suggestions.candidates?.[id]) {
      candidates.set(id, { id, ...suggestions.candidates[id] });
    }
    return candidates.get(id);
  };
  const candidateSets = new Map<string, SlotCandidate[]>();
  const candidatesOfSet = (setId: string | null): SlotCandidate[] => {
    if (setId === null) {
      return [];
    }
    let set = candidateSets.get(setId);
    if (!set) {
      set = (suggestions.candidateSets?.[setId] ?? [])
        .map(candidateOfId)
        .filter(
          (candidate): candidate is SlotCandidate => candidate !== undefined,
        );
      candidateSets.set(setId, set);
    }
    return set;
  };
  return (suggestions.props?.[propName] ?? []).map((suggestion) => {
    const { adapter, ...rest } = suggestion;
    if (!adapter) {
      return rest as PropSuggestion;
    }
    return {
      ...rest,
      adapter: {
        id: adapter.id,
        inputs: adapter.inputs
          .flatMap(expandRepeatedInputSlots)
          .map((slot): AdapterInputSlot => {
            const template =
              slot.static === null
                ? undefined
                : suggestions.staticTemplates?.[slot.static];
            return {
              ...slot,
              candidates: candidatesOfSet(slot.candidates),
              static: template?.source ?? null,
              staticTextProperty: template?.textProperty ?? null,
            };
          }),
      },
    } as PropSuggestion;
  });
};

export const isAdaptedSource = (
  source: unknown,
): source is AdaptedPropSource => {
  if (!source || typeof source !== 'object') {
    return false;
  }
  const candidate = source as Partial<AdaptedPropSource>;
  return (
    typeof candidate.sourceType === 'string' &&
    candidate.sourceType.startsWith(ADAPTER_SOURCE_TYPE_PREFIX) &&
    typeof candidate.adapterInputs === 'object' &&
    candidate.adapterInputs !== null
  );
};

// Turns an enum value into a display label, e.g. "starts_with" → "Starts
// with". Capitals are kept as they are: a value can be a name ("YouTube").
export const humanizeEnumValue = (value: string): string => {
  const spaced = value.replace(/_+/g, ' ').trim();
  if (spaced === '') {
    return value;
  }
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// Turns an input machine name into a display label, e.g. "text_1" → "Text 1"
// and "imageStyle" → "Image style". Only a capital that starts a lowercase
// word is split off, so acronyms stay intact.
export const humanizeInputName = (name: string): string =>
  humanizeEnumValue(
    name.replace(
      /([a-z])([A-Z])(?=[a-z])/g,
      (_, a, b) => `${a} ${b.toLowerCase()}`,
    ),
  );

// The backend suggester joins the segments of a candidate's hierarchical
// label with this exact separator (space, arrow, space), e.g.
// "Image → Alternative text".
// @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::enrichSuggestion()
export const CANDIDATE_LABEL_SEPARATOR = ' → ';

// One node of the field-candidate menu tree. A node can be a selectable leaf
// (has `candidate`), a submenu (has `children`), or both (a field that is
// itself selectable and also has nested fields beneath it). The tree is built
// of field candidates, or of the entries of the prop-link menu.
export interface CandidateTreeNode<
  T extends { label: string } = SlotCandidate,
> {
  label: string;
  candidate?: T;
  children?: CandidateTreeNode<T>[];
}

// Builds a nested menu tree from flat candidates by splitting each candidate's
// label on the path separator. Candidates that share a path prefix merge into
// the same submenus rather than repeating the prefix.
export const buildCandidateTree = <T extends { label: string } = SlotCandidate>(
  candidates: T[],
): CandidateTreeNode<T>[] => {
  const roots: CandidateTreeNode<T>[] = [];
  candidates.forEach((candidate) => {
    const segments = candidate.label.split(CANDIDATE_LABEL_SEPARATOR);
    let level = roots;
    segments.forEach((segment, index) => {
      let node = level.find((existing) => existing.label === segment);
      if (!node) {
        node = { label: segment };
        level.push(node);
      }
      if (index === segments.length - 1) {
        node.candidate = candidate;
      } else {
        if (!node.children) {
          node.children = [];
        }
        level = node.children;
      }
    });
  });
  return roots;
};

// The last path segment of a candidate's label, used as the compact trigger
// text while the full path is shown as the trigger's tooltip.
export const candidateShortLabel = (label: string): string => {
  const segments = label.split(CANDIDATE_LABEL_SEPARATOR);
  return segments[segments.length - 1];
};

// Whether the value of a field candidate can be empty. The server says of
// every candidate whether its value is never empty (`required`); a candidate
// it says nothing about counts as one that can be empty.
export const candidateCanBeEmpty = (candidate: SlotCandidate): boolean =>
  candidate.required !== true;
