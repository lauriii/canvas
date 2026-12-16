<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Canvas\ComponentSource;

use Drupal\canvas\Attribute\ComponentSource;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceBase;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Logger\LoggerChannelInterface;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * Places a Pattern by reference: a "linked pattern".
 *
 * Inserting a pattern normally copies its component tree into the host tree,
 * so later changes to the pattern do not reach earlier copies. A component of
 * this source instead renders the pattern's current tree wherever it is
 * placed. Each Pattern config entity gets one Component config entity,
 * `pattern.<pattern ID>`, created and updated when the pattern is saved.
 *
 * A linked pattern has no settings, no explicit inputs and no slots, so its
 * version never changes. It depends on its Pattern: deleting a pattern that is
 * still linked somewhere switches the Component to the `fallback` source.
 *
 * In previews, a pattern renders its validated auto-saved draft, and its own
 * components render without the annotations that make them selectable: the
 * editor treats a linked pattern as one leaf.
 *
 * A pattern may not link to itself, directly or through other patterns. The
 * PatternLinksAreAcyclic constraint and the config import validator reject
 * such trees; rendering also stops at a cycle, for trees that bypassed both.
 *
 * Patterns are not translatable, so a linked pattern may not be placed in a
 * tree whose content can be translated.
 *
 * @see docs/adr/0040-linked-patterns-are-a-component-source.md
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponentDiscovery
 * @see \Drupal\canvas\Plugin\Validation\Constraint\PatternLinksAreAcyclicConstraint
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
 * @see \Drupal\canvas\EventSubscriber\PageVariantConfigImportValidator
 */
#[ComponentSource(
  id: self::SOURCE_PLUGIN_ID,
  label: new TranslatableMarkup('Linked pattern'),
  supportsImplicitInputs: FALSE,
  discovery: PatternComponentDiscovery::class,
)]
final class PatternComponent extends ComponentSourceBase implements ContainerFactoryPluginInterface {

  public const string SOURCE_PLUGIN_ID = 'pattern';

  /**
   * How many linked patterns may render inside each other.
   */
  public const int MAX_DEPTH = 10;

  /**
   * The IDs of the linked patterns being rendered, outermost first.
   *
   * Rendering a linked pattern builds the render arrays of its components
   * right away, including those of the linked patterns it contains, so this
   * stack holds the current chain of linked patterns.
   *
   * @var list<string>
   */
  private static array $renderStack = [];

  public function __construct(
    array $configuration,
    string $plugin_id,
    array $plugin_definition,
    private readonly EntityTypeManagerInterface $entityTypeManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly LoggerChannelInterface $logger,
  ) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container, array $configuration, $plugin_id, $plugin_definition): static {
    return new static(
      $configuration,
      $plugin_id,
      $plugin_definition,
      $container->get(EntityTypeManagerInterface::class),
      $container->get(AutoSaveManager::class),
      $container->get('logger.channel.canvas'),
    );
  }

  /**
   * Whether a component config entity ID is a linked pattern.
   */
  public static function isLinkedPatternComponentId(mixed $component_id): bool {
    return \is_string($component_id) && \str_starts_with($component_id, self::SOURCE_PLUGIN_ID . '.');
  }

  /**
   * Lists the IDs of the patterns that a component tree links to.
   *
   * @param array $items
   *   The component tree items: a list, or a config sequence keyed by
   *   component instance UUID.
   *
   * @return list<string>
   *   The linked pattern IDs, each once, in tree order.
   */
  public static function linkedPatternIds(array $items): array {
    $ids = [];
    foreach (\array_column(\array_values($items), 'component_id') as $component_id) {
      if (self::isLinkedPatternComponentId($component_id)) {
        $ids[] = \substr($component_id, \strlen(self::SOURCE_PLUGIN_ID . '.'));
      }
    }
    return \array_values(\array_unique($ids));
  }

  /**
   * Whether a component tree's host is content that can be translated.
   *
   * Linked patterns may not be placed in such a tree, because patterns are not
   * translatable. The tree structure validator refuses them there, and the
   * layout API advertises that refusal to the editor.
   *
   * @param \Drupal\Core\Entity\EntityTypeBundleInfoInterface $bundle_info
   *   The bundle info service.
   * @param \Drupal\Core\Entity\EntityInterface|null $host
   *   The entity that holds the tree.
   *
   * @return bool
   *   TRUE for content of a translatable bundle, including a Canvas page, and
   *   for a content template for such a bundle.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
   * @see \Drupal\canvas\Editor\LayoutCapabilities::compute()
   */
  public static function isTranslatableHost(EntityTypeBundleInfoInterface $bundle_info, ?EntityInterface $host): bool {
    if ($host instanceof FieldableEntityInterface) {
      return self::isTranslatableBundle($bundle_info, $host->getEntityTypeId(), $host->bundle());
    }
    if ($host instanceof ContentTemplate) {
      return self::isTranslatableBundle($bundle_info, $host->getTargetEntityTypeId(), $host->getTargetBundle());
    }
    return FALSE;
  }

  /**
   * Whether content of the given bundle can be translated.
   *
   * @see \Drupal\Core\Entity\ContentEntityBase::isTranslatable()
   */
  private static function isTranslatableBundle(EntityTypeBundleInfoInterface $bundle_info, string $entity_type_id, string $bundle): bool {
    return !empty($bundle_info->getBundleInfo($entity_type_id)[$bundle]['translatable']);
  }

  /**
   * The ID of the linked pattern.
   */
  private function getPatternId(): string {
    \assert(\is_string($this->configuration['local_source_id']));
    return $this->configuration['local_source_id'];
  }

  /**
   * Loads the linked pattern, if it exists.
   */
  private function loadPattern(): ?Pattern {
    $pattern = $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->load($this->getPatternId());
    return $pattern instanceof Pattern ? $pattern : NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function isBroken(): bool {
    return $this->loadPattern() === NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function getReferencedPluginClass(): ?string {
    // A linked pattern is backed by a config entity, not by a plugin.
    return NULL;
  }

  /**
   * {@inheritdoc}
   */
  public function getComponentDescription(): TranslatableMarkup {
    $pattern = $this->loadPattern();
    return $pattern === NULL
      ? new TranslatableMarkup('Missing linked pattern')
      : new TranslatableMarkup('Linked pattern: %name', ['%name' => $pattern->label()]);
  }

  /**
   * {@inheritdoc}
   */
  public function renderComponent(array $inputs, array $slot_definitions, string $componentUuid, bool $isPreview): array {
    $pattern = $this->loadPattern();
    if ($pattern === NULL) {
      return [];
    }
    $pattern_id = $this->getPatternId();
    if (\in_array($pattern_id, self::$renderStack, TRUE) || \count(self::$renderStack) >= self::MAX_DEPTH) {
      $this->logger->warning('The linked pattern %pattern was not rendered, because it is nested in itself or too deeply: @chain.', [
        '%pattern' => $pattern_id,
        '@chain' => \implode(' → ', [...self::$renderStack, $pattern_id]),
      ]);
      $build = [];
      CacheableMetadata::createFromObject($pattern)->applyTo($build);
      return $build;
    }

    if ($isPreview) {
      $pattern = $this->resolvePreviewPattern($pattern);
    }
    self::$renderStack[] = $pattern_id;
    try {
      // Render as on the live site, so the pattern's components carry no
      // annotations: the editor selects the linked pattern as a whole.
      return $pattern->getComponentTree()->toRenderable($pattern, FALSE);
    }
    finally {
      \array_pop(self::$renderStack);
    }
  }

  /**
   * Returns the pattern that a preview renders: its draft, if that is valid.
   *
   * Auto-saves are written without validation, so an invalid draft is ignored
   * and the saved pattern renders instead.
   *
   * @see \Drupal\canvas\PageVariantResolver::resolvePreviewVariant()
   */
  private function resolvePreviewPattern(Pattern $pattern): Pattern {
    $draft = $this->autoSaveManager->getAutoSaveEntity($pattern)->entity;
    if ($draft instanceof Pattern && \count($draft->getTypedData()->validate()) === 0) {
      return $draft;
    }
    return $pattern;
  }

  /**
   * {@inheritdoc}
   */
  public function requiresExplicitInput(): bool {
    return FALSE;
  }

  /**
   * {@inheritdoc}
   */
  public function getDefaultExplicitInput(bool $only_required = FALSE): array {
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function getExplicitInput(string $uuid, ComponentTreeItem $item, ?FieldableEntityInterface $host_entity = NULL): array {
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function hydrateComponent(array $explicit_input, array $slot_definitions, array $active_required_explicit_inputs): array {
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function inputToClientModel(array $explicit_input): array {
    return ['resolved' => []];
  }

  /**
   * {@inheritdoc}
   */
  public function getClientSideInfo(Component $component): array {
    return [
      'build' => [],
      'metadata' => [
        'slots' => [],
      ],
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function buildComponentInstanceForm(
    array $form,
    FormStateInterface $form_state,
    Component $component,
    string $component_instance_uuid = '',
    array $inputValues = [],
    ?EntityInterface $entity = NULL,
    array $settings = [],
  ): array {
    // A linked pattern is edited in the pattern editor, not per instance.
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function clientModelToInput(string $component_instance_uuid, Component $component, array $client_model, ?FieldableEntityInterface $host_entity, ?ConstraintViolationListInterface $violations = NULL): array {
    return [];
  }

  /**
   * {@inheritdoc}
   */
  public function validateComponentInput(array $inputValues, string $component_instance_uuid, ?FieldableEntityInterface $entity): ConstraintViolationListInterface {
    // A linked pattern has no inputs to validate.
    return new ConstraintViolationList();
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(): array {
    return [
      'config' => [
        'canvas.' . Pattern::ENTITY_TYPE_ID . '.' . $this->getPatternId(),
      ],
      'module' => ['canvas'],
    ];
  }

  /**
   * {@inheritdoc}
   */
  protected function getExplicitInputDefinitions(): array {
    // A linked pattern has no explicit inputs.
    return [];
  }

}
