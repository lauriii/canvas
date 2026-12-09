<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;

/**
 * Validates that a page variant tree has exactly one "Page content" marker.
 */
final class PageVariantHasContentMarkerConstraintValidator extends ConstraintValidator {

  /**
   * {@inheritdoc}
   */
  public function validate(mixed $value, Constraint $constraint): void {
    \assert($constraint instanceof PageVariantHasContentMarkerConstraint);

    // Accept a ComponentTreeItemList (content context), a config sequence, or
    // null (an empty tree, which has zero markers).
    $items = match (TRUE) {
      $value instanceof ComponentTreeItemList => $value->getValue(),
      \is_array($value) => $value,
      default => [],
    };

    $marker_count = self::countPageContentMarkers($items);

    if ($marker_count === 0) {
      $this->context->buildViolation($constraint->missingMessage)->addViolation();
    }
    elseif ($marker_count > 1) {
      $this->context->buildViolation($constraint->multipleMessage)
        ->setParameter('@count', (string) $marker_count)
        ->addViolation();
    }
  }

  /**
   * Counts the "Page content" markers in a component tree.
   *
   * Also used where constraints do not run, such as config import.
   *
   * @param array $items
   *   The component tree items: a list, or a config sequence keyed by
   *   component instance UUID.
   *
   * @return int
   *   The number of items whose component is the "Page content" marker.
   *
   * @see \Drupal\canvas\EventSubscriber\PageVariantConfigImportValidator
   */
  public static function countPageContentMarkers(array $items): int {
    return \count(\array_filter(
      \array_column(\array_values($items), 'component_id'),
      static fn (mixed $component_id): bool => $component_id === Marker::PAGE_CONTENT_COMPONENT_ID,
    ));
  }

}
