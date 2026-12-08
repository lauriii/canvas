<?php

declare(strict_types=1);

namespace Drupal\canvas\Entity;

use Drupal\canvas\ClientSideRepresentation;
use Drupal\canvas\ComponentDoesNotMeetRequirementsException;
use Drupal\canvas\ComponentMetadataRequirementsChecker;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Controller\ClientServerConversionTrait;
use Drupal\canvas\EntityHandlers\ContentCreatorVisibleCanvasConfigEntityAccessControlHandler;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\PropShape\PropShape;
use Drupal\Component\Utility\Random;
use Drupal\Core\Cache\RefinableCacheableDependencyInterface;
use Drupal\Core\Entity\Attribute\ConfigEntityType;
use Drupal\Core\Entity\EntityStorageInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Query\QueryInterface;
use Drupal\Core\Plugin\Component as ComponentPlugin;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Drupal\Core\StringTranslation\TranslatableMarkup;

#[ConfigEntityType(
  id: self::ENTITY_TYPE_ID,
  label: new TranslatableMarkup('Pattern'),
  label_singular: new TranslatableMarkup('pattern'),
  label_plural: new TranslatableMarkup('patterns'),
  label_collection: new TranslatableMarkup('Patterns'),
  admin_permission: self::ADMIN_PERMISSION,
  handlers: [
    'access' => ContentCreatorVisibleCanvasConfigEntityAccessControlHandler::class,
  ],
  entity_keys: [
    'id' => 'id',
    'label' => 'label',
    'status' => 'status',
  ],
  config_export: [
    'id',
    'label',
    'synced',
    'props',
    'required',
    'slots',
    'component_tree',
  ],
  constraints: [
    // Also on the root of the config schema, for validating raw config. The
    // entity's typed data does not validate constraints on the config root.
    // @see `type: canvas.pattern.*`
    'ValidNoCodeComponent' => [],
  ],
)]

final class Pattern extends ComponentTreeConfigEntityBase implements CanvasHttpApiEligibleConfigEntityInterface, FolderItemInterface {

  public const string ENTITY_TYPE_ID = 'pattern';
  public const string ADMIN_PERMISSION = 'administer patterns';

  use ClientServerConversionTrait;

  /**
   * Pattern entity ID.
   */
  protected string $id;

  /**
   * The human-readable label of the Drupal Canvas Pattern.
   */
  protected ?string $label;

  /**
   * Whether this pattern is a no-code component.
   *
   * A synced pattern is not copied on insert: it is the Component
   * `no_code.<ID>`, which renders this pattern's tree. Syncing is one-way.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode
   * @see docs/adr/0031-no-code-components-are-synced-patterns.md
   */
  protected bool $synced = FALSE;

  /**
   * The props of a synced pattern, in the code component prop format.
   *
   * @var array<string, array<string, mixed>>
   *
   * @see `type: canvas.js_component.*:props`
   */
  protected array $props = [];

  /**
   * The required props of a synced pattern.
   *
   * @var list<string>
   */
  protected array $required = [];

  /**
   * The slots of a synced pattern, mapped to empty slots in its tree.
   *
   * @var array<string, array{label: string, component_uuid: string, slot_name: string}>
   */
  protected array $slots = [];

  public function isSynced(): bool {
    return $this->synced;
  }

  /**
   * @return array<string, array<string, mixed>>
   */
  public function getProps(): array {
    return $this->props;
  }

  /**
   * @return list<string>
   */
  public function getRequired(): array {
    return $this->required;
  }

  /**
   * @return array<string, array{label: string, component_uuid: string, slot_name: string}>
   */
  public function getSlots(): array {
    return $this->slots;
  }

  /**
   * Gets the prop and slot names that the published no-code component removed.
   *
   * Pages store prop values and slot content by name, and their published
   * revisions keep them after the prop or slot is removed. A prop or slot that
   * took the name again would show them on those pages again, so the names are
   * not used again.
   *
   * @param string $id
   *   The pattern ID.
   *
   * @return array{props: list<string>, slots: list<string>}
   *   The names that earlier versions of the Component used for props, and for
   *   slots, but that its active version does not.
   */
  public static function getRetiredNames(string $id): array {
    $retired = ['props' => [], 'slots' => []];
    $component = Component::load(NoCodeDiscovery::getComponentConfigEntityId($id));
    if (!$component instanceof Component) {
      return $retired;
    }
    $get_names = static fn (string $version): array => [
      'props' => \array_keys($component->getSettings($version)['prop_field_definitions'] ?? []),
      'slots' => \array_keys($component->getSlotDefinitions($version)),
    ];
    $active = $get_names($component->getActiveVersion());
    foreach ($component->getVersions() as $version) {
      foreach ($get_names($version) as $kind => $names) {
        \array_push($retired[$kind], ...\array_diff($names, $active[$kind]));
      }
    }
    return \array_map(
      static fn (array $names): array => \array_values(\array_unique(\array_map('strval', $names))),
      $retired,
    );
  }

  /**
   * The no-code component definition, as the client sees it.
   *
   * @return array{synced: bool, props: object, required: list<string>, slots: object}
   */
  public function getComponentDefinitionForClient(): array {
    return [
      'synced' => $this->synced,
      // Empty maps must be encoded as JSON objects.
      'props' => (object) $this->props,
      'required' => $this->required,
      'slots' => (object) $this->slots,
    ];
  }

  /**
   * Sets the props and slots of a synced pattern from the client.
   *
   * @param array{props?: array<string, array<string, mixed>>, required?: list<string>, slots?: array<string, array{label: string, component_uuid: string, slot_name: string}>} $definition
   *   The definition, as ::getComponentDefinitionForClient() returns it.
   */
  public function setComponentDefinitionFromClient(array $definition): void {
    \assert($this->synced);
    $this->props = $definition['props'] ?? [];
    $this->required = \array_values($definition['required'] ?? []);
    $this->slots = $definition['slots'] ?? [];
    $this->enforceMinItems();
  }

  /**
   * Sets `minItems` on required array props only, like code components.
   *
   * The code editor's props UI, which also edits these props, leaves this to
   * the server.
   *
   * @see \Drupal\canvas\Entity\JavaScriptComponent::updateFromClientSide()
   * @see \Drupal\canvas\ComponentMetadataRequirementsChecker::check()
   */
  private function enforceMinItems(): void {
    foreach ($this->props as $prop_name => $prop) {
      if (($prop['type'] ?? NULL) === 'array' && \in_array($prop_name, $this->required, TRUE)) {
        $this->props[$prop_name]['minItems'] = 1;
      }
      else {
        unset($this->props[$prop_name]['minItems']);
      }
    }
  }

  /**
   * Maps a synced pattern to an SDC definition, like code components.
   *
   * @see \Drupal\canvas\Entity\JavaScriptComponent::toSdcDefinition()
   */
  public function toSdcDefinition(): array {
    return self::buildSdcDefinition((string) $this->id(), (string) $this->label(), $this->props, $this->required, $this->slots);
  }

  /**
   * Builds an SDC definition from no-code component values.
   *
   * @param string $id
   *   The pattern ID.
   * @param string $label
   *   The pattern label.
   * @param array<string, array<string, mixed>> $props
   *   The props, in the code component prop format.
   * @param list<string> $required
   *   The required props.
   * @param array<string, array{label: string, component_uuid: string, slot_name: string}> $slots
   *   The slots.
   *
   * @return array<string, mixed>
   *   The SDC definition.
   */
  private static function buildSdcDefinition(string $id, string $label, array $props, array $required, array $slots): array {
    $definition = [
      'machineName' => $id,
      'extension_type' => 'module',
      'id' => 'canvas:no_code_' . $id,
      'provider' => 'canvas',
      'name' => $label,
      'props' => [
        'type' => 'object',
        'properties' => $props,
      ],
      'library' => [],
      'path' => '',
      'template' => 'phony',
    ];
    // Setting `required` or `slots` to an empty array is invalid.
    if ($required) {
      $definition['props']['required'] = $required;
    }
    foreach ($slots as $name => $slot) {
      $definition['slots'][$name] = ['title' => $slot['label']];
    }
    return $definition;
  }

  /**
   * Checks no-code component props against the requirements of all components.
   *
   * @param string $id
   *   The pattern ID.
   * @param array<string, array<string, mixed>> $props
   *   The props, in the code component prop format.
   * @param list<string> $required
   *   The required props.
   *
   * @return list<string>
   *   The unmet requirements, if any.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery::checkRequirements()
   */
  public static function checkPropRequirements(string $id, array $props, array $required): array {
    $definition = self::buildSdcDefinition($id, $id, $props, $required, []);
    try {
      $metadata = (new ComponentPlugin(['app_root' => '', 'enforce_schemas' => TRUE], $definition['id'], $definition))->metadata;
      ComponentMetadataRequirementsChecker::check($definition['id'], $metadata, $required);
    }
    catch (InvalidComponentException $e) {
      return [$e->getMessage()];
    }
    catch (ComponentDoesNotMeetRequirementsException $e) {
      return \array_values($e->getMessages());
    }
    return [];
  }

  /**
   * Computes the standardized shape of each no-code component prop.
   *
   * The props are processed like any component's props, so the shapes can be
   * compared with those of the components in a pattern's tree.
   *
   * @param array<string, array<string, mixed>> $props
   *   Props in the code component prop format.
   *
   * @return array<string, array<string, mixed>>
   *   The standardized JSON Schema of each prop, keyed by prop name.
   *
   * @throws \Drupal\Core\Render\Component\Exception\InvalidComponentException
   *   Thrown if the props are invalid.
   *
   * @see \Drupal\canvas\PropShape\PropShape::standardize()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getExplicitInputDefinitions()
   */
  public static function getNormalizedPropShapes(array $props): array {
    if ($props === []) {
      return [];
    }
    $definition = self::buildSdcDefinition('shapes', 'Shapes', $props, [], []);
    $metadata = (new ComponentPlugin(['app_root' => '', 'enforce_schemas' => TRUE], $definition['id'], $definition))->metadata;
    // Standardized, so a prop that references a schema, such as an image, has
    // the shape of a component prop that has the referenced schema resolved.
    return \array_map(
      static fn (array $schema): array => PropShape::standardize($schema)->schema,
      $metadata->schema['properties'] ?? [],
    );
  }

  /**
   * Whether a component input in the tree can be linked to a prop.
   *
   * @param array<string, mixed> $input_shape
   *   The standardized shape of the input.
   * @param bool $input_required
   *   Whether the input is required.
   * @param array<string, mixed> $prop_shape
   *   The standardized shape of the prop.
   * @param bool $prop_required
   *   Whether the prop is required.
   *
   * @see ::getNormalizedPropShapes()
   */
  public static function canLinkInputToProp(array $input_shape, bool $input_required, array $prop_shape, bool $prop_required): bool {
    // TRICKY: specifically do NOT use strict comparisons here, because the
    // keys of an object-shaped prop may be ordered differently.
    // @see \Drupal\canvas\PropShape\PropShape::standardize()
    if (self::withSortedOptions($input_shape) != self::withSortedOptions($prop_shape)) {
      return FALSE;
    }
    // An instance can leave an optional prop empty, which a required input
    // cannot be.
    return !$input_required || $prop_required;
  }

  /**
   * Whether an input and a prop are lists of the same type with other options.
   *
   * A list input can only be linked to a list prop with the same options, so
   * every value of the prop is valid for the input and the input's options do
   * not change on the pages that use the component. The order of the options
   * does not matter.
   *
   * @param array<string, mixed> $input_shape
   *   The standardized shape of the input.
   * @param array<string, mixed> $prop_shape
   *   The standardized shape of the prop.
   *
   * @see ::canLinkInputToProp()
   */
  public static function hasOtherOptions(array $input_shape, array $prop_shape): bool {
    $without_options = static function (array $shape): ?array {
      if (isset($shape['enum'])) {
        unset($shape['enum']);
        return $shape;
      }
      if (isset($shape['items']['enum'])) {
        unset($shape['items']['enum']);
        return $shape;
      }
      return NULL;
    };
    $input = $without_options($input_shape);
    // TRICKY: not strict, for the same reason as in ::canLinkInputToProp().
    return $input !== NULL && $input == $without_options($prop_shape) && self::withSortedOptions($input_shape) != self::withSortedOptions($prop_shape);
  }

  /**
   * Sorts the options of a list shape, so that lists compare as sets.
   *
   * Only for comparing: the order of the options is the order in which they
   * are offered, so the stored shapes keep it.
   *
   * @param array<string, mixed> $shape
   *   A standardized shape.
   *
   * @return array<string, mixed>
   *   The shape, with its options sorted.
   *
   * @see \Drupal\canvas\PropShape\PropShape::standardize()
   */
  private static function withSortedOptions(array $shape): array {
    if (isset($shape['enum']) && \is_array($shape['enum'])) {
      \sort($shape['enum']);
    }
    if (isset($shape['items']['enum']) && \is_array($shape['items']['enum'])) {
      \sort($shape['items']['enum']);
    }
    return $shape;
  }

  /**
   * {@inheritdoc}
   */
  public function preSave(EntityStorageInterface $storage): void {
    parent::preSave($storage);
    // Syncing is one-way: component instances depend on a synced pattern.
    if (!$this->synced && $this->getOriginal()?->isSynced()) {
      throw new \LogicException(\sprintf('The synced pattern %s cannot be unsynced.', $this->id()));
    }
  }

  /**
   * {@inheritdoc}
   */
  public function postSave(EntityStorageInterface $storage, $update = TRUE): void {
    parent::postSave($storage, $update);
    if ($this->synced) {
      \Drupal::service(ComponentSourceManager::class)->generateComponents(NoCode::SOURCE_PLUGIN_ID, [(string) $this->id()]);
    }
  }

  /**
   * {@inheritdoc}
   */
  public function getComponentTree(): ComponentTreeItemList {
    $component_tree = $this->createDanglingComponentTreeItemList($this);
    $component_tree->setValue(\array_values($this->component_tree ?? []));
    return $component_tree;
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies() {
    parent::calculateDependencies();
    $this->addDependencies($this->getComponentTree()->calculateDependencies());
    return $this;
  }

  public static function preCreate(EntityStorageInterface $storage, array &$values) {
    if (!\array_key_exists('id', $values)) {
      $values['id'] = self::generateId($values['label'], !empty($values['synced']));
    }
    parent::preCreate($storage, $values);
  }

  /**
   * Generates a valid ID from the given label.
   */
  private static function generateId(string $label, bool $synced): string {
    $id = mb_strtolower(\Drupal::transliteration()->transliterate($label, 'en', '_'));

    $id = preg_replace('@[^a-z0-9_]+@', '', $id);
    \assert(\is_string($id));
    // Furthermore remove any characters that are not alphanumerical from the
    // beginning and end of the transliterated string.
    $id = preg_replace('@^([^a-z0-9]+)|([^a-z0-9]+)$@', '', $id);
    \assert(\is_string($id));
    if (strlen($id) > 23) {
      $id = substr($id, 0, 23);
    }
    // A label without letters or digits in any script, such as "!!!", still
    // needs an ID.
    if ($id === '') {
      $id = $synced ? 'component' : 'pattern';
    }

    $query = \Drupal::entityTypeManager()->getStorage('pattern')->getQuery()->accessCheck(FALSE);
    $ids = $query->execute();
    $id_exists = \in_array($id, $ids, TRUE);
    if ($id_exists) {
      $id = $id . '_' . (new Random())->machineName(8);
    }

    return $id;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `PatternPreview` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public function normalizeForClientSide(): ClientSideRepresentation {
    $items = $this->getComponentTree();
    $representation = ClientSideRepresentation::create(
      values: [
        'layoutModel' => $items->getClientSideRepresentation(),
        'name' => $this->label(),
        'id' => $this->id(),
      ] + $this->getComponentDefinitionForClient() + ($this->synced ? ['retiredNames' => self::getRetiredNames((string) $this->id())] : []),
      preview: $items->toRenderable($this, TRUE),
    )->addCacheableDependency($this);
    // The retired names come from the versions of the Component.
    $component = $this->synced ? Component::load(NoCodeDiscovery::getComponentConfigEntityId((string) $this->id())) : NULL;
    if ($component instanceof Component) {
      $representation->addCacheableDependency($component);
    }
    return $representation;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `Pattern` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public static function createFromClientSide(array $data): static {
    $values = [];
    if (isset($data['id'])) {
      $values['id'] = $data['id'];
    }
    if (isset($data['name'])) {
      $values['label'] = $data['name'];
    }
    if (isset($data['synced'])) {
      $values['synced'] = $data['synced'];
    }
    $entity = static::create($values);
    $entity->updateFromClientSide($data);
    return $entity;
  }

  /**
   * {@inheritdoc}
   *
   * This corresponds to `Pattern` in openapi.yml.
   *
   * @see docs/adr/0005-Keep-the-front-end-simple.md
   */
  public function updateFromClientSide(array $data): void {
    if (isset($data['layout']) && isset($data['model'])) {
      $this->setComponentTree(self::convertClientToServer($data['layout'], $data['model']));
    }

    foreach (array_diff_key($data, array_flip(['layout', 'model'])) as $key => $value) {
      if ($key == 'name') {
        $key = 'label';
      }
      $this->set($key, $value);
    }
    $this->enforceMinItems();
  }

  /**
   * Creates an empty content entity to host field widgets when editing.
   *
   * A Pattern renders standalone, so it has no host entity of its own. But
   * building a component instance form still needs a fieldable "parent" entity
   * for field widgets that require entity context (e.g. those calling
   * FieldItemList::getEntity(), such as image, file or options widgets). Use an
   * empty, unsaved canvas_page for that purpose.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::buildComponentInstanceForm()
   * @see \Drupal\canvas\Entity\ContentTemplate::createEmptyTargetEntity()
   */
  public static function createEmptyHostEntity(): FieldableEntityInterface {
    $entity = \Drupal::entityTypeManager()->getStorage(Page::ENTITY_TYPE_ID)->create();
    \assert($entity instanceof FieldableEntityInterface);
    return $entity;
  }

  /**
   * {@inheritdoc}
   */
  public static function refineListQuery(QueryInterface &$query, RefinableCacheableDependencyInterface $cacheability): void {
    // Nothing to do.
  }

}
