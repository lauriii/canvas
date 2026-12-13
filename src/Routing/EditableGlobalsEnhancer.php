<?php

declare(strict_types=1);

namespace Drupal\canvas\Routing;

use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\RequiredConfig;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Routing\EnhancerInterface;
use Drupal\Core\Session\AccountInterface;
use Symfony\Component\HttpFoundation\Request;

/**
 * Creates the global AssetLibrary and BrandKit before an API request loads one.
 *
 * A recipe may install Canvas without importing them. The config API routes
 * upcast `canvas_config_entity` before the controller runs, so a missing global
 * would be a 404. This runs before parameter conversion, and only for users who
 * may administer that entity type.
 *
 * @see \Drupal\canvas\RequiredConfig::ensureEditableGlobalsExist()
 * @see \Drupal\Core\Routing\Enhancer\ParamConversionEnhancer
 *
 * @internal
 */
final readonly class EditableGlobalsEnhancer implements EnhancerInterface {

  /**
   * The entity types that have an editable global entity.
   */
  private const array ENTITY_TYPE_IDS = [
    AssetLibrary::ENTITY_TYPE_ID,
    BrandKit::ENTITY_TYPE_ID,
  ];

  public function __construct(
    private AccountInterface $currentUser,
    private EntityTypeManagerInterface $entityTypeManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public function enhance(array $defaults, Request $request): array {
    $entity_type_id = $defaults['canvas_config_entity_type_id'] ?? NULL;
    if (($defaults['canvas_config_entity'] ?? NULL) !== 'global' || !\in_array($entity_type_id, self::ENTITY_TYPE_IDS, TRUE)) {
      return $defaults;
    }
    $admin_permission = $this->entityTypeManager->getDefinition($entity_type_id)?->getAdminPermission();
    if (\is_string($admin_permission) && $this->currentUser->hasPermission($admin_permission)) {
      RequiredConfig::ensureEditableGlobalsExist();
    }
    return $defaults;
  }

}
