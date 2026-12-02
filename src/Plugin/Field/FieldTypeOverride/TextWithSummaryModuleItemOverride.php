<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldTypeOverride;

use Drupal\text_with_summary\Plugin\Field\FieldType\TextWithSummaryItem;

/**
 * Overrides the `text_with_summary` field type of the text_with_summary module.
 *
 * Drupal 11.5 added this module to core, and Drupal 12 moved it to contrib.
 *
 * @see https://www.drupal.org/node/3223395#s-text-with-summary-field
 * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryItemOverride
 */
class TextWithSummaryModuleItemOverride extends TextWithSummaryItem {

  use TextWithSummaryItemOverrideTrait;

}
