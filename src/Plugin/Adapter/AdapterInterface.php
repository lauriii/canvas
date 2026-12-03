<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Plugin\PluginInspectionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * @internal
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
interface AdapterInterface extends PluginInspectionInterface {

  /**
   * Receives the evaluated value of an input.
   *
   * @param string $input
   *   The input name.
   * @param mixed $value
   *   The evaluated value.
   *
   * @return self
   *
   * @throws \LogicException
   *   When the adapter cannot use the value. Throw an
   *   \Drupal\canvas\Exception\AdapterInputException to say which input
   *   it is: any other \LogicException is reported for the input given here.
   */
  public function addInput(string $input, mixed $value): self;

  /**
   * Computes the output from the received inputs.
   *
   * @return \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult
   *
   * @throws \LogicException
   *   When the adapter cannot compute an output from its inputs. Throw an
   *   \Drupal\canvas\Exception\AdapterInputException to say which input
   *   it is about: any other \LogicException is reported for the adapter as
   *   a whole.
   */
  public function adapt(): EvaluationResult;

  /**
   * @param JsonSchema $schema
   *
   * @return bool
   */
  public function matchesOutputSchema(array $schema): bool;

  /**
   * @return array<string, JsonSchema>
   */
  public function getInputs(): array;

  /**
   * @param string $input
   *
   * @return bool
   */
  public function inputIsRequired(string $input): bool;

  /**
   * @param string $input
   *
   * @return JsonSchema
   */
  public function getInputSchema(string $input): array;

  /**
   * The names of the inputs whose shape mirrors this adapter's output shape.
   *
   * Empty for adapters with a statically declared output schema. Non-empty
   * for parametric adapters, which match any target prop shape.
   *
   * @return array<string>
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function getOutputMirroringInputs(): array;

  /**
   * The names of the inputs that are evaluated only when they are output.
   *
   * ::adapt() does not read the value of such an input: it outputs the value
   * of at most one of them, as it is. Until that input is evaluated, the
   * adapter holds a placeholder for it.
   *
   * @return array<string>
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   * @see \Drupal\canvas\Plugin\Adapter\DeferredInput
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
   */
  public function getBranchInputs(): array;

  /**
   * Inputs that must additionally be configured for required target props.
   *
   * @return array<string>
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function getRequiredInputsWhenOutputRequired(): array;

  /**
   * Whether an empty value for the given input leaves the output non-empty.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function inputToleratesEmpty(string $input): bool;

  /**
   * Whether literal input values only decorate the other inputs.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function literalsOnlyDecorate(): bool;

  /**
   * Gets the shapes of the fields to offer for the given input, if overridden.
   *
   * @return list<JsonSchema>|null
   *   NULL when the fields to offer follow from the input's own schema. A list
   *   of shapes otherwise: the fields matching any of them are offered. An
   *   empty list means the input is a setting: no field is offered, only a
   *   literal value populates it.
   *
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
   */
  public function getInputCandidateSchemas(string $input): ?array;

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
   * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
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

}
