<?php

declare(strict_types=1);

namespace Drupal\canvas_oauth\EventSubscriber;

use Drupal\Core\DefaultContent\PreEntityImportEvent;
use Drupal\Core\Recipe\RecipeRunner;
use Drupal\simple_oauth\Entity\Oauth2Scope;
use Drupal\simple_oauth\Oauth2ScopeProviderInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Adds site-specific media scopes to the CLI setup recipe's consumers.
 */
final readonly class CliSetupRecipeSubscriber implements EventSubscriberInterface {

  private const array CONSUMER_SCOPE_FIELDS = [
    '9a1724a1-6a79-4819-87e3-871542db531b' => ['scopes', 'client_credentials'],
    'd19602b1-e2fa-4333-8870-89f99b3cbfb1' => ['authorization_code_scopes', 'authorization_code'],
  ];

  public function __construct(
    #[Autowire(service: 'simple_oauth.oauth2_scope.provider')]
    private Oauth2ScopeProviderInterface $scopeProvider,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    return [PreEntityImportEvent::class => 'addMediaScopesToDefaultConsumers'];
  }

  /**
   * Adds the media scopes created during the recipe's configuration step.
   */
  public function addMediaScopesToDefaultConsumers(PreEntityImportEvent $event): void {
    if ($event->metadata['entity_type'] !== 'consumer' || !RecipeRunner::isApplying()) {
      return;
    }
    $scope_field = self::CONSUMER_SCOPE_FIELDS[$event->metadata['uuid']] ?? NULL;
    if ($scope_field === NULL) {
      return;
    }
    [$field, $grant_type] = $scope_field;
    $scopes = $event->data['default'][$field] ?? [];
    $existing_scope_ids = array_column($scopes, 'scope_id');

    foreach ($this->scopeProvider->loadByGrantType($grant_type) as $scope) {
      $scope_id = (string) $scope->id();
      if ($scope instanceof Oauth2Scope
        && str_starts_with($scope_id, 'canvas_media_')
        && str_ends_with($scope_id, '_create')
        && \in_array('canvas_oauth', $scope->getDependencies()['module'] ?? [], TRUE)
        && !\in_array($scope_id, $existing_scope_ids, TRUE)) {
        $scopes[] = ['scope_id' => $scope_id];
      }
    }
    $event->data['default'][$field] = $scopes;
  }

}
