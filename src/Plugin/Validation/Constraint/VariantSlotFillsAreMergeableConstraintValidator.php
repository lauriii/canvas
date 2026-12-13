<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Exception\SubtreeInjectionException;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait;
use Drupal\Core\Entity\Plugin\DataType\EntityAdapter;
use Drupal\Core\TypedData\ComplexDataInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;

/**
 * Validates the `VariantSlotFillsAreMergeable` constraint.
 *
 * Merges in the same order as rendering, so a collision with an earlier fill
 * is reported on the later fill.
 */
final class VariantSlotFillsAreMergeableConstraintValidator extends ConstraintValidator {

  use ComponentTreeItemListInstantiatorTrait;

  /**
   * {@inheritdoc}
   */
  public function validate(mixed $value, Constraint $constraint): void {
    \assert($constraint instanceof VariantSlotFillsAreMergeableConstraint);
    if (!\is_array($value) || $value === []) {
      return;
    }
    $root = $this->context->getRoot();
    if ($root instanceof EntityAdapter) {
      $template = $root->getEntity();
      if (!$template instanceof ContentTemplate) {
        return;
      }
      $tree = $template->getComponentTree()->getValue();
      $page_variant = $template->getPageVariant();
    }
    elseif ($root instanceof ComplexDataInterface) {
      // Typed config validation, for example of a template merged with its
      // translation overrides. The data validated can differ from the stored
      // template, so it is read from the validated data, not loaded.
      $tree = $root->get('component_tree')->getValue() ?? [];
      $page_variant = $root->get('page_variant')->getValue();
    }
    else {
      return;
    }

    // The template's tree renders in the same editor as its fills.
    $seen = \array_fill_keys(\array_filter(\array_column($tree, 'uuid'), \is_string(...)), TRUE);
    // Only the slots that the selected variant exposes render a fill.
    $variant = \is_string($page_variant) ? PageVariant::load($page_variant) : NULL;
    $exposed_slots = $variant?->getExposedSlots() ?? [];
    $variant_tree = $variant?->getComponentTree();

    \ksort($value);
    foreach ($value as $slot => $fill) {
      if (!\is_array($fill)) {
        continue;
      }
      $uuids = \array_filter(\array_column($fill, 'uuid'), \is_string(...));
      $collides = \array_intersect_key(\array_fill_keys($uuids, TRUE), $seen) !== [];
      if (!$collides && $variant_tree !== NULL && isset($exposed_slots[$slot])) {
        $list = $this->createDanglingComponentTreeItemList();
        $list->setValue(\array_values($fill));
        try {
          $variant_tree->injectSlotContent($exposed_slots[$slot]['component_uuid'], $exposed_slots[$slot]['slot_name'], $list);
        }
        catch (SubtreeInjectionException) {
          $collides = TRUE;
        }
      }
      if ($collides) {
        $this->context->buildViolation($constraint->message)
          ->setParameter('%slot', (string) $slot)
          ->atPath((string) $slot)
          ->addViolation();
      }
      $seen += \array_fill_keys($uuids, TRUE);
    }
  }

}
