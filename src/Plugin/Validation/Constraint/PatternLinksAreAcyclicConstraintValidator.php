<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent;
use Drupal\Core\Entity\Plugin\DataType\ConfigEntityAdapter;
use Drupal\Core\TypedData\ComplexDataInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;

/**
 * Validates that a pattern's tree does not lead back to the pattern.
 *
 * The other patterns are read as saved. Their drafts are not considered: a
 * draft is validated when it is published.
 */
final class PatternLinksAreAcyclicConstraintValidator extends ConstraintValidator {

  /**
   * {@inheritdoc}
   */
  public function validate(mixed $value, Constraint $constraint): void {
    \assert($constraint instanceof PatternLinksAreAcyclicConstraint);
    if (!\is_array($value) || $value === []) {
      return;
    }
    $root = $this->context->getRoot();
    $pattern_id = match (TRUE) {
      $root instanceof ConfigEntityAdapter => $root->getEntity()->id(),
      $root instanceof ComplexDataInterface => $root->get('id')->getValue(),
      default => NULL,
    };
    if (!\is_string($pattern_id) || $pattern_id === '') {
      return;
    }
    $chain = self::findCycle($pattern_id, $value, static function (string $id): ?array {
      $tree = Pattern::load($id)?->get('component_tree');
      return \is_array($tree) ? $tree : NULL;
    });
    if ($chain !== NULL) {
      $this->context->buildViolation($constraint->message)
        ->setParameter('%pattern', $pattern_id)
        ->setParameter('@chain', \implode(' → ', $chain))
        ->addViolation();
    }
  }

  /**
   * Finds a chain of linked patterns that leads back to the given pattern.
   *
   * Also used where constraints do not run, such as config import.
   *
   * @param string $pattern_id
   *   The ID of the pattern whose tree is checked.
   * @param array $tree
   *   That pattern's component tree items.
   * @param callable(string): ?array $load_tree
   *   Returns the component tree items of another pattern, or NULL if it does
   *   not exist.
   *
   * @return list<string>|null
   *   The pattern IDs from the given pattern back to it, such as `['a', 'b',
   *   'a']`, or NULL if the tree does not lead back to the pattern.
   *
   * @see \Drupal\canvas\EventSubscriber\PageVariantConfigImportValidator
   */
  public static function findCycle(string $pattern_id, array $tree, callable $load_tree): ?array {
    $visited = [];
    $walk = static function (array $tree, array $chain) use (&$walk, &$visited, $pattern_id, $load_tree): ?array {
      foreach (PatternComponent::linkedPatternIds($tree) as $linked_id) {
        if ($linked_id === $pattern_id) {
          return [...$chain, $linked_id];
        }
        if (isset($visited[$linked_id])) {
          continue;
        }
        $visited[$linked_id] = TRUE;
        $linked_tree = $load_tree($linked_id);
        if (\is_array($linked_tree) && ($cycle = $walk($linked_tree, [...$chain, $linked_id])) !== NULL) {
          return $cycle;
        }
      }
      return NULL;
    };
    return $walk($tree, [$pattern_id]);
  }

}
