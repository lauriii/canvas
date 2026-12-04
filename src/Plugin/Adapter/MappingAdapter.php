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
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Mapping'),
  inputs: [
    // An empty looked-up value merely falls back to the default.
    'value' => new AdapterInput(label: new TranslatableMarkup('Value'), required: TRUE, toleratesEmpty: TRUE),
    // At least one pair is required too: its number is free to choose. A case
    // is a setting: text to compare with, the same in every language. An
    // output is a branch: only the output of the matching case is evaluated.
    // It is a setting too: the editor writes it as a literal, in a row
    // without a field picker. Its text is read by visitors.
    // @see ::validateConfiguredInputs()
    'case_1' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_1' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_2' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_2' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_3' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_3' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_4' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_4' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_5' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_5' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_6' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_6' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_7' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_7' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_8' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_8' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_9' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_9' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_10' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_10' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_11' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_11' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_12' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_12' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_13' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_13' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_14' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_14' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_15' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_15' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_16' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_16' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_17' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_17' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_18' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_18' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_19' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_19' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    'case_20' => new AdapterInput(schema: self::CASE_SCHEMA, setting: TRUE),
    'output_20' => new AdapterInput(mirrorsOutput: TRUE, branch: TRUE, setting: TRUE, translatable: TRUE),
    // Only evaluated when no case matches. Without a default, an unmatched
    // value yields an empty output.
    'default' => new AdapterInput(
      label: new TranslatableMarkup('Default'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  // The field menu of a prop with allowed values lists a list field and a
  // checkbox with it.
  fieldConversion: new FieldConversion(
    forProp: FieldConversion::PROP_LIST,
    fields: FieldConversion::FIELDS_CHOICES,
    prefersKeys: TRUE,
    opensPanel: TRUE,
    weight: -10,
  ),
  // The panel shows the pairs as rows of a case and an output.
  editor: 'pairs',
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

  public function adapt(array $inputs): EvaluationResult {
    // A case is text: compare it with the text of the value. A boolean matches
    // the same texts as in Equals: "1" or "true", "0" or "false".
    // @see \Drupal\canvas\Plugin\Adapter\EqualsAdapter::valuesAreEqual()
    $value = $inputs['value'] ?? NULL;
    $texts = match (TRUE) {
      \is_bool($value) => $value ? ['1', 'true'] : ['0', 'false'],
      \is_scalar($value), $value instanceof \Stringable => [(string) $value],
      default => [],
    };
    // The first matching case wins, in the order of the pair numbers.
    for ($number = 1; $number <= self::PAIR_COUNT; $number++) {
      $case = $inputs["case_$number"] ?? NULL;
      if ($case !== NULL && \in_array($case, $texts, TRUE)) {
        return new EvaluationResult($inputs["output_$number"] ?? NULL);
      }
    }
    return new EvaluationResult($inputs['default'] ?? NULL);
  }

  /**
   * {@inheritdoc}
   *
   * A case goes with its output: a row without its output means nothing.
   */
  public function onInputDependencyRemoval(array $input_names, array $configured_input_names, bool $output_required): ?array {
    $removed = parent::onInputDependencyRemoval($input_names, $configured_input_names, $output_required);
    if ($removed === NULL) {
      return NULL;
    }
    foreach ($removed as $input_name) {
      [$kind, $number] = self::parsePairInputName($input_name) ?? [NULL, NULL];
      if ($kind === 'output' && \in_array("case_$number", $configured_input_names, TRUE)) {
        $removed[] = "case_$number";
      }
    }
    return \array_values(\array_unique($removed));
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
