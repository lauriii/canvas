<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Validation\Attribute\Constraint;
use Symfony\Component\Validator\Constraint as SymfonyConstraint;

/**
 * Forbids a pattern to link to itself, directly or through other patterns.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent
 */
#[Constraint(
  id: 'PatternLinksAreAcyclic',
  label: new TranslatableMarkup('Pattern does not link to itself', [], ['context' => 'Validation']),
)]
final class PatternLinksAreAcyclicConstraint extends SymfonyConstraint {

  public string $message = 'The %pattern pattern cannot contain itself as a linked pattern: @chain.';

}
