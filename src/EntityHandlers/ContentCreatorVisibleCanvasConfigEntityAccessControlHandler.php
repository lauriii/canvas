<?php

declare(strict_types=1);

namespace Drupal\canvas\EntityHandlers;

use Drupal\canvas\Access\CanvasUiAccessCheck;
use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Config\ConfigManagerInterface;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Session\AccountInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

class ContentCreatorVisibleCanvasConfigEntityAccessControlHandler extends CanvasConfigEntityAccessControlHandler {

  protected $viewLabelOperation = TRUE;

  final public function __construct(
    EntityTypeInterface $entity_type,
    ConfigManagerInterface $configManager,
    EntityTypeManagerInterface $entityTypeManager,
    protected CanvasUiAccessCheck $canvasUiAccessCheck,
    protected ComponentAudit $componentAudit,
  ) {
    parent::__construct($entity_type, $configManager, $entityTypeManager);
  }

  public static function createInstance(ContainerInterface $container, EntityTypeInterface $entity_type) {
    return new static(
      $entity_type,
      $container->get(ConfigManagerInterface::class),
      $container->get(EntityTypeManagerInterface::class),
      $container->get(CanvasUiAccessCheck::class),
      $container->get(ComponentAudit::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  protected function checkAccess(EntityInterface $entity, $operation, AccountInterface $account): AccessResultInterface {
    \assert($entity instanceof ConfigEntityInterface);
    return match($operation) {
      // We allow viewing the label of these entities if the user has access to
      // Canvas to allow them to be published.
      'view label' => $this->canvasUiAccessCheck->access($account)->addCacheableDependency($entity),
      // We allow viewing these entities if the user has access to Canvas, and
      // their status is enabled.
      'view' => $this->canvasUiAccessCheck->access($account)->andIf(AccessResult::allowedIf($entity->status())
        ->addCacheableDependency($entity)),
      // The empty slot marker always stays disabled.
      // @see \Drupal\canvas\Entity\Component::preSave()
      'enable' => AccessResult::forbiddenIf($entity instanceof Component && $entity->id() === Marker::EMPTY_SLOT_COMPONENT_ID, 'The empty slot marker cannot be enabled.')
        ->orIf(parent::checkAccess($entity, $operation, $account)),
      // A synced pattern is the source of its no-code component.
      'delete' => $entity instanceof Pattern && $entity->isSynced()
        ? $this->checkSyncedPatternDeleteAccess($entity, $account)
        : parent::checkAccess($entity, $operation, $account),
      default => parent::checkAccess($entity, $operation, $account),
    };
  }

  /**
   * {@inheritdoc}
   */
  protected function getSingularLabel(EntityInterface $entity): string {
    // Users see a synced pattern as a component.
    // @see docs/adr/0031-no-code-components-are-synced-patterns.md
    return $entity instanceof Pattern && $entity->isSynced() ? 'component' : parent::getSingularLabel($entity);
  }

  /**
   * Forbids deleting a synced pattern while its no-code component is in use.
   *
   * @see docs/adr/0031-no-code-components-are-synced-patterns.md
   */
  private function checkSyncedPatternDeleteAccess(Pattern $pattern, AccountInterface $account): AccessResultInterface {
    $parent_result = parent::checkAccess($pattern, 'delete', $account);
    $component = Component::load(NoCodeDiscovery::getComponentConfigEntityId((string) $pattern->id()));
    // Inspect usage last, as for code components: this keeps the config
    // dependencies reason, and avoids the more expensive audit when possible.
    if (!$parent_result->isAllowed() || !$component instanceof Component) {
      return $parent_result;
    }
    return $parent_result->orIf(self::forbiddenIfComponentInUse($this->componentAudit, $component, 'component'));
  }

}
