<?php

declare(strict_types=1);

namespace Drupal\canvas\EntityHandlers;

use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\Audit\RevisionAuditEnum;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Folder;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Config\ConfigManagerInterface;
use Drupal\Core\Config\Entity\ConfigEntityDependency;
use Drupal\Core\Config\Entity\ConfigEntityTypeInterface;
use Drupal\Core\Entity\EntityAccessControlHandler;
use Drupal\Core\Entity\EntityHandlerInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

class CanvasConfigEntityAccessControlHandler extends EntityAccessControlHandler implements EntityHandlerInterface {

  public function __construct(
    EntityTypeInterface $entity_type,
    protected ConfigManagerInterface $configManager,
    protected EntityTypeManagerInterface $entityTypeManager,
  ) {
    parent::__construct($entity_type);
  }

  public static function createInstance(ContainerInterface $container, EntityTypeInterface $entity_type) {
    // @phpstan-ignore-next-line
    return new static(
      $entity_type,
      $container->get(ConfigManagerInterface::class),
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  protected function checkAccess(EntityInterface $entity, $operation, AccountInterface $account): AccessResultInterface {
    if ($operation !== 'delete') {
      return parent::checkAccess($entity, $operation, $account);
    }
    // Find any component config entities that depend on this entity.
    $dependent_entities = $this->configManager->getConfigDependencyManager()->getDependentEntities('config', $entity->getConfigDependencyName());
    if (\count($dependent_entities) === 0) {
      // There are no dependent entities so we can defer to the parent.
      return parent::checkAccess($entity, $operation, $account);
    }
    $adminPermission = $this->entityType->getAdminPermission();
    \assert(\is_string($adminPermission));
    // There are dependent entities, but we want to exclude the entity types
    // whose entities implement ::onDependencyRemoval() and can react to this
    // entity being deleted without requiring the deletion to be blocked.
    $ignorable_prefixes = \array_map(
      function (string $entity_type_id): string {
        $entity_type = $this->entityTypeManager->getDefinition($entity_type_id);
        \assert($entity_type instanceof ConfigEntityTypeInterface);
        return $entity_type->getConfigPrefix();
      },
      static::getEntityTypesAllowedToDependOnDeletedEntities(),
    );

    // Filter out the ignorable dependent entities.
    $ignorable_config_entities = \array_filter($dependent_entities, static fn (ConfigEntityDependency $dependent_entity) => (bool) \array_filter($ignorable_prefixes, static fn (string $prefix) => \str_starts_with($dependent_entity->getConfigDependencyName(), $prefix)));
    $dependent_entities = \array_diff_key($dependent_entities, $ignorable_config_entities);

    // Prevent deletion if additional dependent entities exist.
    return AccessResult::forbiddenIf(count($dependent_entities) > 0, \sprintf('There is other configuration depending on this %s.', $this->getSingularLabel($entity)))
      ->orIf(AccessResult::allowedIfHasPermission($account, $adminPermission));
  }

  /**
   * Gets the noun that access reasons use for the entity.
   *
   * @param \Drupal\Core\Entity\EntityInterface $entity
   *   The entity.
   *
   * @return string
   *   The noun, for example "pattern".
   */
  protected function getSingularLabel(EntityInterface $entity): string {
    return (string) $this->entityType->getSingularLabel();
  }

  /**
   * Forbids deleting the source of a component that is in use.
   *
   * Deleting it would make the component use the fallback source.
   *
   * @param \Drupal\canvas\Audit\ComponentAudit $component_audit
   *   The component audit service.
   * @param \Drupal\canvas\Entity\Component $component
   *   The component whose source is being deleted.
   * @param string $label
   *   The kind of component, for the reason, for example "code component".
   *
   * @return \Drupal\Core\Access\AccessResultInterface
   *   Forbidden if the component is in use, neutral otherwise.
   *
   * @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
   */
  protected static function forbiddenIfComponentInUse(ComponentAudit $component_audit, Component $component, string $label): AccessResultInterface {
    // *First* check usages in auto-save, because that tends to require far
    // less I/O. A forward (pending, non-default) revision counts as a usage
    // too: publishing it (for example from a workspace) must not end up
    // rendering the fallback for a deleted component.
    return AccessResult::forbiddenIf(
      $component_audit->hasUsages($component, RevisionAuditEnum::AutoSave),
      \sprintf('This %s is in use in a Canvas auto-save and cannot be deleted.', $label)
    )->orIf(AccessResult::forbiddenIf(
      $component_audit->hasUsages($component, RevisionAuditEnum::Default),
      \sprintf('This %s is in use in a default revision and cannot be deleted.', $label)
    ))->orIf(AccessResult::forbiddenIf(
      $component_audit->hasUsages($component, RevisionAuditEnum::Latest),
      \sprintf('This %s is in use in the latest revision and cannot be deleted.', $label)
    ));
  }

  /**
   * The config entity types whose dependents do not block a deletion.
   *
   * Entities of these types implement ::onDependencyRemoval() and gracefully
   * update themselves when an entity they depend on is deleted.
   *
   * @return string[]
   *   Config entity type IDs.
   *
   * @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
   * @see \Drupal\canvas\Entity\Folder::onDependencyRemoval()
   */
  protected static function getEntityTypesAllowedToDependOnDeletedEntities(): array {
    return [Component::ENTITY_TYPE_ID, Folder::ENTITY_TYPE_ID];
  }

}
