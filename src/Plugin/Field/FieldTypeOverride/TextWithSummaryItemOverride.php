<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldTypeOverride;

use Drupal\text\Plugin\Field\FieldType\TextWithSummaryItem;

/**
 * Overrides the `text_with_summary` field type that the text module provides.
 *
 * Drupal 12 removed this class from the text module.
 *
 * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryModuleItemOverride
 */
class TextWithSummaryItemOverride extends TextWithSummaryItem {

  use TextWithSummaryItemOverrideTrait;

}
