<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Plugin\PluginInspectionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * What Canvas calls on an adapter.
 *
 * Canvas, not another module, calls these methods: it offers, evaluates,
 * validates and describes the adapters. Implement this interface by
 * extending \Drupal\canvas\Plugin\Adapter\AdapterBase: a method can be
 * added to this interface in a minor release, with its implementation in the
 * base class.
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterBase
 *
 * @api
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
interface AdapterInterface extends PluginInspectionInterface {

  /**
   * Checks and converts the evaluated value of an input.
   *
   * Does not keep the value: ::adapt() receives what this returns. An
   * instance can therefore evaluate any number of prop sources.
   *
   * @param string $input
   *   The input name.
   * @param mixed $value
   *   The evaluated value. NULL when the input has no value (e.g. an empty
   *   optional field).
   *
   * @return mixed
   *   The value that ::adapt() receives for the input: e.g. a number for a
   *   numeric text.
   *
   * @throws \LogicException
   *   When the adapter cannot use the value. Throw an
   *   \Drupal\canvas\Exception\AdapterInputException to say which input
   *   it is: any other \LogicException is reported for the input given here.
   */
  public function processInput(string $input, mixed $value): mixed;

  /**
   * Computes the output from the values of the inputs.
   *
   * Pure: the output depends only on the given values (and on services, e.g.
   * the current time), never on an earlier call. An instance can therefore
   * be reused.
   *
   * @param array<string, mixed> $inputs
   *   The value of every declared input, keyed by input name, as
   *   ::processInput() returned it: NULL when the input is not configured or
   *   has no value. A configured branch input holds a
   *   \Drupal\canvas\Plugin\Adapter\DeferredInput, which the adapter
   *   must not read.
   *
   * @return \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult
   *
   * @throws \LogicException
   *   When the adapter cannot compute an output from its inputs. Throw an
   *   \Drupal\canvas\Exception\AdapterInputException to say which input
   *   it is about: any other \LogicException is reported for the adapter as
   *   a whole.
   */
  public function adapt(array $inputs): EvaluationResult;

  /**
   * @param JsonSchema $schema
   *
   * @return bool
   */
  public function matchesOutputSchema(array $schema): bool;

  /**
   * Gets the declarations of the inputs.
   *
   * @return array<string, \Drupal\canvas\Plugin\Adapter\AdapterInput>
   *   Keyed by input name, in the declared order.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function getInputs(): array;

  /**
   * Gets the schema of an input, with its references resolved.
   *
   * @param string $input
   *
   * @return JsonSchema
   *   The resolved schema, or `[]` for an input of any shape.
   */
  public function getInputSchema(string $input): array;

  /**
   * Whether literal input values only decorate the other inputs.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function literalsOnlyDecorate(): bool;

  /**
   * Gets the inputs whose literal value is translatable, as configured.
   *
   * @param array<string, mixed> $static_input_values
   *   The stored values of the inputs populated by static prop sources, keyed
   *   by input name.
   *
   * @return list<string>
   *   The names of the inputs declared translatable, without those whose
   *   configured literal holds nothing to translate.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$translatable
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   */
  public function getTranslatableInputs(array $static_input_values): array;

  /**
   * Gets the label of an input, for a translator or an author.
   *
   * @param string $input
   *   The input name.
   * @param array<string, mixed> $static_input_values
   *   The stored values of the inputs populated by static prop sources, keyed
   *   by input name: a label can name another input's literal (e.g. the case
   *   of a mapping output).
   *
   * @return \Drupal\Core\StringTranslation\TranslatableMarkup
   *   The label.
   */
  public function getInputLabel(string $input, array $static_input_values): TranslatableMarkup;

  /**
   * Validates how the inputs are configured, before any value is evaluated.
   *
   * For rules that must hold for every host entity, which evaluating one
   * entity cannot prove: e.g. a literal that must be safe whatever the other
   * inputs evaluate to, or an input that only a literal may populate. The
   * literal value of a setting must match the schema of its input.
   *
   * @param array<string, mixed> $static_input_values
   *   The stored values of the inputs populated by static prop sources, keyed
   *   by input name.
   * @param list<string> $other_input_names
   *   The names of the inputs populated by any other prop source: their
   *   values are known only at evaluation time.
   *
   * @throws \LogicException
   *   When the configuration can never be accepted. Throw an
   *   \Drupal\canvas\Exception\AdapterInputException to say which input
   *   it is about: any other \LogicException is reported for the adapter as
   *   a whole.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::parse()
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void;

  /**
   * Calculates the dependencies implied by literal input values.
   *
   * A literal that names something else (e.g. a date format ID) is a
   * dependency its static prop source cannot report: only the adapter knows
   * what the value refers to.
   *
   * @param array<string, mixed> $static_input_values
   *   The stored values of the inputs populated by static prop sources, keyed
   *   by input name. Inputs populated by any other prop source are absent:
   *   their values are known only at evaluation time.
   *
   * @return array<string, string[]>
   *   Dependencies, in the structure config entities use.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::calculateDependencies()
   */
  public function calculateInputDependencies(array $static_input_values): array;

  /**
   * Gets the inputs to remove when what some inputs depend on is removed.
   *
   * When a field is deleted, a module uninstalled or a date format deleted,
   * the inputs whose prop source (or literal, see
   * ::calculateInputDependencies()) depends on it cannot stay. The transform
   * keeps its other inputs when it can do without these. Otherwise it goes as
   * a whole, and what holds it reacts in turn: a prop gets the default value
   * of its component, the input of another transform cannot stay either.
   *
   * A branch that the transform cannot do without is not passed here when
   * the targeted prop has a default value: the branch outputs that value
   * instead.
   *
   * @param list<string> $input_names
   *   The configured inputs that cannot stay.
   * @param list<string> $configured_input_names
   *   All configured inputs, including those.
   * @param bool $output_required
   *   Whether the output must have a value: the targeted prop is required,
   *   or the input of another transform that must have a value.
   *
   * @return list<string>|null
   *   The inputs to remove: $input_names, plus any other configured input
   *   that means nothing without them (e.g. the case of a Mapping output).
   *   NULL when the transform cannot do without them: it goes as a whole.
   *   The transform without the returned inputs must still be valid, or it
   *   goes as a whole too.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::onDependencyRemoval()
   */
  public function onInputDependencyRemoval(array $input_names, array $configured_input_names, bool $output_required): ?array;

}
