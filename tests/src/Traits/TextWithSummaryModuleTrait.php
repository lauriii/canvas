<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

use Drupal\Core\Extension\ModuleExtensionList;

/**
 * Lists the modules a test needs for the `text_with_summary` field type.
 *
 * Before Drupal 11.5, the text module provides this field type. Drupal 11.5
 * added the text_with_summary module, which provides the field type and its
 * config schema. The text module still has the field type class, deprecated,
 * but no config schema for it. Drupal 12 moved the text_with_summary module to
 * contrib.
 *
 * @todo Stop installing the text_with_summary module once Canvas requires Drupal 12.
 *
 * @see https://www.drupal.org/i/3549134
 * @see https://www.drupal.org/node/3223395#s-text-with-summary-field
 *
 * @internal
 */
trait TextWithSummaryModuleTrait {

  /**
   * Returns the modules to install for the `text_with_summary` field type.
   *
   * @return list<string>
   *   `['text_with_summary']` on Drupal 11.5 and later, an empty list before.
   */
  protected static function textWithSummaryModules(): array {
    return \Drupal::service(ModuleExtensionList::class)->exists('text_with_summary') ? ['text_with_summary'] : [];
  }

}
