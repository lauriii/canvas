<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a value by looking it up in a configured list of case/output pairs.
 *
 * Adapter inputs are a fixed, declared dictionary, so the variable-length
 * table is modeled as twenty optional pairs: `case_1` and `output_1` …
 * `case_20` and `output_20`. The editor UI presents them as case/output rows.
 * - A case is a setting: literal text, compared with the text of the value.
 * - An output mirrors the targeted prop, like `default`: it is an ordinary
 *   prop source of the prop's own shape. The editor writes a literal.
 *
 * The number of a pair is the identity of its row: a row keeps its number
 * when another row is removed, so whatever refers to `output_3` (e.g. a
 * translation) keeps referring to the same case. The numbers in use can have
 * gaps. The pairs are tested in the order of their numbers, and the first
 * matching case wins. Unmatched values yield the `default` input's value.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Mapping'),
  inputs: [
    'value' => [],
    'case_1' => self::CASE_SCHEMA,
    'output_1' => [],
    'case_2' => self::CASE_SCHEMA,
    'output_2' => [],
    'case_3' => self::CASE_SCHEMA,
    'output_3' => [],
    'case_4' => self::CASE_SCHEMA,
    'output_4' => [],
    'case_5' => self::CASE_SCHEMA,
    'output_5' => [],
    'case_6' => self::CASE_SCHEMA,
    'output_6' => [],
    'case_7' => self::CASE_SCHEMA,
    'output_7' => [],
    'case_8' => self::CASE_SCHEMA,
    'output_8' => [],
    'case_9' => self::CASE_SCHEMA,
    'output_9' => [],
    'case_10' => self::CASE_SCHEMA,
    'output_10' => [],
    'case_11' => self::CASE_SCHEMA,
    'output_11' => [],
    'case_12' => self::CASE_SCHEMA,
    'output_12' => [],
    'case_13' => self::CASE_SCHEMA,
    'output_13' => [],
    'case_14' => self::CASE_SCHEMA,
    'output_14' => [],
    'case_15' => self::CASE_SCHEMA,
    'output_15' => [],
    'case_16' => self::CASE_SCHEMA,
    'output_16' => [],
    'case_17' => self::CASE_SCHEMA,
    'output_17' => [],
    'case_18' => self::CASE_SCHEMA,
    'output_18' => [],
    'case_19' => self::CASE_SCHEMA,
    'output_19' => [],
    'case_20' => self::CASE_SCHEMA,
    'output_20' => [],
    'default' => [],
  ],
  // At least one pair is required too: its number is free to choose.
  // @see ::validateConfiguredInputs()
  requiredInputs: ['value'],
  outputMirrorsInputs: self::OUTPUT_INPUTS,
  // Only the output of the matching case, or the default, is evaluated.
  branchInputs: self::OUTPUT_INPUTS,
  // Without a default, an unmatched value yields an empty output.
  requiredInputsWhenOutputRequired: ['default'],
  // An empty looked-up value merely falls back to the default.
  emptyToleratingInputs: ['value'],
  // The cases are settings: no field is offered for them. Nor for the
  // outputs: the editor writes them as literals, in rows without a field
  // picker.
  inputCandidateSchemas: [
    'case_1' => [],
    'output_1' => [],
    'case_2' => [],
    'output_2' => [],
    'case_3' => [],
    'output_3' => [],
    'case_4' => [],
    'output_4' => [],
    'case_5' => [],
    'output_5' => [],
    'case_6' => [],
    'output_6' => [],
    'case_7' => [],
    'output_7' => [],
    'case_8' => [],
    'output_8' => [],
    'case_9' => [],
    'output_9' => [],
    'case_10' => [],
    'output_10' => [],
    'case_11' => [],
    'output_11' => [],
    'case_12' => [],
    'output_12' => [],
    'case_13' => [],
    'output_13' => [],
    'case_14' => [],
    'output_14' => [],
    'case_15' => [],
    'output_15' => [],
    'case_16' => [],
    'output_16' => [],
    'case_17' => [],
    'output_17' => [],
    'case_18' => [],
    'output_18' => [],
    'case_19' => [],
    'output_19' => [],
    'case_20' => [],
    'output_20' => [],
  ],
  // The outputs are read by visitors. The cases are compared: they are the
  // same in every language.
  translatableInputs: self::OUTPUT_INPUTS,
)]
final class MappingAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'mapping';

  /**
   * The number of case/output pairs.
   */
  public const int PAIR_COUNT = 20;

  /**
   * The schema of a case: plain text.
   */
  private const array CASE_SCHEMA = ['type' => 'string'];

  /**
   * The inputs that hold what the mapping outputs.
   */
  private const array OUTPUT_INPUTS = [
    'output_1', 'output_2', 'output_3', 'output_4', 'output_5',
    'output_6', 'output_7', 'output_8', 'output_9', 'output_10',
    'output_11', 'output_12', 'output_13', 'output_14', 'output_15',
    'output_16', 'output_17', 'output_18', 'output_19', 'output_20',
    'default',
  ];

  protected mixed $value = NULL;

  /**
   * The received case texts, keyed by pair number.
   *
   * @var array<int, string|null>
   */
  protected array $cases = [];

  /**
   * The received outputs, keyed by pair number.
   *
   * @var array<int, mixed>
   */
  protected array $outputs = [];

  protected mixed $default = NULL;

  /**
   * {@inheritdoc}
   *
   * An output is named by its case: "Output for “sold_out”".
   */
  public function getInputLabel(string $input, array $static_input_values): TranslatableMarkup {
    $pair_input = self::parsePairInputName($input);
    if ($pair_input !== NULL && $pair_input[0] === 'output' && \is_scalar($static_input_values['case_' . $pair_input[1]] ?? NULL)) {
      return new TranslatableMarkup('Output for “@case”', ['@case' => $static_input_values['case_' . $pair_input[1]]]);
    }
    return parent::getInputLabel($input, $static_input_values);
  }

  public function addInput(string $input, mixed $value): AdapterBase {
    // The pairs are collected into two arrays: their input names are not
    // valid property names per the coding standards.
    $pair_input = self::parsePairInputName($input);
    if ($pair_input === NULL) {
      return parent::addInput($input, $value);
    }
    [$kind, $number] = $pair_input;
    if ($kind === 'output') {
      $this->outputs[$number] = $value;
      return $this;
    }
    $value = static::numberAsText(self::CASE_SCHEMA, $value);
    if ($value !== NULL) {
      $this->validateInputValue($input, self::CASE_SCHEMA, $value);
    }
    $this->cases[$number] = $value;
    return $this;
  }

  /**
   * {@inheritdoc}
   *
   * A case and its output are configured together, a case is a literal, and
   * at least one pair is configured.
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
    $configured = [...\array_keys($static_input_values), ...$other_input_names];
    $has_pair = FALSE;
    for ($number = 1; $number <= self::PAIR_COUNT; $number++) {
      $has_case = \in_array("case_$number", $configured, TRUE);
      $has_output = \in_array("output_$number", $configured, TRUE);
      if ($has_case !== $has_output) {
        $configured_input = $has_case ? "case_$number" : "output_$number";
        $missing_input = $has_case ? "output_$number" : "case_$number";
        throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter requires the `%s` input to be configured.', $configured_input, self::PLUGIN_ID, $missing_input), self::PLUGIN_ID, $configured_input);
      }
      // Only a literal populates a case: the text to compare with.
      if (\in_array("case_$number", $other_input_names, TRUE)) {
        throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter must be a literal value.', "case_$number", self::PLUGIN_ID), self::PLUGIN_ID, "case_$number");
      }
      // The parent validated the type of a value. No value is not a case.
      if ($has_case && $static_input_values["case_$number"] === NULL) {
        throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter must be text.', "case_$number", self::PLUGIN_ID), self::PLUGIN_ID, "case_$number");
      }
      $has_pair = $has_pair || $has_case;
    }
    if (!$has_pair) {
      throw new AdapterInputException(\sprintf('The `%s` adapter requires at least one case with its output (`case_1` and `output_1`) to be configured.', self::PLUGIN_ID), self::PLUGIN_ID);
    }
  }

  public function adapt(): EvaluationResult {
    // A case is text: compare it with the text of the value. A boolean matches
    // the same texts as in Equals: "1" or "true", "0" or "false".
    // @see \Drupal\canvas\Plugin\Adapter\EqualsAdapter::valuesAreEqual()
    $texts = match (TRUE) {
      \is_bool($this->value) => $this->value ? ['1', 'true'] : ['0', 'false'],
      \is_scalar($this->value), $this->value instanceof \Stringable => [(string) $this->value],
      default => [],
    };
    // The first matching case wins, in the order of the pair numbers.
    for ($number = 1; $number <= self::PAIR_COUNT; $number++) {
      $case = $this->cases[$number] ?? NULL;
      if ($case !== NULL && \in_array($case, $texts, TRUE)) {
        return new EvaluationResult($this->outputs[$number] ?? NULL);
      }
    }
    return new EvaluationResult($this->default);
  }

  /**
   * Splits the name of a pair input into its kind and its pair number.
   *
   * @return array{string, int}|null
   *   The kind (`case` or `output`) and the pair number, or NULL when the
   *   input is not one of a pair.
   */
  private static function parsePairInputName(string $input): ?array {
    if (\preg_match('/^(case|output)_([1-9]\d?)$/', $input, $matches) !== 1 || (int) $matches[2] > self::PAIR_COUNT) {
      return NULL;
    }
    return [$matches[1], (int) $matches[2]];
  }

}
