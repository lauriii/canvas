<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\Controller\ClientServerConversionTrait;
use Drupal\canvas\EntityHandlers\PageVariantAccessControlHandler;
use Drupal\canvas\Exception\SubtreeInjectionException;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Config\ConfigException;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Plugin\DataType\EntityAdapter;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Utility\Error;

/**
 * Defines a named, theme-independent, full-page component tree.
 *
 * A page variant renders the entire page: the route's main content is injected
 * where a "Page content" marker component is placed in the tree. Pages and
 * content templates select which variant renders them; an unset selection falls
 * back to the site default variant (`canvas.settings:default_page_variant`).
 *
 * Unlike a PageRegion, a page variant carries no `theme` or theme-region
 * dependency, so it survives theme switches. Theme coupling can only enter a
 * variant through components placed in its tree (see the optional
 * `canvas_page_template_component` module).
 *
 * A variant renders on routes of any entity type and on routes without an
 * entity, so its tree may only use prop sources that work for every host
 * entity: `host-entity-url` (the URL of the route's entity) is allowed, field
 * sources are not. The route's entity is the host of `host-entity-url` when
 * the variant renders.
 *
 * A variant may expose named slots of its components, as a content template
 * does (see ADR 0022). An exposed slot's existing children are its default
 * content. Unlike a content template's exposed slots, no field backs them:
 * content templates that select the variant fill them by name.
 *
 * @phpstan-import-type ExposedSlotDefinitions from \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
 *
 * @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant
 * @see `type: canvas.page_variant.*`
 */
#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Page variant'),
  label_singular: new TranslatableMarkup('page variant'),
  label_plural: new TranslatableMarkup('page variants'),
  label_collection: new TranslatableMarkup('Page variants'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'access' => PageVariantAccessControlHandler::class,
  ],
  entity_keys: [
    'id' => 'id',
    'label' => 'label',
    'status' => 'status',
  ],
  config_export: [
    'id',
    'label',
    'description',
    'component_tree',
    'exposed_slots',
  ],
  constraints: [
    'ImmutableProperties' => [
      'properties' => ['id'],
    ],
  ],
)]
final class PageVariant extends ComponentTreeConfigEntityBase implements CanvasHttpApiEligibleConfigEntityInterface, EmptyTargetEntityProviderInterface {

  public const string ENTITY_TYPE_ID = 'page_variant';

  /**
   * Page variants are administered with the page template permission.
   */
  public const string ADMIN_PERMISSION = 'administer page template';

  /**
   * The `canvas.settings` key naming the site default page variant.
   */
  public const string DEFAULT_SETTING = 'default_page_variant';

  use ClientServerConversionTrait;

  /**
   * The machine name.
   */
  protected string $id;

  /**
   * The human-readable label.
   */
  protected ?string $label = NULL;

  /**
   * An optional description shown in the variant management UI.
   */
  protected ?string $description = NULL;

  /**
   * The exposed slots, keyed by slot machine name.
   *
   * @var ExposedSlotDefinitions|null
   */
  protected ?array $exposed_slots = [];

  /**
   * {@inheritdoc}
   */
  public function getComponentTree(): ComponentTreeItemList {
    $field_items = $this->createDanglingComponentTreeItemList($this);
    $field_items->setValue(\array_values($this->component_tree ?? []));
    return $field_items;
  }

  /**
   * Returns the slots this variant exposes, keyed by slot machine name.
   *
   * @return ExposedSlotDefinitions
   *   Each exposed slot's host component instance, slot and label.
   */
  public function getExposedSlots(): array {
    return $this->get('exposed_slots') ?? [];
  }

  /**
   * Gets the variant's tree with content filled into its exposed slots.
   *
   * A fill replaces the exposed slot's default content. An exposed slot
   * without a fill, or with an empty fill, keeps its default content. A fill
   * for a slot this variant does not expose renders nothing.
   *
   * @param array<string, \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList> $fills
   *   Component trees keyed by exposed slot machine name. Each root renders in
   *   the exposed slot.
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList|null $tree
   *   The variant tree to fill, such as an auto-saved or translated tree of
   *   this variant. Defaults to ::getComponentTree().
   *
   * @return \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList
   *   The filled tree.
   *
   * @see \Drupal\canvas\Entity\ContentTemplate::getMergedComponentTree()
   */
  public function getFilledComponentTree(array $fills, ?ComponentTreeItemList $tree = NULL): ComponentTreeItemList {
    $tree ??= $this->getComponentTree();
    foreach ($this->getExposedSlots() as $slot_key => $definition) {
      if (!isset($fills[$slot_key])) {
        continue;
      }
      try {
        $tree->injectSlotContent($definition['component_uuid'], $definition['slot_name'], $fills[$slot_key]);
      }
      catch (SubtreeInjectionException $e) {
        // A fill whose component instance UUIDs collide with the variant tree
        // cannot be merged. Render the slot's default instead of failing the
        // page.
        Error::logException(\Drupal::logger('canvas'), $e);
      }
    }
    return $tree;
  }

  /**
   * Whether a component tree belongs to a page variant.
   *
   * A page variant tree is always the variant's own tree: the route's entity
   * is passed separately as the host entity, and only host prop sources such
   * as `host-entity-url` evaluate against it. Static prop sources evaluate in
   * the negotiated content language, like the rest of the page around the
   * variant, and the tree carries the variant's cacheability, not the route
   * entity's.
   *
   * A page variant renders on every route, including routes without an entity
   * (such as /user/login). There, a host prop source cannot evaluate: an
   * optional prop it populates is omitted, and a component instance whose
   * required prop it populates is not rendered. Other component trees always
   * have a host entity when a host prop source is allowed, so a missing host
   * stays an error for them.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $tree
   *   A component tree.
   *
   * @return bool
   *   TRUE when the tree's parent is a page variant.
   *
   * @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant::renderComponentTree()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInput()
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::getHydratedValue()
   */
  public static function isVariantTree(ComponentTreeItemList $tree): bool {
    $parent = $tree->getParent();
    return $parent instanceof EntityAdapter && $parent->getEntity() instanceof self;
  }

  /**
   * {@inheritdoc}
   */
  public function preSave(EntityStorageInterface $storage): void {
    // Drop exposed slots whose host component is gone, as content templates
    // do.
    // @see \Drupal\canvas\Entity\ContentTemplate::preSave()
    if (!$this->isSyncing()) {
      $tree = $this->getComponentTree();
      $this->set('exposed_slots', \array_filter(
        $this->getExposedSlots(),
        static fn (array $definition): bool => $tree->getComponentTreeItemByUuid($definition['component_uuid']) !== NULL,
      ));
    }
    parent::preSave($storage);
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(): static {
    parent::calculateDependencies();
    $this->addDependencies($this->getComponentTree()->calculateDependencies());
    return $this;
  }

  /**
   * {@inheritdoc}
   */
  public function normalizeForClientSide(): ClientSideRepresentation {
    $cacheability = CacheableMetadata::createFromObject($this);
    $component_tree = [];
    foreach ($this->getComponentTree() as $item) {
      \assert($item instanceof ComponentTreeItem);
      $values = \array_map(fn($property) => $property->getValue(), $item->getProperties(TRUE));
      unset($values['parent_item'], $values['component']);
      if (empty($values['styles'])) {
        unset($values['styles']);
      }
      $values['inputs'] = $item->getInputs();
      $cacheability->addCacheableDependency($item->get('inputs_resolved'));
      $component_tree[] = $values;
    }

    return ClientSideRepresentation::create(
      values: [
        'id' => $this->id(),
        'label' => $this->label(),
        'description' => $this->description,
        'status' => $this->status(),
        'component_tree' => $component_tree,
        // Keyed by slot machine name, in the stored shape, as for content
        // templates.
        // @see \Drupal\canvas\Entity\ContentTemplate::normalizeForClientSide()
        'exposed_slots' => $this->getExposedSlots(),
      ],
      preview: NULL,
    )->addCacheableDependency($cacheability);
  }

  /**
   * {@inheritdoc}
   */
  public static function createFromClientSide(array $data): static {
    $values = [];
    foreach (['id', 'label', 'description'] as $key) {
      if (\array_key_exists($key, $data)) {
        $values[$key] = $data[$key];
      }
    }
    $entity = static::create($values);
    $entity->updateFromClientSide($data);
    return $entity;
  }

  /**
   * {@inheritdoc}
   */
  public function updateFromClientSide(array $data): void {
    foreach (['label', 'description'] as $key) {
      if (\array_key_exists($key, $data)) {
        $this->set($key, $data[$key]);
      }
    }
    if (\array_key_exists('component_tree', $data)) {
      $this->setComponentTree($data['component_tree'] ?? []);
    }
    if (\array_key_exists('exposed_slots', $data)) {
      $this->set('exposed_slots', $data['exposed_slots'] ?? []);
    }
    if (\array_key_exists('status', $data)) {
      $this->setStatus($data['status']);
    }
  }

  /**
   * {@inheritdoc}
   */
  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    // Page variants are theme-independent, so the full list is always relevant.
  }

  /**
   * Whether this variant is the configured site default.
   */
  public function isSiteDefault(): bool {
    return \Drupal::config('canvas.settings')->get(self::DEFAULT_SETTING) === $this->id();
  }

  /**
   * {@inheritdoc}
   *
   * A page variant has no host entity of its own: the route's entity is the
   * host of its host prop sources when a page renders. Its trees allow no
   * field prop sources, so any fieldable entity satisfies the field widgets.
   * Use an empty canvas page, which is always available. It is also the host
   * in the editor, where it is unsaved, so `host-entity-url` evaluates to the
   * front page URL.
   *
   * @see \Drupal\canvas\PropSource\HostEntityUrlPropSource::evaluate()
   */
  public function createEmptyTargetEntity(): FieldableEntityInterface {
    $entity = \Drupal::entityTypeManager()->getStorage(Page::ENTITY_TYPE_ID)->create([]);
    \assert($entity instanceof FieldableEntityInterface);
    return $entity;
  }

  /**
   * {@inheritdoc}
   *
   * Reconciles pending page selections when this variant is disabled.
   */
  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    parent::postSave($storage, $update);
    $original = $update ? $this->getOriginal() : NULL;
    if (!$original instanceof self || !$original->status() || $this->status()) {
      return;
    }

    $entity_type_manager = \Drupal::entityTypeManager();
    if (!$entity_type_manager->hasDefinition(Page::ENTITY_TYPE_ID)) {
      return;
    }
    $page_storage = $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID);
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    foreach ($auto_save_manager->getAllAutoSaveList(with_entities: TRUE, with_conflicts: FALSE) as $entry) {
      $draft = $entry['entity'];
      if (!$draft instanceof Page || $draft->get('page_variant')->value !== $this->id()) {
        continue;
      }
      $persisted = $page_storage->loadUnchanged($entry['entity_id']);
      if ($persisted instanceof Page && $persisted->get('page_variant')->value === $this->id()) {
        continue;
      }
      // The selection is restored below, so discard only its stale errors.
      $remaining_form_violations = new EntityConstraintViolationList($draft);
      foreach ($auto_save_manager->getEntityFormViolations($draft) as $violation) {
        $property_path = $violation->getPropertyPath();
        if (\in_array($property_path, [
          'page_variant',
          'entity_form_fields.page_variant',
        ], TRUE)) {
          continue;
        }
        $remaining_form_violations->add($violation);
      }
      $draft->set('page_variant', $persisted instanceof Page ? $persisted->get('page_variant')->value : NULL);
      $auto_save_manager->saveEntity($draft);
      $auto_save_manager->saveEntityFormViolations(
        $draft,
        $remaining_form_violations->count() > 0 ? $remaining_form_violations : NULL,
      );
    }
  }

  /**
   * Allowed values callback for page variant selection fields.
   *
   * Called via setSetting('allowed_values_function', ...) in
   * Page::baseFieldDefinitions().
   *
   * Disabled variants keep rendering where they are already selected, but
   * cannot be selected anew, so they are omitted unless they are the given
   * entity's *persisted* selection. The persisted (not in-memory) value is
   * what keeps an existing page saveable after its variant was disabled,
   * without letting a new page sneak a disabled variant in.
   *
   * @param \Drupal\Core\Field\FieldStorageDefinitionInterface|null $definition
   *   The field storage definition, when called by the options module.
   * @param \Drupal\Core\Entity\FieldableEntityInterface|null $entity
   *   The entity holding the selection, when available.
   * @param bool $cacheable
   *   Always set to FALSE: the result depends on the given entity and on the
   *   variants' current statuses, but the options module statically caches
   *   per field rather than per entity.
   *
   * @return array<string, string>
   *   Page variant labels, keyed by machine name.
   *
   * @see \Drupal\canvas\Entity\Page::baseFieldDefinitions()
   * @see \Drupal\canvas\PageVariantResolver
   * @see options_allowed_values()
   */
  public static function allowedValues(?FieldStorageDefinitionInterface $definition = NULL, ?FieldableEntityInterface $entity = NULL, bool &$cacheable = TRUE): array {
    $cacheable = FALSE;
    $persisted_selection = NULL;
    if ($entity !== NULL && !$entity->isNew() && $entity->hasField('page_variant')) {
      $original = \Drupal::entityTypeManager()
        ->getStorage($entity->getEntityTypeId())
        ->loadUnchanged($entity->id());
      if ($original instanceof FieldableEntityInterface) {
        $persisted_selection = $original->get('page_variant')->value;
      }
    }
    return \array_map(
      static fn (PageVariant $variant): string => (string) $variant->label(),
      \array_filter(
        self::loadMultiple(),
        static fn (PageVariant $variant): bool => $variant->status() || $variant->id() === $persisted_selection,
      ),
    );
  }

  /**
   * {@inheritdoc}
   *
   * Blocks deleting the site default variant, so that content and content
   * templates without an explicit selection always resolve to a real variant.
   * Set another variant as the default first. Config sync (import) and module
   * uninstall are exempt: core cascade-deletes dependents during uninstall
   * (marking them `isUninstalling()` while `isSyncing()` stays FALSE), and
   * blocking that would abort the uninstall mid-way.
   */
  public static function preDelete(EntityStorageInterface $storage, array $entities): void {
    parent::preDelete($storage, $entities);
    foreach ($entities as $entity) {
      \assert($entity instanceof self);
      if (!$entity->isSyncing() && !$entity->isUninstalling() && $entity->isSiteDefault()) {
        throw new ConfigException(\sprintf('The page variant "%s" cannot be deleted because it is the site default. Set another variant as the default first.', $entity->id()));
      }
    }
  }

  /**
   * {@inheritdoc}
   *
   * Clears `page_variant` selections referencing the deleted variants, in both
   * persisted pages and their auto-saved drafts: the selection is an options
   * list, so a dangling value would fail validation on the page's next save
   * (and, for a draft, block publishing the whole changeset). Cleared pages
   * fall back to the site default.
   *
   * @see \Drupal\canvas\Entity\Page::baseFieldDefinitions()
   * @see \Drupal\canvas\Entity\PageVariant::allowedValues()
   * @see \Drupal\canvas\PageVariantResolver
   */
  public static function postDelete(EntityStorageInterface $storage, array $entities): void {
    parent::postDelete($storage, $entities);
    $entity_type_manager = \Drupal::entityTypeManager();
    if (!$entity_type_manager->hasDefinition(Page::ENTITY_TYPE_ID)) {
      return;
    }
    $deleted_ids = \array_keys($entities);
    $page_storage = $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID);
    $page_ids = $page_storage->getQuery()
      ->accessCheck(FALSE)
      ->condition('page_variant', $deleted_ids, 'IN')
      ->execute();
    foreach ($page_storage->loadMultiple($page_ids) as $page) {
      \assert($page instanceof Page);
      $page->set('page_variant', NULL);
      $page->save();
    }

    // The query above only reaches persisted selections. An editor's selection
    // can live solely in a page's auto-saved draft, never persisted; that
    // dangling value survives here and later fails options validation, blocking
    // the draft's publish. Sweep auto-saved page drafts too, rewriting a
    // matching `page_variant` to NULL while preserving the rest of the draft.
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    foreach ($auto_save_manager->getAllAutoSaveList(with_entities: TRUE, with_conflicts: FALSE) as $entry) {
      $draft = $entry['entity'];
      if (!$draft instanceof Page || !$draft->hasField('page_variant')) {
        continue;
      }
      if (\in_array($draft->get('page_variant')->value, $deleted_ids, TRUE)) {
        $draft->set('page_variant', NULL);
        $auto_save_manager->saveEntity($draft);
      }
    }
  }

}
