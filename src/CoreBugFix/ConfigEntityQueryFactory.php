<?php

declare(strict_types=1);

namespace Drupal\canvas\CoreBugFix;

use Drupal\Core\Config\Entity\Query\QueryFactory;
use Drupal\Core\Entity\EntityTypeInterface;

/**
 * @internal
 *
 * @todo When Drupal core includes https://www.drupal.org/i/2862699: remove this class
 */
final class ConfigEntityQueryFactory extends QueryFactory {

  /**
   * {@inheritdoc}
   */
  public function get(EntityTypeInterface $entity_type, $conjunction) {
    return new ConfigEntityQuery($entity_type, $conjunction, $this->configFactory, $this->keyValueFactory, $this->namespaces);
  }

}
