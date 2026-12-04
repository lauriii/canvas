<?php

declare(strict_types=1);

namespace Drupal\canvas_test_adapters\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Utility\Unicode;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Shortens text to a number of characters, at a word boundary.
 *
 * A transform as another module would write it, with the public adapter API
 * only: the attribute, a declaration per input (its label, the labels of its
 * allowed values, its default) and a pure ::adapt(). Canvas discovers it,
 * offers it for a text prop, describes it to the editor, evaluates and
 * previews it, and makes a content template that uses it depend on this
 * module.
 *
 * @see \Drupal\Tests\canvas\Kernel\Config\ContentTemplateAdaptedPropSourceTest::testAdaptedPropSourcesInContentTemplate()
 */
#[Adapter(
  id: 'truncate',
  label: new TranslatableMarkup('Shorten text'),
  inputs: [
    'text' => new AdapterInput(
      label: new TranslatableMarkup('Text'),
      schema: ['type' => 'string'],
      required: TRUE,
    ),
    'length' => new AdapterInput(
      label: new TranslatableMarkup('Maximum length'),
      description: new TranslatableMarkup('In characters, including the ending.'),
      schema: ['type' => 'integer', 'minimum' => 1],
      required: TRUE,
      setting: TRUE,
    ),
    'ending' => new AdapterInput(
      label: new TranslatableMarkup('Ending'),
      schema: ['type' => 'string', 'enum' => ['ellipsis', 'none']],
      enumLabels: [
        'ellipsis' => new TranslatableMarkup('Ellipsis (…)'),
        'none' => new TranslatableMarkup('None'),
      ],
      default: 'ellipsis',
      setting: TRUE,
    ),
  ],
  output: ['type' => 'string'],
)]
final class TruncateAdapter extends AdapterBase {

  public function adapt(array $inputs): EvaluationResult {
    $text = $inputs['text'];
    $length = $inputs['length'];
    if (!\is_string($text) || $text === '' || !\is_int($length)) {
      return new EvaluationResult(NULL);
    }
    $ellipsis = ($inputs['ending'] ?? 'ellipsis') === 'ellipsis';
    return new EvaluationResult(Unicode::truncate($text, $length, wordsafe: TRUE, add_ellipsis: $ellipsis));
  }

}
