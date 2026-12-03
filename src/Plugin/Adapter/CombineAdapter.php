<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts multiple text inputs into one text.
 *
 * Adapter inputs are a fixed, declared dictionary, so "variadic" is modeled
 * as ten optional slots (`text_1` … `text_10`); the editor UI presents them
 * as an ordered token/pill editor. The slots are put together in one of two
 * ways:
 * - With a `pattern` (what the editor writes): the output is the pattern, in
 *   which `{1}` … `{10}` are replaced by the values of `text_1` … `text_10`.
 *   The pattern holds all the literal text, as one sentence (`From {1} per
 *   night`); the slots hold the fields and the nested transforms. A literal
 *   brace is doubled (`{{`, `}}`). A placeholder whose value is empty is
 *   replaced by nothing.
 * - Without a `pattern`: the non-empty slots are joined in the order of their
 *   numbers, with the `separator` (a single space by default). Empty inputs
 *   are skipped along with their separator, so e.g. combining a first name
 *   and an empty last name does not leave a dangling separator.
 *
 * In both forms the literal text only decorates the values: when every slot
 * is empty, the output is empty too.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Compose text'),
  inputs: [
    // A single part is valid: one field wrapped in nothing is the identity, and
    // the editor UI lets authors start with one part and add more. Empty parts
    // are skipped: as long as `text_1` is non-empty the output is non-empty,
    // so all other parts tolerate emptiness.
    // Literal text in a part is read by visitors: a text without any field is
    // stored as `text_1` with the pattern `{1}`. See ::getTranslatableInputs().
    'text_1' => new AdapterInput(schema: ['type' => 'string'], required: TRUE, translatable: TRUE),
    'text_2' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_3' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_4' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_5' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_6' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_7' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_8' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_9' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    'text_10' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, translatable: TRUE),
    // The separator and the pattern are settings, not content: no field is
    // offered for them. Their text is read by visitors.
    'separator' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, setting: TRUE, translatable: TRUE),
    'pattern' => new AdapterInput(schema: ['type' => 'string'], toleratesEmpty: TRUE, setting: TRUE, translatable: TRUE),
  ],
  output: ['type' => 'string'],
  // Literal text decorates the fields it surrounds: `From $` followed by an
  // empty price is nothing, not `From $`.
  literalsOnlyDecorate: TRUE,
)]
final class CombineAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'combine';

  /**
   * The number of text input slots.
   */
  public const int SLOT_COUNT = 10;

  /**
   * The received text slot values, keyed by input name (`text_1`…`text_10`).
   *
   * @var array<string, string|null>
   */
  protected array $texts = [];

  protected ?string $separator = NULL;

  protected ?string $pattern = NULL;

  public function addInput(string $input, mixed $value): AdapterBase {
    // The text slots are collected into one array: their input names are not
    // valid property names per the coding standards.
    if (\str_starts_with($input, 'text_') && \array_key_exists($input, $this->getInputs())) {
      $value = static::numberAsText($this->getInputs()[$input]->schema, $value);
      if ($value !== NULL) {
        $this->validateInputValue($input, $this->getInputs()[$input]->schema, $value);
      }
      $this->texts[$input] = $value;
      return $this;
    }
    return parent::addInput($input, $value);
  }

  /**
   * {@inheritdoc}
   *
   * A pattern is a literal that can be read, it takes the place of the
   * separator, and it references exactly the text slots that are configured.
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
    $configured = [...\array_keys($static_input_values), ...$other_input_names];
    if (!\in_array('pattern', $configured, TRUE)) {
      return;
    }
    // Only a literal populates the pattern: it decides which slots are read.
    if (\in_array('pattern', $other_input_names, TRUE)) {
      throw new AdapterInputException(\sprintf('The `pattern` input of the `%s` adapter must be a literal value.', self::PLUGIN_ID), self::PLUGIN_ID, 'pattern');
    }
    // The parent validated the type of a value. No value is not a pattern.
    $pattern = $static_input_values['pattern'];
    if (!\is_string($pattern)) {
      throw new AdapterInputException(\sprintf('The `pattern` input of the `%s` adapter must be text.', self::PLUGIN_ID), self::PLUGIN_ID, 'pattern');
    }
    if (\in_array('separator', $configured, TRUE)) {
      throw new AdapterInputException(\sprintf('The `separator` input of the `%s` adapter cannot be configured together with the `pattern` input: the pattern holds the text between the parts.', self::PLUGIN_ID), self::PLUGIN_ID, 'separator');
    }
    $referenced = \array_filter(self::parsePattern($pattern), \is_int(...));
    for ($number = 1; $number <= self::SLOT_COUNT; $number++) {
      $is_configured = \in_array("text_$number", $configured, TRUE);
      $is_referenced = \in_array($number, $referenced, TRUE);
      if ($is_referenced && !$is_configured) {
        throw new AdapterInputException(\sprintf('The `pattern` input of the `%s` adapter references `{%d}`, which requires the `text_%d` input to be configured.', self::PLUGIN_ID, $number, $number), self::PLUGIN_ID, 'pattern');
      }
      if ($is_configured && !$is_referenced) {
        throw new AdapterInputException(\sprintf('The `text_%d` input of the `%s` adapter requires the `pattern` input to reference it as `{%d}`.', $number, self::PLUGIN_ID, $number), self::PLUGIN_ID, "text_$number");
      }
    }
  }

  /**
   * {@inheritdoc}
   *
   * A pattern of placeholders only (`{1}`, `{1}{2}`) holds no text: there is
   * nothing to translate in it. That is how a text without any field is
   * stored: as the literal `text_1`, which is translatable instead.
   */
  public function getTranslatableInputs(array $static_input_values): array {
    $translatable = parent::getTranslatableInputs($static_input_values);
    if (!\in_array('pattern', $translatable, TRUE) || !\is_string($static_input_values['pattern'])) {
      return $translatable;
    }
    try {
      $has_text = \array_filter(self::parsePattern($static_input_values['pattern']), \is_string(...)) !== [];
    }
    catch (\LogicException) {
      // Validation reports an invalid pattern.
      // @see ::validateConfiguredInputs()
      $has_text = FALSE;
    }
    return $has_text ? $translatable : \array_values(\array_diff($translatable, ['pattern']));
  }

  public function adapt(): EvaluationResult {
    if ($this->pattern !== NULL) {
      return new EvaluationResult($this->applyPattern($this->pattern));
    }
    $parts = [];
    for ($i = 1; $i <= self::SLOT_COUNT; $i++) {
      $part = $this->texts["text_$i"] ?? NULL;
      if (!static::isEmptyValue($part)) {
        $parts[] = $part;
      }
    }
    if ($parts === []) {
      return new EvaluationResult(NULL);
    }
    return new EvaluationResult(\implode($this->separator ?? ' ', $parts));
  }

  /**
   * Replaces the placeholders of a pattern by the values of the text slots.
   *
   * @return string|null
   *   The text, or NULL when every referenced slot is empty: the text of the
   *   pattern only decorates the values.
   */
  private function applyPattern(string $pattern): ?string {
    $output = '';
    $has_value = FALSE;
    foreach (self::parsePattern($pattern) as $segment) {
      if (\is_string($segment)) {
        $output .= $segment;
        continue;
      }
      // An empty value leaves nothing behind: the text around its placeholder
      // stays as it is.
      $part = $this->texts["text_$segment"] ?? NULL;
      if ($part !== NULL && $part !== '') {
        $output .= $part;
        $has_value = TRUE;
      }
    }
    return $has_value ? $output : NULL;
  }

  /**
   * Splits a pattern into its literal text and its placeholders.
   *
   * A placeholder is `{1}` … `{10}`. `{{` is a literal `{` and `}}` is a
   * literal `}`. The pattern is read from left to right: `{{1}}` is the text
   * `{1}`, and `{{{1}}}` is the value of `text_1` between braces.
   *
   * @return list<string|int>
   *   In the order of the pattern: a string for literal text, an integer for
   *   the number of a placeholder.
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   *   When a brace is neither doubled nor part of a placeholder.
   */
  private static function parsePattern(string $pattern): array {
    // The alternatives are tried in this order at every position. The braces
    // are ASCII, so this is safe for text in any encoding.
    \preg_match_all('/\{\{|\}\}|\{(?:10|[1-9])\}|[{}]|[^{}]+/', $pattern, $matches);
    $segments = [];
    $text = '';
    foreach ($matches[0] as $token) {
      if ($token === '{' || $token === '}') {
        throw new AdapterInputException(\sprintf('The `pattern` input of the `%s` adapter does not accept its configured value: a `%s` must be part of a placeholder (`{1}` to `{%d}`) or doubled (`{{`, `}}`).', self::PLUGIN_ID, $token, self::SLOT_COUNT), self::PLUGIN_ID, 'pattern');
      }
      if ($token[0] === '{' && $token !== '{{') {
        if ($text !== '') {
          $segments[] = $text;
          $text = '';
        }
        $segments[] = (int) \substr($token, 1, -1);
        continue;
      }
      $text .= match ($token) {
        '{{' => '{',
        '}}' => '}',
        default => $token,
      };
    }
    if ($text !== '') {
      $segments[] = $text;
    }
    return $segments;
  }

}
