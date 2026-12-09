<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\PageVariantMigration;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\RequiredConfig;
use Drupal\Core\Config\Action\ConfigActionManager;
use Drupal\Core\DefaultContent\PreImportEvent;
use Drupal\Core\Recipe\RecipeAppliedEvent;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Ensures components are generated during and after recipe application.
 *
 * It also creates the locked config Canvas references by ID, which a recipe
 * that installs Canvas without importing its config does not create.
 *
 * @see \Drupal\canvas\RequiredConfig
 */
final class RecipeSubscriber implements EventSubscriberInterface {

  public function __construct(
    #[Autowire(service: 'plugin.manager.config_action')]
    private readonly ConfigActionManager $configActionManager,
    private readonly ComponentSourceManager $componentSourceManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    return [
      PreImportEvent::class => 'ensureComponentsExist',
      RecipeAppliedEvent::class => [
        ['onApply'],
        ['migrateSiteTemplate', PHP_INT_MIN],
      ],
    ];
  }

  /**
   * Generates Component config entities, during and after recipe application.
   */
  public function ensureComponentsExist(): void {
    // Generated Components and imported default content need the text formats
    // and image styles that Canvas references by ID.
    RequiredConfig::ensureExists();
    // A recipe routinely changes config that storable prop shapes depend on:
    // creating the first image MediaType changes the storable prop shape of
    // every image prop. Generation re-resolves those queued prop shapes, to
    // compute version hashes from the prop shapes this recipe leaves behind.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentDiscoveryBase::getPropsForComponentPlugin()
    $this->componentSourceManager->generateComponents();
    // Intrinsic marker components are not generated through discovery.
    PageVariantMigration::ensurePageContentMarker();
    Marker::ensureComponent(Marker::EMPTY_SLOT_LOCAL_ID);
  }

  /**
   * Reacts when a recipe is applied.
   *
   * @param \Drupal\Core\Recipe\RecipeAppliedEvent $event
   *   The event object.
   */
  public function onApply(RecipeAppliedEvent $event): void {
    $this->ensureComponentsExist();

    // Re-run any config actions that target Component entities.
    $items = array_filter(
      $event->recipe->config->config['actions'] ?? [],
      // @see \Drupal\canvas\Entity\Component
      fn (string $name): bool => str_starts_with($name, 'canvas.component.'),
      ARRAY_FILTER_USE_KEY,
    );
    foreach ($items as $name => $actions) {
      foreach ($actions as $action_id => $data) {
        $this->configActionManager->applyAction($action_id, $name, $data);
      }
    }
  }

  /**
   * Migrates page regions after all other recipe applied subscribers have run.
   *
   * Installing the page template component module rebuilds the container.
   * Running last prevents later subscribers from using the invalidated
   * container.
   *
   * @param \Drupal\Core\Recipe\RecipeAppliedEvent $event
   *   The event object.
   */
  public static function migrateSiteTemplate(RecipeAppliedEvent $event): void {
    if ($event->recipe->type === 'Site') {
      PageVariantMigration::migrateDefaultTheme();
    }
  }

}
