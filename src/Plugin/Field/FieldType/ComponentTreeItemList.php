<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Field\FieldType;

use Drupal\canvas\ComponentSource\ComponentSourceInterface;
use Drupal\canvas\ComponentSource\ComponentSourceWithDeferredSlotsInterface;
use Drupal\canvas\ComponentSource\ComponentSourceWithSlotsInterface;
use Drupal\canvas\ComponentSource\ComponentSourceWithSwitchCasesInterface;
use Drupal\canvas\Element\RenderSafeComponentContainer;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentTreeEntityInterface;
use Drupal\canvas\Exception\SubtreeInjectionException;
use Drupal\canvas\HydratedTree;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraint;
use Drupal\Component\Graph\Graph;
use Drupal\Component\Plugin\DependentPluginInterface;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Utility\SortArray;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Plugin\DataType\EntityAdapter;
use Drupal\Core\Field\FieldItemList;
use Drupal\Core\Form\EnforcedResponseException;
use Drupal\Core\Form\Exception\BrokenPostRequestException;
use Drupal\Core\Form\FormAjaxException;
use Drupal\Core\Render\Markup;
use Drupal\Core\Render\RenderableInterface;
use Twig\Error\RuntimeError;

/**
 * A component tree: a list item class for ComponentTreeItem.
 *
 * @phpstan-import-type OptimizedSingleComponentInputArray from \Drupal\canvas\Plugin\DataType\ComponentInputs
 * @phpstan-type ComponentTreeItemArray array{'uuid': string, 'component_id': string, 'parent_uuid'?: string, 'slot'?: string, inputs: OptimizedSingleComponentInputArray}
 * @phpstan-type ComponentTreeItemListArray array<int, ComponentTreeItemArray>
 * @phpstan-type ExposedSlotDefinitions array<string, array{'component_uuid': string, 'slot_name': string, 'label': string}>
 */
final class ComponentTreeItemList extends FieldItemList implements RenderableInterface, CacheableDependencyInterface, DependentPluginInterface {

  // @todo Remove in https://drupal.org/i/3495625
  public const string ROOT_UUID = 'a548b48d-58a8-4077-aa04-da9405a6f418';

  private const string HYDRATION_EXCEPTION_KEY = 'hydration_exception';

  /**
   * The markup a slot with no components renders in the editor, as its target.
   */
  public const string EMPTY_SLOT_PLACEHOLDER = '<div class="canvas--slot-empty-placeholder"></div>';

  /**
   * @var null|array<string, array{'edges': array<string, TRUE>}>
   */
  protected ?array $graph = NULL;

  public function first() : ?ComponentTreeItem {
    // @phpstan-ignore-next-line
    return parent::first();
  }

  public function get($index) : ?ComponentTreeItem {
    // @phpstan-ignore-next-line
    return parent::get($index);
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies() : array {
    $dependencies = [];
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      $dependencies = NestedArray::mergeDeep($dependencies, $item->calculateFieldItemValueDependencies(
        $this->getParent()
          ? $this->getEntity()
          // Support dangling component trees.
          // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemListInstantiatorTrait
          : NULL
      ));
    }
    return $dependencies;
  }

  /**
   * Rewrites one stored value across every instance in this tree.
   *
   * @param string $ref
   *   The JSON schema `$ref` identifying which props to consider.
   * @param string $old_value
   *   The stored value to replace. Matched exactly.
   * @param string $new_value
   *   The value to store instead.
   *
   * @return bool
   *   TRUE if any component instance in this tree was rewritten.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::replacePropValue()
   */
  public function replacePropValue(string $ref, string $old_value, string $new_value): bool {
    $changed = FALSE;
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      // Not short-circuiting: every instance must be rewritten, not just the
      // first one found.
      $changed = $item->replacePropValue($ref, $old_value, $new_value) || $changed;
    }
    return $changed;
  }

  /**
   * Replaces the inputs a content-defined tree may not hold with static values.
   *
   * @param \Drupal\Core\Entity\FieldableEntityInterface $host_entity
   *   The entity to evaluate the replaced prop sources for.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::PROP_SOURCE_TYPES_FORBIDDEN_IN_CONTENT
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::replaceInputsWithStaticValues()
   */
  public function replaceLinkedInputsWithStaticValues(FieldableEntityInterface $host_entity): void {
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      $source = $item->getComponent()?->getComponentSource();
      if ($source instanceof JsonSchemaPropsComponentSourceBase && $source->requiresExplicitInput()) {
        $item->setInput($source->replaceInputsWithStaticValues($item, $host_entity));
      }
    }
  }

  /**
   * @param \Drupal\Core\Entity\FieldableEntityInterface|null $host_entity
   *   The host entity, used to resolve dynamic props into the client `model`.
   *
   * @todo Move this into a normalizer at https://www.drupal.org/i/3499632
   */
  public function getClientSideRepresentation(?FieldableEntityInterface $host_entity = NULL): array {
    return $this->buildLayoutAndModel($this->componentTreeItemsIterator(self::inRootLevel()), $host_entity);
  }

  /**
   * @todo Move this into a normalizer at https://www.drupal.org/i/3499632
   */
  private function buildLayoutAndModel(iterable $tree_tier, ?FieldableEntityInterface $host_entity = NULL): array {
    $built = ['layout' => [], 'model' => []];
    /** @var \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem $item */
    foreach ($tree_tier as $item) {
      $item_layout_node = $item->getClientSideRepresentation();
      $component_instance_uuid = $item->getUuid();

      // Use ComponentSourceInterface::inputToClientModel() to map the server-
      // stored `inputs` data to the client-side `model`.
      // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::propertyDefinitions()
      // @see \Drupal\canvas\Plugin\DataType\ComponentInputs
      // @see DynamicComponent type-script definition.
      // @see ComponentModel type-script definition.
      // @see PropSourceComponent type-script definition.
      // @see EvaluatedComponentModel type-script definition.
      $source = $item->getComponent()?->getComponentSource();
      \assert($source instanceof ComponentSourceInterface);
      if ($source->requiresExplicitInput()) {
        $built['model'][$component_instance_uuid] = $source->inputToClientModel($source->getExplicitInput($component_instance_uuid, $item, $host_entity));
      }

      // TRICKY: the server-side implementation (for storage efficiency) forbids
      // - empty component subtrees
      // - empty slots
      // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
      // But the client expects all *available* slots to get a `slot node`: in
      // every `component node` for every slot of that component, even the slot
      // is empty.
      // @see docs/data-model.md#3.4.1
      $known_slot_names_for_component = match ($source instanceof ComponentSourceWithSlotsInterface) {
        FALSE => [],
        // We explicitly load the slots from the Component and not the source,
        // preventing the preview to become unusable if the real time definition
        // is missing. So use the known slots at the time of the component
        // config entity creation.
        TRUE => $item->getComponent() ? \array_keys($item->getComponent()->getSlotDefinitions()) : [],
      };
      foreach ($known_slot_names_for_component as $slot_name) {
        $component_instance_slot = [
          'id' => $component_instance_uuid . '/' . $slot_name,
          'name' => $slot_name,
          'nodeType' => 'slot',
        ];
        $child_build = self::buildLayoutAndModel($this->componentTreeItemsIterator(self::isChildOfComponentTreeItemSlot($component_instance_uuid, (string) $slot_name)), $host_entity);
        $built['model'] += $child_build['model'];
        $component_instance_slot['components'] = $child_build['layout'];
        $item_layout_node['slots'][] = $component_instance_slot;
      }
      $built['layout'][] = $item_layout_node;
    }
    return $built;
  }

  public static function inRootLevel(): callable {
    return static fn (ComponentTreeItem $item) => $item->getParentUuid() === NULL;
  }

  public static function isChildOfComponentTreeItemSlot(string $parent_uuid, string $slot_name): callable {
    return static fn (ComponentTreeItem $item) => $item->getParentUuid() === $parent_uuid && $item->getSlot() === $slot_name;
  }

  /**
   * Collects the raw values of a set of roots plus all transitive descendants.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $list
   *   The list to read from.
   * @param string[] $root_uuids
   *   The UUIDs of the subtree roots to collect.
   *
   * @return array<string, array<string, mixed>>
   *   The collected item values, keyed by UUID, ordered depth-first from each
   *   root (a root immediately followed by its descendants).
   */
  private static function collectSubtreeValues(ComponentTreeItemList $list, array $root_uuids): array {
    $values_by_uuid = [];
    $children_by_parent = [];
    foreach ($list->componentTreeItemsIterator() as $item) {
      \assert($item instanceof ComponentTreeItem);
      $values_by_uuid[$item->getUuid()] = $item->getValue();
      $children_by_parent[$item->getParentUuid() ?? self::ROOT_UUID][] = $item->getUuid();
    }
    $ordered = [];
    $walk = static function (string $uuid) use (&$walk, &$ordered, $values_by_uuid, $children_by_parent): void {
      if (!\array_key_exists($uuid, $values_by_uuid) || \array_key_exists($uuid, $ordered)) {
        return;
      }
      $ordered[$uuid] = $values_by_uuid[$uuid];
      foreach ($children_by_parent[$uuid] ?? [] as $child_uuid) {
        $walk($child_uuid);
      }
    };
    foreach ($root_uuids as $root_uuid) {
      $walk($root_uuid);
    }
    return $ordered;
  }

  /**
   * Extracts each exposed slot's content in the shape of a slot field.
   *
   * The components directly in the slot become roots (empty `parent_uuid` and
   * `slot`); their descendants are kept as they are.
   *
   * @param ExposedSlotDefinitions $exposed_slot_info
   *   The exposed slot definitions, keyed by the backing field machine name.
   *
   * @return array<string, array<int, array<string, mixed>>>
   *   The collected rows, keyed by backing field machine name. Every exposed
   *   slot is present (empty when it has no content).
   */
  public function extractExposedSlotContent(array $exposed_slot_info): array {
    $fields = [];
    foreach ($exposed_slot_info as $field_name => $slot_detail) {
      $root_uuids = [];
      foreach ($this->componentTreeItemsIterator(self::isChildOfComponentTreeItemSlot($slot_detail['component_uuid'], $slot_detail['slot_name'])) as $item) {
        \assert($item instanceof ComponentTreeItem);
        $root_uuids[] = $item->getUuid();
      }
      $rows = [];
      foreach (self::collectSubtreeValues($this, $root_uuids) as $uuid => $value) {
        if (\in_array($uuid, $root_uuids, TRUE)) {
          unset($value['parent_uuid'], $value['slot']);
        }
        $rows[] = $value;
      }
      $fields[$field_name] = $rows;
    }
    return $fields;
  }

  public static function doesNotExistInOtherComponentTree(ComponentTreeItemList $other): callable {
    return static fn (ComponentTreeItem $item) => $other->getComponentTreeItemByUuid($item->getUuid()) === NULL;
  }

  public function componentTreeItemsIterator(?callable $filter = NULL): iterable {
    foreach ($this as $delta => $item) {
      \assert($item instanceof ComponentTreeItem);
      if ($filter === NULL || $filter($item)) {
        yield $delta => $item;
      }
    }
  }

  public function getComponentTreeItemByUuid(string $uuid): ?ComponentTreeItem {
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      if ($item->getUuid() === $uuid) {
        return $item;
      }
    }
    return NULL;
  }

  public function getComponentTreeDeltaByUuid(string $uuid): ?int {
    foreach ($this as $delta => $item) {
      \assert($item instanceof ComponentTreeItem);
      if ($item->getUuid() === $uuid) {
        return $delta;
      }
    }
    return NULL;
  }

  /**
   * Moves an item after another while preserving references held by updaters.
   */
  public function moveItemAfter(ComponentTreeItem $item, ComponentTreeItem $after): void {
    \assert($item !== $after && $item->getParent() === $this && $after->getParent() === $this);
    $delta = $this->getComponentTreeDeltaByUuid($item->getUuid());
    \assert($delta !== NULL);
    \array_splice($this->list, $delta, 1);
    $after_delta = $this->getComponentTreeDeltaByUuid($after->getUuid());
    \assert($after_delta !== NULL);
    \array_splice($this->list, $after_delta + 1, 0, [$item]);
    $this->rekey();
    $this->onChange((string) ($after_delta + 1));
  }

  public function getComponentIdList(): array {
    return \array_unique(\array_column($this->getValue(), 'component_id'));
  }

  /**
   * {@inheritdoc}
   */
  public function getConstraints(): array {
    $constraints = parent::getConstraints();
    $constraint_manger = $this->getTypedDataManager()
      ->getValidationConstraintManager();
    $constraints[] = $constraint_manger
      ->create(ComponentTreeStructureConstraint::PLUGIN_ID, [
        'basePropertyPath' => $this->getName() ?? '',
      ]);
    return $constraints;
  }

  /**
   * {@inheritdoc}
   *
   * @param array<string, true> $suppressAnnotationsFor
   *   Component instance UUIDs, keyed by UUID, to render in preview without
   *   the client-side annotation comments.
   */
  public function toRenderable(ComponentTreeEntityInterface|FieldableEntityInterface|null $entity = NULL, bool $isPreview = FALSE, array $suppressAnnotationsFor = []): array {
    // We have to allow NULL for the entity argument here for co-variance with
    // the parent interface, but we don't support it.
    \assert(!\is_null($entity));
    // ⚠️ We *could* convert to a render array directly. But that should not be
    // the source of truth. So we start from a Drupal Render API-agnostic point,
    // and map that into a render array. This guarantees none of this will ever
    // rely on Render API specifics.
    $renderable_component_tree = $this->getHydratedTree();
    $hydrated = $renderable_component_tree->getTree();

    \assert(\array_keys($hydrated) === [self::ROOT_UUID]);
    $build = self::renderify(self::buildRenderingContext($this, $entity), $hydrated, $isPreview, $suppressAnnotationsFor);

    // @see \Drupal\Core\Entity\EntityViewBuilder::getBuildDefaults()
    CacheableMetadata::createFromObject($renderable_component_tree)
      ->addCacheableDependency($entity)
      ->applyTo($build);

    return $build;
  }

  /**
   * Recursively converts an array generated by ::getValue() to a render array.
   *
   * @param string $componentRenderingContext
   *   A rendering context for adding debugging context when rendering fails.
   * @param array $hydrated
   *   An array generated by ::getValue().
   * @param bool $isPreview
   *   TRUE if is preview.
   * @param array<string, true> $suppressAnnotationsFor
   *   Component instance UUIDs, keyed by UUID, to render in preview without
   *   the client-side annotation comments.
   *
   * @return array
   *   The corresponding render array.
   */
  private static function renderify(string $componentRenderingContext, array $hydrated, bool $isPreview = FALSE, array $suppressAnnotationsFor = []) {
    $build = [];
    foreach ($hydrated as $component_subtree_uuid => $component_instances) {
      foreach ($component_instances as $component_instance_uuid => $component_instance) {
        try {
          // If an exception occurred during hydration, re-throw it. (Such an
          // exception results in explicit input not being available, and hence
          // rendering the component instance being impossible.) This allows it
          // to be presented in the same way as exceptions during rendering.
          // @see ::getHydratedValue()
          if (\array_key_exists(self::HYDRATION_EXCEPTION_KEY, $component_instance)) {
            throw $component_instance[self::HYDRATION_EXCEPTION_KEY];
          }

          $component = Component::load($component_instance['component']);
          \assert($component instanceof Component);
          $source = $component->getComponentSource();
          $element = $source->renderComponent($component_instance, $component->getSlotDefinitions(), $component_instance_uuid, $isPreview);

          // A component instance provided by a
          // ComponentSourceWithSwitchCasesInterface is guaranteed to either be
          // a `switch` or a `case`. The `switch` component instance is the
          // inevitable container (that may render nothing at all on the live
          // site) that contains the different possible `case`s. On the live
          // site, only ONE `case` will ever be rendered: the negotiated one.
          if ($source instanceof ComponentSourceWithSwitchCasesInterface && !$isPreview) {
            if ($source->isCase() && !$source->isNegotiatedCase($component_instance)) {
              unset($component_instance['slots']);
            }
          }

          // Wrap each rendered component instance in HTML comments that allow
          // the client side to identify it. Suppressed for components the
          // consumer declared non-addressable (per-content template chrome):
          // they render as inert markup, while still rendering in preview
          // mode so the slot markers their Twig emits keep working.
          if ($isPreview && !\array_key_exists($component_instance_uuid, $suppressAnnotationsFor)) {
            $element['#prefix'] = Markup::create("<!-- canvas-start-$component_instance_uuid -->");
            $element['#suffix'] = Markup::create("<!-- canvas-end-$component_instance_uuid -->");
          }

          // Associate the `Component` config entity cache tag with every
          // rendered component instance — remove the need for each
          // `ComponentSource` plugin to do this in an awkward way in their
          // `::renderComponent()`.
          // This also associates any cache contexts and max-age; both may be
          // used for dynamic config overrides.
          // @todo Ensure this does not appear anymore for components omitted due to field/entity access in https://www.drupal.org/i/3559820
          CacheableMetadata::createFromRenderArray($element)
            ->addCacheableDependency($component)
            ->applyTo($element);

          // Figure out the slots, if there are any.
          if ($source instanceof ComponentSourceWithSlotsInterface && !empty($component_instance['slots'])) {
            $slots = [];
            foreach ($component_instance['slots'] as $slot => $slot_value) {
              // Handle default slot value: convert to renderable using either
              // #plain_text or `#markup`.
              if (!$isPreview && \is_string($slot_value)) {
                $slots[$slot] = !str_starts_with($slot_value, '<')
                  // Match how Drupal core handles string values for components.
                  // @see https://www.drupal.org/node/3398039
                  ? ['#plain_text' => $slot_value]
                  // TRICKY: this goes beyond what Drupal core appears to allow
                  // in https://www.drupal.org/node/3398039, but the SDC plugin
                  // manager accepts this as a valid SDC definition, so Canvas
                  // has no choice but to support it.
                  : ['#markup' => $slot_value];
              }
              // When previewing and the slot value is a default: omit the
              // default in favor of a placeholder div.
              elseif ($isPreview && \is_string($slot_value)) {
                $slots[$slot] = ['#markup' => Markup::create(self::EMPTY_SLOT_PLACEHOLDER)];
              }
              // Explicit slot value: renderify, just like the rest of the
              // component tree.
              else {
                $slots += self::renderify($componentRenderingContext, [$slot => $slot_value], $isPreview, $suppressAnnotationsFor);
              }
            }

            $source->setSlots($element, $slots);
          }

          // Wrap in a render-safe container.
          // @todo Remove all the wrapping-in-RenderSafeComponentContainer complexity and make ComponentSourceInterface::renderComponent() for that instead in https://www.drupal.org/i/3521041
          $build[$component_subtree_uuid][$component_instance_uuid] = [
            '#type' => RenderSafeComponentContainer::PLUGIN_ID,
            '#component' => $element,
            '#component_context' => $componentRenderingContext,
            '#component_uuid' => $component_instance_uuid,
            '#is_preview' => $isPreview,
          ];
        }
        // @todo Remove when https://www.drupal.org/i/2367555 is fixed.
        catch (EnforcedResponseException | FormAjaxException | BrokenPostRequestException $e) {
          // @see \Drupal\canvas\Element\RenderSafeComponentContainer::renderComponent()
          throw $e;
        }
        catch (\Throwable $e) {
          // Twig wraps exceptions thrown while rendering a template in a
          // RuntimeError. Unwrap the form control-flow exceptions rethrown
          // above, so that Ajax form submissions keep working in component
          // slots.
          // @todo Remove when https://www.drupal.org/i/2367555 is fixed.
          if ($e instanceof RuntimeError) {
            $previous = $e->getPrevious();
            if ($previous instanceof EnforcedResponseException || $previous instanceof FormAjaxException || $previous instanceof BrokenPostRequestException) {
              throw $previous;
            }
          }
          // @todo Remove all the wrapping-in-RenderSafeComponentContainer complexity and make ComponentSourceInterface::renderComponent() for that instead in https://www.drupal.org/i/3521041
          $build[$component_subtree_uuid][$component_instance_uuid] = RenderSafeComponentContainer::handleComponentException(
            $e,
            $componentRenderingContext,
            $isPreview,
            $component_instance_uuid,
            CacheableMetadata::createFromObject($component ?? NULL),
          );
        }
      }
    }
    return $build;
  }

  /**
   * Computes the cacheability of this computed property.
   *
   * @return \Drupal\Core\Cache\CacheableMetadata
   *   The cacheability of the computed value.
   */
  private function getCacheability(): CacheableMetadata {
    // @todo Once bundle-level defaults for `tree` + `inputs` are supported, this should also include cacheability of whatever config that is stored in.
    // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::preSave()

    $root = $this->getRoot();
    if ($root instanceof EntityAdapter) {
      return CacheableMetadata::createFromObject($root->getEntity());
    }

    // This appears to be an ephemeral component tree, hence it is uncacheable.
    return (new CacheableMetadata())->setCacheMaxAge(0);
  }

  /**
   * {@inheritdoc}
   */
  public function getCacheTags() {
    return $this->getCacheability()->getCacheTags();
  }

  /**
   * {@inheritdoc}
   */
  public function getCacheContexts() {
    return $this->getCacheability()->getCacheContexts();
  }

  /**
   * {@inheritdoc}
   */
  public function getCacheMaxAge() {
    return $this->getCacheability()->getCacheMaxAge();
  }

  /**
   * Gets the tree as a hydrated tree value object.
   */
  private function getHydratedTree(): HydratedTree {
    return new HydratedTree(
      $this->getHydratedValue(),
      $this->getCacheability(),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function onChange($delta): void {
    parent::onChange($delta);
    $this->graph = NULL;
  }

  /**
   * Constructs a depth-first graph based on the given tree.
   *
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $tree
   *   Tree to construct a graph for.
   *
   * @return array<string, array{'edges': array<string, TRUE>}>
   *
   * @see \Drupal\Component\Graph\Graph
   */
  private static function constructDepthFirstGraph(ComponentTreeItemList $tree): array {
    // Transform the tree to the input expected by Drupal's Graph utility.
    $graph = [];
    foreach ($tree as $value) {
      \assert($value instanceof ComponentTreeItem);
      $parent_uuid = $value->getParentUuid() ?? self::ROOT_UUID;
      $component_instance_uuid = $value->getUuid();
      $graph[$parent_uuid]['edges'][$component_instance_uuid] = TRUE;
    }

    // Use Drupal's battle-hardened Graph utility.
    $sorted_graph = (new Graph($graph))->searchAndSort();

    // Sort by weight, then reverse: this results in a depth-first sorted graph.
    \uasort($sorted_graph, SortArray::sortByWeightElement(...));
    $reverse_sorted_graph = array_reverse($sorted_graph);

    return $reverse_sorted_graph;
  }

  /**
   * @return \Generator<string, array{'slot': string, 'uuid': string}>
   */
  private function getSlotChildrenDepthFirst(): \Generator {
    if ($this->graph === NULL) {
      $this->graph = self::constructDepthFirstGraph($this);
    }
    $child_items = \array_filter($this->getValue(), static fn (array $item): bool => ($item['slot'] ?? NULL) !== NULL);
    $slot_map = \array_combine(\array_column($child_items, 'uuid'), \array_column($child_items, 'slot'));
    foreach ($this->graph as $vertex_key => $vertex) {
      $parent_uuid = $vertex_key;
      if ($parent_uuid === self::ROOT_UUID) {
        // Skip items at the root.
        continue;
      }
      // For each vertex (after the filtering above), all edges represent
      // child component instances placed in this slot.
      foreach (\array_keys($vertex['edges']) as $component_instance_uuid) {
        \assert(\is_string($component_instance_uuid));
        yield $parent_uuid => [
          'slot' => $slot_map[$component_instance_uuid],
          'uuid' => $component_instance_uuid,
        ];
      }
    }
  }

  /**
   * Maps every descendant of a deferred component to its outermost such root.
   *
   * A "deferred root" is a component instance whose source implements
   * ComponentSourceWithDeferredSlotsInterface. Its descendants must not be
   * hydrated against this tree's host; the raw stored item values are handed
   * to the root's source instead, which renders them itself — possibly many
   * times, against hosts of its own choosing. When deferred roots nest, the
   * outermost one receives the whole subtree: rendering it through a dangling
   * tree re-enters this mechanism for the inner root.
   *
   * @param array<string, \Drupal\canvas\Entity\Component> $components
   *   The Component config entities used in this tree, keyed by ID.
   *
   * @return array<string, string>
   *   Descendant component instance UUIDs mapped to the UUID of their
   *   outermost deferred root. Empty when no source in this tree defers.
   */
  private function getDeferredSlotDescendants(array $components): array {
    $parents = [];
    $deferred_roots = [];
    foreach ($this->getValue() as $item_value) {
      $parents[$item_value['uuid']] = $item_value['parent_uuid'] ?? NULL;
      $component = $components[$item_value['component_id']] ?? NULL;
      if ($component !== NULL && $component->getComponentSource() instanceof ComponentSourceWithDeferredSlotsInterface) {
        $deferred_roots[$item_value['uuid']] = TRUE;
      }
    }
    if ($deferred_roots === []) {
      return [];
    }
    $map = [];
    foreach (\array_keys($parents) as $uuid) {
      // Walk up the ancestor chain; the last deferred ancestor found is the
      // outermost one. Guard against parent cycles: structure validation
      // rejects them, but hydration must not hang on invalid data either.
      $outermost = NULL;
      $visited = [$uuid => TRUE];
      $ancestor = $parents[$uuid] ?? NULL;
      while ($ancestor !== NULL && !isset($visited[$ancestor])) {
        $visited[$ancestor] = TRUE;
        if (isset($deferred_roots[$ancestor])) {
          $outermost = $ancestor;
        }
        $ancestor = $parents[$ancestor] ?? NULL;
      }
      if ($outermost !== NULL) {
        $map[$uuid] = $outermost;
      }
    }
    return $map;
  }

  private function getHydratedValue(): array {
    $hydrated = [];

    // Load and bulk set all unique Components used in this tree in a single
    // ::loadMultiple call.
    $components = Component::loadMultiple($this->getComponentIdList());

    // Descendants of a deferred-slots source are not hydrated here: their raw
    // stored values are attached to the deferred root below, and the root's
    // source renders them itself.
    // @see \Drupal\canvas\ComponentSource\ComponentSourceWithDeferredSlotsInterface
    $deferred_descendants = $this->getDeferredSlotDescendants($components);
    $deferred_items_by_root = [];

    // Hydrate all component instances, but only considering props. This
    // essentially means getting the values for each component instance, while
    // ignoring their slots. The result: a flat list of hydrated components, but
    // with all slots empty.
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      $component_id = $item->getComponentId();
      $uuid = $item->getUuid();
      if (isset($deferred_descendants[$uuid])) {
        $deferred_items_by_root[$deferred_descendants[$uuid]][] = $item->getValue();
        continue;
      }
      $component = $components[$component_id];
      \assert($component instanceof Component);
      $component->loadVersion($item->getComponentVersion());

      // Rendering always happens using the live implementation of a component,
      // so load the active version to determine the required props.
      $required_props_with_default_values_in_current_implementation = $component
        ->loadVersion($component->getActiveVersion())
        ->getComponentSource()
        ->getDefaultExplicitInput(only_required: TRUE);
      // Avoid side effects.
      $component->loadVersion($item->getComponentVersion());

      $source = $component->getComponentSource();
      try {
        $explicit_input = $source->getExplicitInput($uuid, $item);
      }
      catch (\Throwable $e) {
        $hydrated[$uuid] = [
          'component' => $component_id,
          // Store the exception to be re-thrown during rendering, so that it
          // can be presented in the same way as exceptions during rendering:
          // - without breaking the rendering of the entire component tree
          // - with the relevant details to a privileged user
          // - without exposing sensitive details to an unprivileged user
          self::HYDRATION_EXCEPTION_KEY => $e,
        ];
        // Continue hydrating the next component instance. (Without trying to
        // hydrate the slots of this component instance, since this component
        // instance won't be renderable anyway.)
        continue;
      }

      $hydrated[$uuid] = [
        'component' => $component_id,
      ] + $source->hydrateComponent(
        $explicit_input,
        $component->getSlotDefinitions(),
        $required_props_with_default_values_in_current_implementation,
      );
      \assert(!\array_key_exists('slots', $hydrated[$uuid]) || \is_array($hydrated[$uuid]['slots']));
      if ($source instanceof ComponentSourceWithDeferredSlotsInterface) {
        // A deferred root renders its slots itself: any hydrated `slots` (for
        // example default slot values) must not reach renderify(), which would
        // call setSlots() and let default content overwrite the source's own
        // rendering. Initialize the deferred key so the source can rely on it
        // even when the slot is empty.
        unset($hydrated[$uuid]['slots']);
        $hydrated[$uuid][ComponentSourceWithDeferredSlotsInterface::DEFERRED_ITEMS_KEY] = [];
      }
    }

    // Attach the raw deferred subtrees to their deferred root, for that root's
    // source to render, replacing the empty default set above. A root whose
    // own hydration failed keeps only its exception: it will not render
    // anyway.
    foreach ($deferred_items_by_root as $root_uuid => $raw_items) {
      if (isset($hydrated[$root_uuid]) && !\array_key_exists(self::HYDRATION_EXCEPTION_KEY, $hydrated[$root_uuid])) {
        $hydrated[$root_uuid][ComponentSourceWithDeferredSlotsInterface::DEFERRED_ITEMS_KEY] = $raw_items;
      }
    }

    // Transform the flat list of hydrated components into a hydrated component
    // tree, by assigning child components to their parent component's slot. If
    // this happens depth-first, then the tree will gradually be built, with the
    // last iteration assigning the last component to the component tree's root.
    foreach ($this->getSlotChildrenDepthFirst() as $parent_uuid => ['slot' => $slot, 'uuid' => $uuid]) {
      if ($parent_uuid === self::ROOT_UUID) {
        continue;
      }

      // Deferred descendants were not hydrated and are not grafted: their raw
      // values already sit on their deferred root.
      // @see \Drupal\canvas\ComponentSource\ComponentSourceWithDeferredSlotsInterface
      if (isset($deferred_descendants[$uuid])) {
        continue;
      }

      // A child component instance can only be placed if its parent offers the
      // slot it claims to live in. A valid component tree guarantees this, but
      // even an invalid one must still render to the maximum possible extent.
      // Best-effort rendering means that some component subtrees (i.e. a child
      // that cannot be rendered, and all its descendants) are omitted during
      // rendering.
      // 4 scenarios can result in a child that cannot be placed. Scenarios 1, 3
      // and 4 require bypassing validation (e.g. through a custom update path,
      // or saving modified entities with component trees without validating
      // them). Scenario 2 can also occur for a valid component tree, because
      // hydration depends on state outside it.
      // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator::validateComponentInstance()
      if (
        // 1. The parent does not exist at all (dangling `parent_uuid`).
        !\array_key_exists($parent_uuid, $hydrated)
        // 2. The parent failed to hydrate, so it has no `slots` key. And
        //    ::renderify() re-throws its exception before reaching slots
        //    anyway.
        || \array_key_exists(self::HYDRATION_EXCEPTION_KEY, $hydrated[$parent_uuid])
        // 3. The parent's ComponentSource has no slots whatsoever (for example
        //    `BlockComponent`), so it never sets a `slots` key.
        || !\array_key_exists('slots', $hydrated[$parent_uuid])
        // 4. The parent has slots, but not the one claimed by this child.
        || !\array_key_exists($slot, $hydrated[$parent_uuid]['slots'])
      ) {
        unset($hydrated[$uuid]);
        continue;
      }

      // Remove default slot value: this slot is populated.
      if (\is_string($hydrated[$parent_uuid]['slots'][$slot])) {
        $hydrated[$parent_uuid]['slots'][$slot] = [];
      }

      \assert(\is_array($hydrated[$parent_uuid]['slots'][$slot]));
      \assert(!\array_key_exists($uuid, $hydrated[$parent_uuid]['slots'][$slot]));
      $hydrated[$parent_uuid]['slots'][$slot][$uuid] = $hydrated[$uuid];
      unset($hydrated[$uuid]);
    }
    return [self::ROOT_UUID => $hydrated];
  }

  private static function buildRenderingContext(ComponentTreeItemList $itemList, ComponentTreeEntityInterface|FieldableEntityInterface $entity): string {
    $entityId = $entity->isNew() ? '-' : $entity->id();
    if ($itemList->getName() !== NULL) {
      return \sprintf('%s %s (%s), field %s', $entity->getEntityType()->getLabel(), $entity->label(), $entityId, $itemList->getName());
    }
    return \sprintf('%s %s (%s)', $entity->getEntityType()->getLabel(), $entity->label(), $entityId);
  }

  /**
   * Retrieves the list of unique types of prop sources used.
   *
   * @return string[]
   *   A list of all unique prop source types in this list of component input
   *   values, for this component tree.
   */
  public function getPropSourceTypes(): array {
    $source_type_prefixes = [];
    foreach ($this as $item) {
      \assert($item instanceof ComponentTreeItem);
      /** @var \Drupal\canvas\Plugin\DataType\ComponentInputs $inputs */
      $inputs = $item->get('inputs');
      $source_type_prefixes = \array_merge($source_type_prefixes, $inputs->getPropSourceTypes());
    }
    return \array_unique($source_type_prefixes);
  }

  /**
   * Merges one exposed slot's per-entity field content into this tree.
   *
   * An empty field keeps the template's default content. Otherwise the field's
   * tree replaces the slot's default content entirely.
   *
   * @param string $parent_uuid
   *   The UUID of the template component instance that owns the slot.
   * @param string $slot_name
   *   The name of the slot on that component instance.
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $slotField
   *   The entity's backing field for this slot.
   *
   * @return $this
   */
  public function injectSlotContent(string $parent_uuid, string $slot_name, ComponentTreeItemList $slotField): self {
    // UUID-keyed sets, so each lookup below is constant time.
    $override_roots = [];
    foreach ($slotField->componentTreeItemsIterator(self::inRootLevel()) as $item) {
      \assert($item instanceof ComponentTreeItem);
      $override_roots[$item->getUuid()] = TRUE;
    }
    if (\count($override_roots) === 0) {
      return $this;
    }

    // Preflight before mutating anything: every override UUID must be new to
    // this tree (minus the default subtree about to be replaced), so a
    // collision throws while the tree is still intact and callers catching the
    // exception render the unmodified template.
    $default_roots = [];
    $existing_uuids = [];
    $is_default_root = self::isChildOfComponentTreeItemSlot($parent_uuid, $slot_name);
    foreach ($this->componentTreeItemsIterator() as $item) {
      \assert($item instanceof ComponentTreeItem);
      $existing_uuids[$item->getUuid()] = TRUE;
      if ($is_default_root($item)) {
        $default_roots[] = $item->getUuid();
      }
    }
    $replaced_uuids = $default_roots === [] ? [] : self::collectSubtreeValues($this, $default_roots);
    $override_values = self::collectSubtreeValues($slotField, \array_keys($override_roots));
    foreach (\array_keys($override_values) as $uuid) {
      if (!isset($replaced_uuids[$uuid]) && isset($existing_uuids[$uuid])) {
        throw new SubtreeInjectionException("Cannot inject subtree because some of its components are already in the final tree.");
      }
    }
    if (\count($default_roots) > 0) {
      // Remove by descending delta so earlier indices stay valid, and so the
      // surviving items keep their stored form (removeItem does not re-set
      // them, unlike a full setValue round-trip).
      $deltas_to_remove = [];
      foreach ($this->componentTreeItemsIterator() as $delta => $item) {
        \assert($item instanceof ComponentTreeItem);
        if (isset($replaced_uuids[$item->getUuid()])) {
          $deltas_to_remove[] = $delta;
        }
      }
      \rsort($deltas_to_remove);
      foreach ($deltas_to_remove as $delta) {
        $this->removeItem($delta);
      }
    }

    // Inject the entity's subtree, nesting each root under the template's real
    // target slot. Descendants keep their parent_uuid and slot, so the merged
    // tree hydrates correctly. Collisions were rejected above, before any
    // mutation.
    foreach ($override_values as $uuid => $value) {
      if (isset($override_roots[$uuid])) {
        // Re-root under the template's real slot, inserting parent_uuid + slot
        // in the canonical column order (right after component_id) so the row
        // matches the shape of any other nested row.
        $rerooted = [];
        foreach ($value as $key => $item_value) {
          if ($key === 'parent_uuid' || $key === 'slot') {
            continue;
          }
          $rerooted[$key] = $item_value;
          if ($key === 'component_id') {
            $rerooted['parent_uuid'] = $parent_uuid;
            $rerooted['slot'] = $slot_name;
          }
        }
        $value = $rerooted;
      }
      $this->appendItem($value);
    }
    return $this;
  }

  /**
   * Merges alias-keyed subtrees into this tree.
   *
   * @param ExposedSlotDefinitions $exposed_slot_info
   * @param \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList $subTreeItemList
   *
   * @return $this
   *
   * @api Kept for backwards compatibility until removal.
   *
   * @deprecated in canvas:1.13.0 and is removed from canvas:2.0.0. Use
   *   ::injectSlotContent() instead.
   *
   * @phpcs:ignore Drupal.Commenting.Deprecated.DeprecatedWrongSeeUrlFormat
   * @see https://www.drupal.org/project/canvas/issues/3591817
   */
  public function injectSubTreeItemList(array $exposed_slot_info, ComponentTreeItemList $subTreeItemList): self {
    @\trigger_error(__METHOD__ . '() is deprecated in canvas:1.13.0 and is removed from canvas:2.0.0. Use ::injectSlotContent() instead. See https://www.drupal.org/project/canvas/issues/3591817', \E_USER_DEPRECATED);
    foreach ($exposed_slot_info as $slot_detail) {
      $parent_uuid = $slot_detail['component_uuid'] ?? NULL;
      $slot = $slot_detail['slot_name'] ?? NULL;
      if ($parent_uuid === NULL) {
        throw new SubtreeInjectionException("Cannot inject subtree because we don't know the UUID of the component instance to target.");
      }
      if ($slot === NULL) {
        throw new SubtreeInjectionException("Cannot inject subtree because we don't know the name of the component slot to target.");
      }
      $existing = \count(\iterator_to_array($this->componentTreeItemsIterator(self::isChildOfComponentTreeItemSlot($parent_uuid, $slot))));
      // The target slot needs to be empty.
      if ($existing !== 0) {
        throw new SubtreeInjectionException("Cannot inject subtree because the targeted slot is not empty.");
      }
      foreach ($subTreeItemList->componentTreeItemsIterator(self::isChildOfComponentTreeItemSlot($parent_uuid, $slot)) as $item) {
        \assert($item instanceof ComponentTreeItem);
        if ($this->getComponentTreeItemByUuid($item->getUuid()) !== NULL) {
          throw new SubtreeInjectionException("Cannot inject subtree because some of its components are already in the final tree.");
        }
        $this->appendItem($item->getValue());
      }
    }
    return $this;
  }

}
