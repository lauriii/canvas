<?php

declare(strict_types=1);

namespace Drupal\canvas_e2e_support\Controller;

use Drupal\Core\Controller\ControllerBase;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * Saves field values to the Live copy of an entity, outside any workspace.
 *
 * Stands in for the edits conflict detection must notice: Drush, config
 * sync, another site's entity form. The Canvas content API saves into the
 * active workspace, so it can't produce an external edit.
 */
class LiveEntityController extends ControllerBase {

  public function __construct(
    private readonly WorkspaceManagerInterface $workspaceManager,
  ) {
  }

  public function updateLive(string $entity_type, string $entity_id, Request $request): JsonResponse {
    $values = \json_decode($request->getContent(), TRUE);
    \assert(\is_array($values));
    $storage = $this->entityTypeManager()->getStorage($entity_type);
    $revision_id = $this->workspaceManager->executeOutsideWorkspace(static function () use ($storage, $entity_id, $values): string|int|null {
      $entity = $storage->loadUnchanged($entity_id);
      \assert($entity instanceof ContentEntityInterface);
      foreach ($values as $field => $value) {
        $entity->set($field, $value);
      }
      $entity->setNewRevision();
      $entity->save();
        return $entity->getRevisionId();
    });
    return new JsonResponse(['revision_id' => $revision_id]);
  }

}
