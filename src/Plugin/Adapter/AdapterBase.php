<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\PropShape\PropShape;
use Drupal\Core\Plugin\PluginBase;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use JsonSchema\Constraints\Constraint;
use JsonSchema\Validator;

/**
 * The base class of every adapter: extend it, do not implement the interface.
 *
 * It implements what the declarations of the `#[Adapter]` attribute say
 * (the inputs, their schemas, the output, the translatable inputs, the
 * dependency removal of optional inputs) and validates every value and
 * every setting literal against the schema of its input. An adapter
 * implements ::adapt(), and overrides ::processInput(),
 * ::validateConfiguredInputs(), ::calculateInputDependencies(),
 * ::getTranslatableInputs(), ::getInputLabel() or
 * ::onInputDependencyRemoval() only when its declarations cannot say it.
 * These helpers are for an adapter: ::validateInputValue(),
 * ::numericInputValue(), ::isEmptyValue(). The other methods implement the
 * declarations: do not override them. The methods that are marked internal
 * are for Canvas only.
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter
 *
 * @api
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
abstract class AdapterBase extends PluginBase implements AdapterInterface {

  /**
   * {@inheritdoc}
   *
   * Validates the value against the schema of the input. A number for an
   * input of plain text becomes text. An adapter that accepts more than the
   * schema of an input (a date in several forms, a number as text)
   * overrides this for that input.
   */
  public function processInput(string $input, mixed $value): mixed {
    if (!\array_key_exists($input, $this->getInputs())) {
      throw new AdapterInputException(\sprintf('The `%s` adapter does not have the input `%s`.', $this->getPluginId(), $input), $this->getPluginId(), $input);
    }
    $json_schema_type = $this->getInputs()[$input]->schema;
    // An empty schema means "any shape": accept the value as-is.
    // NULL means "no value" (e.g. an empty optional field): there is no
    // shape to validate, the adapter decides what an absent input means.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$schema
    // @see \Drupal\Core\Theme\Component\ComponentValidator
    $value = static::numberAsText($json_schema_type, $value);
    if ($value !== NULL && $json_schema_type !== []) {
      $this->validateInputValue($input, $json_schema_type, $value);
    }
    return $value;
  }

  /**
   * Validates the value of an input against a schema.
   *
   * @param string $input
   *   The input name.
   * @param JsonSchema $schema
   *   The schema the value must match: the input's own, or a narrower one.
   * @param mixed $value
   *   The value.
   * @param string $value_description
   *   What the value is, for the error message: "its value" (evaluated) or
   *   "its configured value" (a literal, when parsing).
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   *   When the value does not match the schema.
   */
  protected function validateInputValue(string $input, array $schema, mixed $value, string $value_description = 'its value'): void {
    try {
      static::validateConformanceToJsonSchemaType($schema, $value);
    }
    catch (\InvalidArgumentException $e) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter does not accept %s: %s.', $input, $this->getPluginId(), $value_description, $e->getMessage()), $this->getPluginId(), $input, $e);
    }
  }

  /**
   * Converts a number to text, for an input that accepts plain text.
   *
   * A number can always be displayed as text, so a plain text input also
   * accepts number fields (a price, a count).
   *
   * @param array<string, mixed> $json_schema_type
   *   The input's declared schema.
   * @param mixed $value
   *   The input value.
   *
   * @return mixed
   *   The value as text if it is a number for a plain text input, the value
   *   as-is otherwise.
   *
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   *
   * @internal
   *   An adapter gets this from ::processInput().
   */
  protected static function numberAsText(array $json_schema_type, mixed $value): mixed {
    return $json_schema_type === ['type' => 'string'] && (\is_int($value) || \is_float($value)) ? (string) $value : $value;
  }

  /**
   * Converts the value of a numeric input to a number.
   *
   * A number input also accepts a numeric text: that is how fields that
   * store an exact decimal number (a price) expose their value.
   *
   * @param string $input
   *   The input name, for the error message.
   * @param mixed $value
   *   The input value.
   *
   * @return int|float|null
   *   The number, or NULL when there is no value.
   *
   * @throws \LogicException
   *   When the value is neither empty nor numeric.
   */
  protected static function numericInputValue(string $input, mixed $value): int|float|null {
    if (\is_string($value)) {
      $value = \trim($value);
    }
    if ($value === NULL || $value === '' || $value === []) {
      return NULL;
    }
    if (\is_int($value) || \is_float($value)) {
      return $value;
    }
    if (\is_string($value) && \is_numeric($value)) {
      return $value + 0;
    }
    throw new \LogicException(\sprintf('The `%s` input must be a number.', $input));
  }

  /**
   * {@inheritdoc}
   */
  public function getInputSchema(string $input): array {
    $schema = $this->getInputs()[$input]->schema;
    // An empty schema means "any shape"; it cannot be standardized.
    if ($schema === []) {
      return [];
    }
    return PropShape::standardize($schema)->resolvedSchema;
  }

  /**
   * {@inheritdoc}
   */
  public function getInputs(): array {
    return \is_array($this->getPluginDefinition()) ? (array) $this->getPluginDefinition()['inputs'] : [];
  }

  /**
   * @param JsonSchema $schema
   */
  public function matchesOutputSchema(array $schema): bool {
    // Parametric adapters produce whatever shape their mirroring inputs are
    // populated with, so they match any target shape.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$mirrorsOutput
    if (\array_any($this->getInputs(), static fn (AdapterInput $input): bool => $input->mirrorsOutput)) {
      return TRUE;
    }
    $target = PropShape::standardize($schema)->resolvedSchema;
    return PropShape::normalizePropSchema($target) === PropShape::normalizePropSchema($this->getOutputSchema());
  }

  /**
   * {@inheritdoc}
   */
  public function literalsOnlyDecorate(): bool {
    \assert(\is_array($this->getPluginDefinition()));
    return (bool) ($this->getPluginDefinition()['literalsOnlyDecorate'] ?? FALSE);
  }

  /**
   * {@inheritdoc}
   *
   * Every declared translatable input that a non-empty literal populates: an
   * empty one holds nothing to translate. An adapter whose literal can hold
   * nothing to translate in another way overrides this.
   */
  public function getTranslatableInputs(array $static_input_values): array {
    $declared = \array_keys(\array_filter($this->getInputs(), static fn (AdapterInput $input): bool => $input->translatable));
    $is_translatable = static fn (string $input): bool => \array_key_exists($input, $static_input_values)
      && !\in_array($static_input_values[$input], [NULL, '', []], TRUE);
    return \array_values(\array_filter($declared, $is_translatable));
  }

  /**
   * {@inheritdoc}
   *
   * The declared label of the input, else its name in words: `then` is
   * "Then", `text_2` is "Text 2".
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::getLabel()
   */
  public function getInputLabel(string $input, array $static_input_values): TranslatableMarkup {
    return ($this->getInputs()[$input] ?? new AdapterInput())->getLabel($input);
  }

  /**
   * {@inheritdoc}
   *
   * Validates the literal value of every setting against the schema of its
   * input: an operator that is not in the list, or a number outside its
   * range, is rejected when the prop source is parsed. Without this, such a
   * value is only detected by ::processInput(), when an entity is rendered.
   *
   * An adapter that overrides this must call the parent.
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    foreach ($static_input_values as $input => $value) {
      $declaration = $this->getInputs()[$input] ?? NULL;
      // Only a setting is validated. Any other input accepts more than its
      // schema (a date in several forms, a number as text), and the stored
      // value of its literal is not always the value it evaluates to.
      // NULL means "no value", as in ::processInput().
      if ($value === NULL || $declaration === NULL || $declaration->schema === [] || !$declaration->setting) {
        continue;
      }
      $json_schema_type = $declaration->schema;
      // A literal can store a number as text. It evaluates to the number.
      $is_number_input = \in_array($json_schema_type['type'] ?? NULL, ['integer', 'number'], TRUE);
      if ($is_number_input && \is_string($value) && \is_numeric($value)) {
        $value = $value + 0;
      }
      $this->validateInputValue($input, $json_schema_type, static::numberAsText($json_schema_type, $value), 'its configured value');
    }
  }

  /**
   * {@inheritdoc}
   */
  public function calculateInputDependencies(array $static_input_values): array {
    return [];
  }

  /**
   * {@inheritdoc}
   *
   * An optional input is removed. A required input cannot be, nor an input
   * that is required when the output is (e.g. the `else` of a condition),
   * while the output is: the transform goes as a whole.
   */
  public function onInputDependencyRemoval(array $input_names, array $configured_input_names, bool $output_required): ?array {
    $declarations = $this->getInputs();
    foreach ($input_names as $input_name) {
      $declaration = $declarations[$input_name] ?? NULL;
      if ($declaration === NULL || $declaration->required || ($output_required && $declaration->requiredWhenOutputRequired)) {
        return NULL;
      }
    }
    return $input_names;
  }

  /**
   * Validates a value against a schema.
   *
   * @param JsonSchema $schema
   *   The schema.
   * @param mixed $value
   *   The value.
   *
   * @return bool
   *   TRUE: a value that does not match throws.
   *
   * @throws \InvalidArgumentException
   *   When the value does not match the schema. The message lists each
   *   violation on a line of its own, after the property it is about, if
   *   any: `[src] The property src is required`.
   *
   * @see ::validateInputValue()
   *
   * @internal
   *   An adapter calls ::validateInputValue(), which says which input failed.
   */
  public static function validateConformanceToJsonSchemaType(array $schema, mixed $value): bool {
    $schema = Validator::arrayToObjectRecursive($schema);
    $validator = new Validator();
    $validator->validate($value, $schema, Constraint::CHECK_MODE_TYPE_CAST);
    if ($validator->isValid()) {
      return TRUE;
    }

    $message_parts = \array_map(
      // A value that is not an object has no property path.
      static fn (array $error): string => $error['property'] === '' ? $error['message'] : \sprintf('[%s] %s', $error['property'], $error['message']),
      $validator->getErrors()
    );
    throw new \InvalidArgumentException(\implode("\n", $message_parts));
  }

  /**
   * @return JsonSchema
   *
   * @internal
   *   The declared `output`, as ::matchesOutputSchema() compares it.
   */
  public function getOutputSchema(): array {
    \assert(\is_array($this->getPluginDefinition()));
    \assert(\array_key_exists('output', $this->getPluginDefinition()));
    // Parametric adapters have no static output schema.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$mirrorsOutput
    if ($this->getPluginDefinition()['output'] === []) {
      return [];
    }
    return PropShape::standardize($this->getPluginDefinition()['output'])->resolvedSchema;
  }

  /**
   * Whether an evaluated input value is considered empty.
   *
   * Adapters treating "no value" specially (e.g. `is_set`, `fallback`,
   * `combine`) share this definition of emptiness.
   */
  protected static function isEmptyValue(mixed $value): bool {
    return $value === NULL || $value === '' || $value === [];
  }

}
