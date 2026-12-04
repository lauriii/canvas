<?php

declare(strict_types=1);

namespace Drupal\canvas_adapters_extra\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a value to a URL: a fixed prefix, the encoded value, a fixed suffix.
 *
 * E.g. `https://example.com/cart/add?sku=` + a SKU, or `/search?q=` + a title.
 * An empty value adapts to nothing.
 *
 * The URL is safe by construction, for every host entity:
 * - The prefix and the suffix are literals: a field cannot populate them.
 * - The prefix is either a path that starts with a single `/`, or an absolute
 *   `http://` or `https://` URL whose host is complete (followed by `/`, `?`
 *   or `#`). That excludes every other scheme (`javascript:`, `data:`),
 *   another host by a protocol-relative URL (`//host`, `/\host`), and a host
 *   that the value could extend (`https://example.com` + `.other.org`).
 * - The value is percent-encoded (RFC 3986): it adds only unreserved
 *   characters and `%XX`, so it can change neither the scheme, the host nor
 *   the structure of the URL. A `/` in the value is encoded too.
 *
 * These rules are checked when the prop source is parsed (so when a template
 * is saved or imported) and again when it is evaluated.
 *
 * It uses the adapter API of Canvas only, as an adapter of another module
 * would: see "The adapter API" in docs/prop-adapters.md.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Build URL'),
  inputs: [
    // The primary input: the field value.
    'value' => new AdapterInput(label: new TranslatableMarkup('Value'), schema: ['type' => 'string'], required: TRUE),
    // The prefix and the suffix are settings: no field is offered for them.
    'prefix' => new AdapterInput(
      label: new TranslatableMarkup('Prefix'),
      schema: ['type' => 'string'],
      required: TRUE,
      setting: TRUE,
    ),
    'suffix' => new AdapterInput(label: new TranslatableMarkup('Suffix'), schema: ['type' => 'string'], setting: TRUE),
  ],
  output: ['type' => 'string', 'format' => 'uri-reference'],
)]
final class BuildUrlAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'build_url';

  /**
   * The inputs that only a literal may populate.
   */
  private const array LITERAL_INPUTS = ['prefix', 'suffix'];

  public function processInput(string $input, mixed $value): mixed {
    $value = parent::processInput($input, $value);
    // Never trust that the prop source was validated when it was stored.
    if ($input === 'prefix') {
      self::assertSafePrefix($value);
    }
    if ($input === 'suffix') {
      self::assertSafeSuffix($value);
    }
    return $value;
  }

  /**
   * {@inheritdoc}
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
    $not_literal = \array_values(\array_intersect(self::LITERAL_INPUTS, $other_input_names));
    if ($not_literal !== []) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter must be a literal value.', $not_literal[0], self::PLUGIN_ID), self::PLUGIN_ID, $not_literal[0]);
    }
    if (\array_key_exists('prefix', $static_input_values)) {
      self::assertSafePrefix($static_input_values['prefix']);
    }
    if (\array_key_exists('suffix', $static_input_values)) {
      self::assertSafeSuffix($static_input_values['suffix']);
    }
  }

  public function adapt(array $inputs): EvaluationResult {
    $value = $inputs['value'] ?? NULL;
    $prefix = $inputs['prefix'] ?? NULL;
    if (static::isEmptyValue($value) || $prefix === NULL) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_string($value) && \is_string($prefix));
    return new EvaluationResult($prefix . \rawurlencode($value) . ($inputs['suffix'] ?? ''));
  }

  /**
   * Asserts that a prefix fixes the scheme and the host of the built URL.
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   */
  private static function assertSafePrefix(mixed $prefix): void {
    if (!\is_string($prefix) || $prefix === '') {
      throw new AdapterInputException(\sprintf('The `prefix` input of the `%s` adapter must be text.', self::PLUGIN_ID), self::PLUGIN_ID, 'prefix');
    }
    self::assertNoUnsafeCharacters('prefix', $prefix);
    // A root-relative path. Two slashes would be a protocol-relative URL,
    // which names another host.
    if (\preg_match('#^/(?!/)#', $prefix) === 1) {
      return;
    }
    // An absolute URL, with only the `http` and `https` schemes allowed, and
    // without user information. The host must be terminated: `https://a.com`
    // followed by the value `.b.org` would be another host.
    if (\preg_match('#^https?://[^/?\#@]+[/?\#]#i', $prefix) === 1) {
      return;
    }
    throw new AdapterInputException(\sprintf('The `prefix` input of the `%s` adapter must be a path that starts with a single `/`, or an `http://` or `https://` URL whose host is followed by `/`, `?` or `#`.', self::PLUGIN_ID), self::PLUGIN_ID, 'prefix');
  }

  /**
   * Asserts that a suffix is text a URL can end with.
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   */
  private static function assertSafeSuffix(mixed $suffix): void {
    if ($suffix === NULL || $suffix === '') {
      return;
    }
    if (!\is_string($suffix)) {
      throw new AdapterInputException(\sprintf('The `suffix` input of the `%s` adapter must be text.', self::PLUGIN_ID), self::PLUGIN_ID, 'suffix');
    }
    self::assertNoUnsafeCharacters('suffix', $suffix);
  }

  /**
   * Asserts that literal URL text has no character that browsers reinterpret.
   *
   * Browsers remove tabs and line breaks from a URL (`java\tscript:`), trim
   * spaces and control characters around it, and read a backslash as a slash
   * (`/\host` is `//host`).
   *
   * @throws \Drupal\canvas\Exception\AdapterInputException
   */
  private static function assertNoUnsafeCharacters(string $input_name, string $text): void {
    if (\preg_match('/[\x00-\x20\x7F\\\\]/', $text) === 1) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter must not contain spaces, control characters or backslashes.', $input_name, self::PLUGIN_ID), self::PLUGIN_ID, $input_name);
    }
  }

}
