<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Core\Entity\EntityTypeManagerInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Injects the entity type manager into an adapter of Canvas.
 *
 * @see \Drupal\Core\Plugin\ContainerFactoryPluginInterface
 *
 * @internal
 *   Not part of the adapter API: an adapter of another module that needs a
 *   service implements \Drupal\Core\Plugin\ContainerFactoryPluginInterface.
 */
trait EntityTypeManagerDependentAdapterTrait {

  public function __construct(
    array $configuration,
    $plugin_id,
    $plugin_definition,
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(EntityTypeManagerInterface::class)
    );
  }

}
