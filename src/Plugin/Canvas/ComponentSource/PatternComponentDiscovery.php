<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\ComponentSource\ComponentCandidatesDiscoveryInterface;
use Drupal\canvas\Entity\Pattern;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;

/**
 * Discovers one linked pattern component per Pattern config entity.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent
 * @see \Drupal\canvas\Entity\Pattern::postSave()
 * @phpstan-import-type ComponentSourceSpecificId from \Drupal\canvas\ComponentSource\ComponentCandidatesDiscoveryInterface
 * @internal
 */
final class PatternComponentDiscovery implements ComponentCandidatesDiscoveryInterface {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): self {
    return new static(
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   *
   * @return array<ComponentSourceSpecificId, \Drupal\canvas\Entity\Pattern>
   */
  public function discover(): array {
    /** @var array<ComponentSourceSpecificId, \Drupal\canvas\Entity\Pattern> */
    return $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->loadMultiple();
  }

  /**
   * {@inheritdoc}
   */
  public function checkRequirements(string $source_specific_id): void {
    // Every pattern can be linked: its tree was validated when it was saved.
  }

  /**
   * {@inheritdoc}
   */
  public function computeComponentSettings(string $source_specific_id): array {
    // A linked pattern has no settings, so its version never changes.
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function computeInitialComponentProvider(string $source_specific_id): ?string {
    return NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function computeInitialComponentStatus(string $source_specific_id): bool {
    // @see ::computeCurrentComponentMetadata()
    $pattern = $this->discover()[$source_specific_id] ?? NULL;
    \assert($pattern instanceof Pattern, $source_specific_id);
    return $pattern->status();
  }

  /**
   * {@inheritdoc}
   */
  public function computeCurrentComponentMetadata(string $source_specific_id): array {
    $pattern = $this->discover()[$source_specific_id] ?? NULL;
    \assert($pattern instanceof Pattern, $source_specific_id);
    return [
      'label' => (string) $pattern->label(),
      // A disabled pattern is hidden from the patterns library and its API, so
      // its component is disabled too.
      'status' => $pattern->status(),
    ];
  }

  /**
   * {@inheritdoc}
   */
  public static function getComponentConfigEntityId(string $source_specific_component_id): string {
    return \sprintf('%s.%s', PatternComponent::SOURCE_PLUGIN_ID, $source_specific_component_id);
  }

  /**
   * {@inheritdoc}
   */
  public static function getSourceSpecificComponentId(string $component_id): string {
    $prefix = PatternComponent::SOURCE_PLUGIN_ID . '.';
    \assert(\str_starts_with($component_id, $prefix));
    return \substr($component_id, \strlen($prefix));
  }

}
