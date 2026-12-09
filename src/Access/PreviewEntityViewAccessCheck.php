<?php

declare(strict_types=1);

namespace Drupal\canvas\Access;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Routing\Access\AccessInterface;
use Drupal\Core\Session\AccountInterface;

/**
 * Checks access to the preview entity of a content template route.
 *
 * A saved preview entity needs view access. The unsaved sample entity is not
 * content anyone wrote: it needs the permission to administer content
 * templates instead. The routes also require update access to the content
 * template, which requires that same permission.
 *
 * @see \Drupal\canvas\SampleEntityGenerator
 */
final class PreviewEntityViewAccessCheck implements AccessInterface {

  public function access(ContentEntityInterface $preview_entity, AccountInterface $account): AccessResultInterface {
    if ($preview_entity->isNew()) {
      return AccessResult::allowedIfHasPermission($account, ContentTemplate::ADMIN_PERMISSION);
    }
    return $preview_entity->access('view', $account, TRUE);
  }

}
