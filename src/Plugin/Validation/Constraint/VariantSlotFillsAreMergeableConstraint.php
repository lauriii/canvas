<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Attribute\HasNamedArguments;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * Validates that a content template's page variant slot fills can merge.
 *
 * Each fill's component instances must have UUIDs that do not occur in the
 * template's tree, in another fill, nor in the selected page variant's tree
 * (outside the default content that the fill replaces). Otherwise, rendering
 * falls back to the slot's default content.
 *
 * @see \Drupal\canvas\Entity\PageVariant::getFilledComponentTree()
 * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::injectSlotContent()
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ExposedSlotContentIsMergeableConstraint
 */
#[Constraint(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Page variant slot fills are mergeable', [], ['context' => 'Validation']),
)]
final class VariantSlotFillsAreMergeableConstraint extends SymfonyConstraint {

  public const string PLUGIN_ID = 'VariantSlotFillsAreMergeable';

  #[HasNamedArguments]
  public function __construct(
    // The violation message when a fill's component instances collide with
    // the template, another fill or the page variant.
    public string $message = 'The %slot page variant slot fill contains component instances that already exist in the content template, in another fill or in the page variant.',
    ?array $groups = NULL,
    mixed $payload = NULL,
  ) {
    parent::__construct(groups: $groups, payload: $payload);
  }

}
