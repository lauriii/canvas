<?php

declare(strict_types=1);

namespace Drupal\canvas\EntityHandlers;

use Drupal\canvas\Entity\Component;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Session\AccountInterface;

/**
 * Defines the access control handler for Component config entities.
 *
 * Besides the operations of its parent, this handles the `use` operation: "may
 * add new instances of this component". `view` stays "may see this component",
 * which existing instances need, for example to show its name and props form.
 *
 * Modules restrict adding a component by returning FORBIDDEN for `use` from
 * hook_component_access(). Forbidding `view` hides the component entirely,
 * and then also forbids `use`.
 *
 * @see canvas.api.php
 * @see docs/adr/0035-separate-seeing-a-component-from-adding-new-instances.md
 */
final class ComponentAccessControlHandler extends ContentCreatorVisibleCanvasConfigEntityAccessControlHandler {

  /**
   * {@inheritdoc}
   */
  protected function checkAccess(EntityInterface $entity, $operation, AccountInterface $account): AccessResultInterface {
    \assert($entity instanceof Component);
    if ($operation !== 'use') {
      return parent::checkAccess($entity, $operation, $account);
    }

    // A disabled component is FORBIDDEN rather than NEUTRAL: core merges hook
    // results with this result using ::orIf(), so only FORBIDDEN keeps a hook
    // that returns ALLOWED for `use` from making a disabled component usable.
    // The status is the Site Builder's curation, which no module overrides.
    $status = $entity->status()
      ? AccessResult::allowed()
      : AccessResult::forbidden('Disabled components cannot be added.');
    // Requiring `view` makes a module that forbids `view` also forbid `use`.
    return $entity->access('view', $account, TRUE)
      ->andIf($status->addCacheableDependency($entity));
  }

}
