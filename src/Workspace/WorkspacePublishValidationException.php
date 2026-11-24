<?php

declare(strict_types=1);

namespace Drupal\canvas\Workspace;

use Drupal\canvas\Entity\EntityConstraintViolationList;
use Drupal\Core\Entity\EntityInterface;
use Drupal\workspaces\WorkspacePublishException;

/**
 * Thrown when validation of Workspace items fails during publishing.
 *
 * Carries one violation list per offending item. Extends core's
 * WorkspacePublishException so the publish form shows the message, which names
 * every item. A catch of this class must come before a catch of the parent:
 * the Canvas publish API answers this one with a 422 per item, and any other
 * refusal with a 409.
 *
 * @todo Workspaces MR 14: Move this class to Drupal\canvas\Exception\Workspace, the folder Canvas keeps its exceptions in. https://git.drupalcode.org/project/canvas/-/work_items/3592246
 *
 * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
 */
final class WorkspacePublishValidationException extends WorkspacePublishException {

  /**
   * The message every publish refusal starts with; the item details follow.
   */
  public const string MESSAGE = 'The workspace cannot be published because some of its items are invalid.';

  /**
   * @param list<\Symfony\Component\Validator\ConstraintViolationListInterface> $violationSets
   */
  public function __construct(
    public readonly array $violationSets,
    string $message = '',
  ) {
    parent::__construct($message === '' ? self::describe($violationSets) : $message);
  }

  /**
   * Names every offending item in the message.
   *
   * Core's publish form and Drush only show or log getMessage(), so the
   * per-item detail must be in it for those surfaces to say what blocked the
   * publish.
   *
   * @param list<\Symfony\Component\Validator\ConstraintViolationListInterface> $violation_sets
   */
  private static function describe(array $violation_sets): string {
    $lines = [];
    foreach ($violation_sets as $violations) {
      foreach ($violations as $violation) {
        $item = $violations instanceof EntityConstraintViolationList ? $violations->entity : $violation->getRoot();
        $lines[] = \implode(': ', \array_filter([
          $item instanceof EntityInterface ? (string) ($item->label() ?? $item->id()) : NULL,
          $violation->getPropertyPath(),
          \strip_tags((string) $violation->getMessage()),
        ], static fn (?string $part): bool => $part !== NULL && $part !== ''));
      }
    }
    return self::MESSAGE
      . ($lines === [] ? '' : ' ' . \implode('; ', $lines));
  }

  /**
   * @return list<\Symfony\Component\Validator\ConstraintViolationListInterface>
   */
  public function getViolationSets(): array {
    return $this->violationSets;
  }

}
