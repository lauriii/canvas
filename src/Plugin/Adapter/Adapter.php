<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Component\Plugin\Attribute\Plugin;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Defines an Adapter attribute object.
 *
 * A module provides an adapter as a class in its `Plugin\Adapter` namespace
 * that extends \Drupal\canvas\Plugin\Adapter\AdapterBase and has this
 * attribute. Pass its arguments by name: their names are API, their order is
 * not.
 * Part of the adapter API (see "The adapter API" in docs/prop-adapters.md).
 *
 * Plugin Namespace: Plugin\Adapter
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface
 * @see \Drupal\canvas\Plugin\AdapterManager
 * @see hook_canvas_adapter_manager_info_alter()
 * @see plugin_api
 *
 * @api
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
#[\Attribute(\Attribute::TARGET_CLASS)]
class Adapter extends Plugin {

  /**
   * @param string $id
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup $label
   * @param array<string, \Drupal\canvas\Plugin\Adapter\AdapterInput> $inputs
   *   The named inputs this adapter accepts, each with its declaration. The
   *   names and their order are stored API: an input name is a key of the
   *   stored prop source, and the first required input is the primary input.
   * @param JsonSchema $output
   *   The declared output schema. Empty for a parametric adapter: one that
   *   declares inputs that mirror the output instead. Exactly one of the two
   *   must be declared.
   * @param bool $literalsOnlyDecorate
   *   Whether literal input values only decorate the other inputs: when every
   *   input that is populated by something other than a literal (a field, a
   *   nested adapter) is empty, the output is empty too. E.g. Compose text:
   *   `From $` followed by an empty price is nothing, not `From $`. It
   *   decides what a stored transform outputs: it is stored API.
   * @param \Drupal\canvas\Plugin\Adapter\AdapterCondition|null $condition
   *   Whether the adapter tests a value: the editor then shows it as a
   *   condition row, with the declared operators. A condition that has
   *   branches names them `then` and `else`.
   * @param \Drupal\canvas\Plugin\Adapter\FieldConversion|null $fieldConversion
   *   Whether the field menu of a prop lists fields that fit the prop through
   *   this adapter.
   * @param string|null $editor
   *   The editor of an adapter with numbered inputs, which the panel shows in
   *   place of the inputs: `pattern` for a text with placeholders (inputs
   *   `pattern` and `text_1` … `text_N`, as Compose text), `pairs` for rows
   *   of a case and an output (inputs `case_1`, `output_1` … and `default`,
   *   as Mapping). NULL: each input is shown. It also decides which inputs
   *   can hold the previous step of a chain, the chain link rule (see
   *   AdaptedPropSource::getChainInputNames()): it is stored API.
   * @param array{adapter: string, input: string, label: \Drupal\Core\StringTranslation\TranslatableMarkup}|null $choiceOf
   *   Whether the editor offers this adapter as a choice of a setting of
   *   another adapter, with this label: picking it turns a step of the other
   *   adapter into this one, with the same primary input, and the other
   *   choices turn it back. Relative date is a choice of the date format of
   *   Date conversion.
   * @param class-string|null $deriver
   *
   * @throws \LogicException
   *   When the declarations of the inputs do not agree with each other or
   *   with the output.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput
   */
  public function __construct(
    public readonly string $id,
    public readonly TranslatableMarkup $label,
    protected array $inputs,
    protected array $output = [],
    protected bool $literalsOnlyDecorate = FALSE,
    protected ?AdapterCondition $condition = NULL,
    protected ?FieldConversion $fieldConversion = NULL,
    protected ?string $editor = NULL,
    protected ?array $choiceOf = NULL,
    public readonly ?string $deriver = NULL,
  ) {
    $primary_input = NULL;
    $mirrors_output = FALSE;
    foreach ($inputs as $input_name => $input) {
      if (!\is_string($input_name) || !$input instanceof AdapterInput) {
        throw new \LogicException(\sprintf('The `%s` adapter must declare each input by its name, with an `AdapterInput`.', $id));
      }
      $mirrors_output = $mirrors_output || $input->mirrorsOutput;
      // The candidates of a mirroring input are the fields that match the
      // targeted prop: other shapes cannot be listed, only no field at all.
      if ($input->candidateSchemas !== NULL && ($input->mirrorsOutput || $input->setting || $input->candidateSchemas === [])) {
        throw new \LogicException(\sprintf('The `%s` adapter lists candidate shapes for the input `%s`, which mirrors the output, is a setting, or lists none: declare a setting with `setting`.', $id, $input_name));
      }
      // The value of a branch input is output as it is: it has the shape of
      // the output, and no shape of its own that it would be validated against.
      // @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
      if ($input->branch && (!$input->mirrorsOutput || $input->schema !== [])) {
        throw new \LogicException(\sprintf('The `%s` adapter declares the branch input `%s`, which does not mirror the output or declares a shape.', $id, $input_name));
      }
      // The primary input must be populated by a field: an adapter whose
      // primary input is a setting would never be offered.
      // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
      if ($primary_input === NULL && $input->required) {
        $primary_input = $input_name;
        if ($input->setting) {
          throw new \LogicException(\sprintf('The `%s` adapter declares its primary input `%s` as a setting.', $id, $input_name));
        }
      }
    }
    if (($output === []) === !$mirrors_output) {
      throw new \LogicException(\sprintf('The `%s` adapter must declare exactly one of `output` or inputs that mirror the output.', $id));
    }
    foreach ($inputs as $input_name => $input) {
      self::validateEditorMetadata($id, $inputs, $input_name, $input);
    }
    if ($condition !== NULL) {
      self::validateCondition($id, $inputs, $condition);
    }
    foreach (\array_keys($fieldConversion->literals ?? []) as $input_name) {
      if (!\array_key_exists($input_name, $inputs)) {
        throw new \LogicException(\sprintf('The field conversion of the `%s` adapter sets the undeclared input `%s`.', $id, $input_name));
      }
    }
    $editor_inputs = match ($editor) {
      NULL => [],
      'pattern' => ['pattern', 'text_1'],
      'pairs' => ['case_1', 'output_1', 'default'],
      default => throw new \LogicException(\sprintf('The `%s` adapter declares the unknown editor `%s`.', $id, $editor)),
    };
    if (\array_diff($editor_inputs, \array_keys($inputs)) !== []) {
      throw new \LogicException(\sprintf('The `%s` adapter declares the editor `%s` without its inputs `%s`.', $id, $editor, \implode('`, `', $editor_inputs)));
    }
    if ($choiceOf !== NULL && (!\is_string($choiceOf['adapter'] ?? NULL) || !\is_string($choiceOf['input'] ?? NULL) || !($choiceOf['label'] ?? NULL) instanceof TranslatableMarkup)) {
      throw new \LogicException(\sprintf('The `%s` adapter must declare the adapter, the input and the label it is a choice of.', $id));
    }
  }

  /**
   * Validates how the editor is told to show an input.
   *
   * @param string $id
   *   The adapter ID.
   * @param array<string, \Drupal\canvas\Plugin\Adapter\AdapterInput> $inputs
   *   The declared inputs.
   * @param string $input_name
   *   The input to validate.
   * @param \Drupal\canvas\Plugin\Adapter\AdapterInput $input
   *   Its declaration.
   *
   * @throws \LogicException
   */
  private static function validateEditorMetadata(string $id, array $inputs, string $input_name, AdapterInput $input): void {
    $allowed = $input->schema['enum'] ?? NULL;
    if ($input->enumLabels !== [] && ($allowed === NULL || \array_diff(\array_keys($input->enumLabels), $allowed) !== [])) {
      throw new \LogicException(\sprintf('The `%s` adapter labels values that the input `%s` does not allow.', $id, $input_name));
    }
    $defaults = [$input->default];
    foreach ($input->defaultWhen as $other => $by_value) {
      \array_push($defaults, ...\array_values($by_value));
    }
    foreach ($defaults as $default) {
      if ($default !== NULL && (!\is_scalar($default) || ($allowed !== NULL && !\in_array($default, $allowed, TRUE)))) {
        throw new \LogicException(\sprintf('The `%s` adapter declares a default that the input `%s` does not allow.', $id, $input_name));
      }
    }
    foreach ([...\array_keys($input->defaultWhen), ...\array_keys($input->appliesWhen)] as $other) {
      if ($other === $input_name || !\array_key_exists($other, $inputs)) {
        throw new \LogicException(\sprintf('The input `%s` of the `%s` adapter depends on the input `%s`, which is not another declared input.', $input_name, $id, $other));
      }
    }
    if ($input->configEntityType !== NULL && !$input->setting) {
      throw new \LogicException(\sprintf('The input `%s` of the `%s` adapter lists config entities, but is not a setting.', $input_name, $id));
    }
    // The plural forms are typed in, and translated: one text per form.
    if ($input->pluralForms && (!$input->setting || !$input->translatable || ($input->schema['type'] ?? NULL) !== 'string' || isset($input->schema['enum']))) {
      throw new \LogicException(\sprintf('The input `%s` of the `%s` adapter holds plural forms, but is not a translatable text setting.', $input_name, $id));
    }
  }

  /**
   * Validates the declaration of a condition.
   *
   * @param string $id
   *   The adapter ID.
   * @param array<string, \Drupal\canvas\Plugin\Adapter\AdapterInput> $inputs
   *   The declared inputs.
   * @param \Drupal\canvas\Plugin\Adapter\AdapterCondition $condition
   *   The declared condition.
   *
   * @throws \LogicException
   */
  private static function validateCondition(string $id, array $inputs, AdapterCondition $condition): void {
    if ($condition->operators === []) {
      throw new \LogicException(\sprintf('The condition `%s` declares no operator.', $id));
    }
    if ($condition->operand !== NULL && !\array_key_exists($condition->operand, $inputs)) {
      throw new \LogicException(\sprintf('The condition `%s` declares the undeclared operand input `%s`.', $id, $condition->operand));
    }
    $branches = \array_keys(\array_filter($inputs, static fn (AdapterInput $input): bool => $input->branch));
    if ($branches !== [] && $branches !== ['then', 'else'] && $branches !== ['else', 'then']) {
      throw new \LogicException(\sprintf('The condition `%s` must name its branches `then` and `else`.', $id));
    }
    foreach ($condition->operators as $key => $operator) {
      if (!\is_string($key) || !$operator instanceof ConditionOperator) {
        throw new \LogicException(\sprintf('The condition `%s` must declare each operator by its key, with a `ConditionOperator`.', $id));
      }
      foreach (\array_keys($operator->settings) as $input_name) {
        $declaration = $inputs[$input_name] ?? NULL;
        if ($declaration === NULL || (!$declaration->setting && $declaration->schema !== ['type' => 'boolean'])) {
          throw new \LogicException(\sprintf('The operator `%s` of the condition `%s` sets `%s`, which is neither a setting nor a boolean input.', $key, $id, $input_name));
        }
      }
      if ($operator->operandValue !== NULL && $condition->operand === NULL) {
        throw new \LogicException(\sprintf('The operator `%s` of the condition `%s` decides an operand that the condition does not declare.', $key, $id));
      }
    }
  }

}
