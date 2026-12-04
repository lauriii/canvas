<?php

declare(strict_types=1);

namespace Drupal\canvas_test_adapters_alter;

use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Component\Utility\Unicode;

/**
 * Shortens text to a number of characters, also within a word.
 *
 * The class of `truncate` on a site that swaps it: it adapts the inputs that
 * `truncate` declares. It is not in the `Plugin\Adapter` namespace, so it is
 * not discovered as an adapter of its own.
 *
 * @see \Drupal\canvas_test_adapters\Plugin\Adapter\TruncateAdapter
 */
final class TruncateAtCharacterAdapter extends AdapterBase {

  /**
   * {@inheritdoc}
   */
  public function adapt(array $inputs): EvaluationResult {
    $text = $inputs['text'];
    $length = $inputs['length'];
    if (!\is_string($text) || $text === '' || !\is_int($length)) {
      return new EvaluationResult(NULL);
    }
    $ellipsis = ($inputs['ending'] ?? 'ellipsis') === 'ellipsis';
    return new EvaluationResult(Unicode::truncate($text, $length, wordsafe: FALSE, add_ellipsis: $ellipsis));
  }

}
