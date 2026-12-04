<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Gettext\PoItem;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts a count to the text of its plural form: "1 review", "128 reviews".
 *
 * `forms` holds the text in each plural form of its language, joined by
 * PoItem::DELIMITER, as the `plural_label` config type and the interface
 * translations of Drupal core store them: two for English ("@count review",
 * "@count reviews"), three for Polish, one for Japanese. The form for a
 * count follows the plural formula of the language of the page, as for a
 * translated interface text: the first form for 1, the form that the formula
 * gives for any other count, and the second form when no formula is known.
 * Without the Locale module there is none: the second form is used for every
 * count but 1, as in English.
 *
 * `@count` in a form is replaced by the number. Without `@count` the output
 * is only the word, for use in a following Compose text step.
 *
 * @see \Drupal\Core\StringTranslation\PluralTranslatableMarkup::render()
 * @see locale_get_plural()
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Singular or plural'),
  inputs: [
    'count' => new AdapterInput(label: new TranslatableMarkup('Count'), schema: ['type' => 'integer'], required: TRUE),
    // The forms are a setting: no field is offered for them. They are read by
    // visitors, and a language has a number of forms of its own.
    'forms' => new AdapterInput(
      label: new TranslatableMarkup('Text'),
      description: new TranslatableMarkup('@count is replaced by the number.'),
      schema: ['type' => 'string'],
      required: TRUE,
      setting: TRUE,
      translatable: TRUE,
      pluralForms: TRUE,
    ),
  ],
  output: ['type' => 'string'],
)]
final class PluralAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'plural';

  /**
   * The placeholder that the count replaces in each form.
   */
  public const string COUNT_PLACEHOLDER = '@count';

  /**
   * {@inheritdoc}
   *
   * Every form holds text: a form left empty would output nothing for the
   * counts that use it.
   */
  public function validateConfiguredInputs(array $static_input_values, array $other_input_names): void {
    parent::validateConfiguredInputs($static_input_values, $other_input_names);
    $forms = $static_input_values['forms'] ?? NULL;
    if (\is_string($forms) && $forms !== '' && \in_array('', \array_map(\trim(...), \explode(PoItem::DELIMITER, $forms)), TRUE)) {
      throw new AdapterInputException(\sprintf('The `forms` input of the `%s` adapter has an empty plural form.', self::PLUGIN_ID), self::PLUGIN_ID, 'forms');
    }
  }

  public function adapt(array $inputs): EvaluationResult {
    $count = $inputs['count'] ?? NULL;
    $forms = $inputs['forms'] ?? NULL;
    if ($count === NULL || static::isEmptyValue($forms)) {
      return new EvaluationResult(NULL);
    }
    \assert(\is_int($count) && \is_string($forms));
    $forms = \explode(PoItem::DELIMITER, $forms);
    $cacheability = new CacheableMetadata();
    $index = 0;
    if ($count !== 1) {
      // The plural formula of the language of the page, which the Locale
      // module stores. -1: none is known.
      $index = -1;
      if (\function_exists('locale_get_plural')) {
        $index = locale_get_plural($count);
        $cacheability->addCacheContexts(['languages:language_interface']);
      }
      if ($index < 0 || !isset($forms[$index])) {
        $index = 1;
      }
    }
    // A text with fewer forms than its index (one form only, or the forms of
    // another language): the last one.
    $text = $forms[$index] ?? $forms[\array_key_last($forms)];
    if (static::isEmptyValue($text)) {
      return new EvaluationResult(NULL, $cacheability);
    }
    return new EvaluationResult(\str_replace(self::COUNT_PLACEHOLDER, (string) $count, $text), $cacheability);
  }

}
