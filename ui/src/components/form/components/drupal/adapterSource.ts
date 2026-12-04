/**
 * Types and pure serialization logic for component prop adapters (no-code
 * value transforms).
 *
 * This file is the entry point of that logic. The code is split by domain
 * into the modules of adapters/model/ (types, catalog, suggestions, literals, slots,
 * mapping, combine, chain, steps, values, fieldMenu, condition,
 * previewErrors, textTokens), and each of them is re-exported here. None of
 * them depends on React or on the editor's state.
 *
 * The adapter configuration panel edits an ordered list of steps. Each step
 * wraps the previous one when serialized: one input of step N holds step
 * N-1's serialized source, and the last step is the outermost object. That
 * input is the chain link of step N. By default it is the primary input (the
 * first `required` input in declaration order); the author can move it to an
 * input that mirrors the output (`then`, `else`, `default`), and the primary
 * input is then bound like any other input.
 *
 * The chain link rule
 * -------------------
 * A stored source is a tree, and it does not say which nested transform of a
 * transform is "the previous step". The editor reads it by one rule, and only
 * writes what that rule reads back the same way, so a transform reopens as it
 * was built:
 *
 * 1. Only some inputs can hold the previous step: the primary input and the
 *    inputs that mirror the output, except the outputs of a Mapping (its rows
 *    hold literals). For Compose text: the text inputs. See chainInputNames().
 * 2. The previous step of a transform is the nested transform in the FIRST of
 *    those inputs that holds one: the primary input before the inputs that
 *    mirror the output, those in the order in which the adapter declares
 *    them, and the text inputs of Compose text in the order of their numbers.
 *    Nothing else is looked at: not the kind of the nested transform, and not
 *    whether the editor can show it. See chainLinkInputName().
 * 3. Every other nested transform of the same transform belongs to that
 *    step. It is never read as a step of the list. The panel keeps it as it
 *    is stored and shows it read-only ("Currently bound value", a pill).
 * 4. The list ends where the previous step is a transform that the panel
 *    cannot show (no suggestion for its adapter, a Compose text without a
 *    literal pattern): that one is kept as it is too.
 *
 * What the editor writes therefore never has a nested transform in an input
 * that the rule reads before the chain link: see chainInputBlockedBy() and,
 * for the numbers of the pills of Compose text, combinePartsToInputs(). Code
 * that lets an author put a second transform into a step must keep to this.
 *
 * A transform in a branch
 * -----------------------
 * A step can hold transforms of its own next to the previous step: one in
 * each branch (`then`, `else`, `default`) that the rule reads after an input
 * that holds a transform. The first transform the rule finds is the previous
 * step, so a transform in a branch is never the first one: see
 * canHoldNestedTransform(). It is a single transform that is edited in place
 * (`SlotBinding.nested`), not a list of steps, and it holds no transform that
 * the panel edits. A stored transform that is nested deeper, or in any other
 * input, is kept as it is stored and shown read-only.
 *
 * A transform pill
 * ----------------
 * A Compose text step has no branch: its text inputs hold pills. Next to the
 * pill of the previous step it can hold transform pills (`CombinePart` of the
 * kind `transform`): each is a single transform that is edited in place, by
 * the rules of a transform in a branch, and its output is placed in the text.
 * The chain link rule reads the nested transform in the text input with the
 * lowest number as the previous step. So only a step that has a previous
 * step holds transform pills, and the pill of the previous step is written
 * with a lower number than every one of them: see combineCanHoldTransformPills()
 * and combinePartsToInputs(). In a first step, and in a Compose text that is
 * itself the transform of a branch or of a pill, a stored transform in a text
 * input is kept as it is stored (a pill named "Field").
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester
 */

export * from './adapters/model/types';
export * from './adapters/model/catalog';
export * from './adapters/model/suggestions';
export * from './adapters/model/literals';
export * from './adapters/model/pluralForms';
export * from './adapters/model/slots';
export * from './adapters/model/mapping';
export * from './adapters/model/combine';
export * from './adapters/model/chain';
export * from './adapters/model/steps';
export * from './adapters/model/values';
export * from './adapters/model/fieldMenu';
export * from './adapters/model/condition';
export * from './adapters/model/previewErrors';
export * from './adapters/model/textTokens';
