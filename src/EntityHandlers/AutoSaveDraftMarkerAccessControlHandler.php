<?php

declare(strict_types=1);

namespace Drupal\canvas\EntityHandlers;

use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityAccessControlHandler;
use Drupal\Core\Entity\EntityHandlerInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\workspaces\WorkspaceInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Access control for draft markers: viewing one is viewing its workspace.
 *
 * A marker stands for a draft in one workspace, so whoever may view that
 * workspace may see the marker listed in core's Workspaces screens. Every other
 * operation falls back to the `administer workspaces` permission; Canvas itself
 * creates and deletes markers without an access check.
 *
 * @see \Drupal\canvas\Entity\AutoSaveDraftMarker
 * @see \Drupal\workspaces\Provider\WorkspaceProviderBase::checkAccess()
 */
final class AutoSaveDraftMarkerAccessControlHandler extends EntityAccessControlHandler implements EntityHandlerInterface {

  public function __construct(
    EntityTypeInterface $entity_type,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {
    parent::__construct($entity_type);
  }

  public static function createInstance(ContainerInterface $container, EntityTypeInterface $entity_type): static {
    return new static(
      $entity_type,
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  protected function checkAccess(EntityInterface $entity, $operation, AccountInterface $account): AccessResultInterface {
    \assert($entity instanceof AutoSaveDraftMarker);
    if ($operation !== 'view') {
      return parent::checkAccess($entity, $operation, $account);
    }
    $workspace = $this->entityTypeManager->getStorage('workspace')->load($entity->getWorkspaceId());
    if (!$workspace instanceof WorkspaceInterface) {
      // The workspace is gone: nothing left to mirror.
      return parent::checkAccess($entity, $operation, $account);
    }
    $access = $workspace->access('view', $account, TRUE);
    \assert($access instanceof AccessResultInterface);
    return AccessResult::allowedIf($access->isAllowed())
      ->addCacheableDependency($access)
      ->addCacheableDependency($workspace);
  }

}
