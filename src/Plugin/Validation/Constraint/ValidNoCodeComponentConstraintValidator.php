<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Layout;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Core\Config\Schema\Mapping;
use Drupal\Core\DependencyInjection\ContainerInjectionInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\Plugin\DataType\ConfigEntityAdapter;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;

/**
 * Validates the no-code component parts of a pattern.
 *
 * Self-nesting through other no-code components is checked against their saved
 * patterns. Rendering still catches self-nesting that this cannot see, such as
 * two drafts that contain each other and are published one after the other.
 *
 * @see \Drupal\canvas\NoCodeRenderContext::render()
 */
final class ValidNoCodeComponentConstraintValidator extends ConstraintValidator implements ContainerInjectionInterface {

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): self {
    return new self(
      $container->get(EntityTypeManagerInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function validate(mixed $value, Constraint $constraint): void {
    \assert($constraint instanceof ValidNoCodeComponentConstraint);
    // This constraint is on both the Pattern entity type and the root of its
    // config schema. Validating the entity (as the HTTP API does) receives the
    // entity: the entity's typed data validates only the config's children.
    // Validating the config (as config import and the config schema checker
    // do) receives the raw config array.
    // @see \Drupal\Core\Entity\Plugin\DataType\ConfigEntityAdapter::getProperties()
    // @see \Drupal\Core\TypedData\TypedDataManager::getCanonicalRepresentation()
    $pattern = match (TRUE) {
      \is_array($value) => $value,
      $value instanceof Pattern => $value->toArray(),
      $value instanceof Mapping => $value->getValue(),
      $value instanceof ConfigEntityAdapter => $value->getEntity()->toArray(),
      default => throw new \UnexpectedValueException(\sprintf('Expected the values of a pattern, found %s.', get_debug_type($value))),
    };
    $tree = \array_values($pattern['component_tree'] ?? []);
    $props = $pattern['props'] ?? [];
    $required = $pattern['required'] ?? [];
    $slots = $pattern['slots'] ?? [];

    $linked = [];
    foreach ($tree as $item) {
      foreach ($item['inputs'] ?? [] as $input_name => $input) {
        if (\is_array($input) && ($input['sourceType'] ?? NULL) === PropSource::ComponentProp->value) {
          $linked[] = [$item, (string) $input_name, (string) ($input['prop'] ?? '')];
        }
      }
    }

    if (empty($pattern['synced'])) {
      // Syncing is one-way: component instances depend on a synced pattern.
      // @see \Drupal\canvas\Entity\Pattern::preSave()
      $id = (string) ($pattern['id'] ?? '');
      $saved = $id !== '' ? $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->loadUnchanged($id) : NULL;
      if ($saved instanceof Pattern && $saved->isSynced()) {
        $this->context->buildViolation($constraint->unsyncComponentMessage)
          ->atPath('synced')
          ->addViolation();
        return;
      }
      if ($props || $slots || $required) {
        $this->context->addViolation($constraint->unsyncedMessage);
      }
      foreach ($linked as [$item, $input_name]) {
        $this->addLinkViolation($constraint->linkOutsideComponentMessage, $item, $input_name);
      }
      return;
    }

    foreach ($required as $prop) {
      if (!\array_key_exists($prop, $props)) {
        $this->context->buildViolation($constraint->unknownRequiredPropMessage)
          ->setParameter('@prop', (string) $prop)
          ->atPath('required')
          ->addViolation();
      }
    }

    // The checks of prop shapes below expect valid prop names, so props with
    // other names are left out of them.
    $named_props = $props;
    foreach ($props as $name => $prop) {
      if (!\preg_match(ValidNoCodeComponentConstraint::PROP_NAME_PATTERN, (string) $name)) {
        unset($named_props[$name]);
        $this->context->buildViolation($constraint->propNameMessage)
          ->setParameter('@prop', (string) ($prop['title'] ?? $name))
          ->atPath("props.$name")
          ->addViolation();
      }
    }

    // Props and slots are both inputs of the Component, keyed by name.
    foreach (\array_intersect_key($props, $slots) as $name => $prop) {
      $this->context->buildViolation($constraint->propSlotNameMessage)
        ->setParameter('@prop', (string) ($prop['title'] ?? $name))
        ->setParameter('@slot', (string) ($slots[$name]['label'] ?? $name))
        ->atPath("props.$name")
        ->addViolation();
    }

    $this->validatePublishedPropShapes($constraint, (string) ($pattern['id'] ?? ''), $named_props);
    $this->validateRetiredNames($constraint, (string) ($pattern['id'] ?? ''), $props, $slots);

    // Props that would not generate a Component are reported here, rather than
    // disabling the Component after the pattern is saved.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery::checkRequirements()
    $id = (string) ($pattern['id'] ?? '');
    foreach (Pattern::checkPropRequirements($id !== '' ? $id : 'pattern', $named_props, \array_values(\array_intersect($required, \array_keys($named_props)))) as $message) {
      [$template, $parameters, $path] = self::getPropRequirementViolation($constraint, $message, $named_props);
      $this->context->buildViolation($template)
        ->setParameters($parameters)
        ->atPath($path)
        ->addViolation();
    }

    try {
      $component_prop_shapes = Pattern::getNormalizedPropShapes($named_props);
    }
    catch (InvalidComponentException) {
      // Invalid props are reported above.
      $component_prop_shapes = [];
    }
    foreach ($linked as [$item, $input_name, $prop]) {
      if (!\array_key_exists($prop, $props)) {
        $this->addLinkViolation($constraint->unknownPropMessage, $item, $input_name);
        continue;
      }
      $input = self::getInput($item, $input_name);
      if ($input === NULL || !\array_key_exists($prop, $component_prop_shapes)) {
        continue;
      }
      [$input_shape, $input_required] = $input;
      $message = $constraint->getLinkMessage($input_shape, $input_required, $component_prop_shapes[$prop], \in_array($prop, $required, TRUE));
      if ($message === NULL) {
        continue;
      }
      $this->addLinkViolation($message, $item, $input_name, ['@prop' => (string) ($props[$prop]['title'] ?? $prop)]);
    }

    $items_by_uuid = \array_column($tree, NULL, 'uuid');
    // Each slot in the tree renders the content of one slot of the component.
    // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode::renderComponent()
    $labels_by_target = [];
    foreach ($slots as $name => $slot) {
      $slot_label = (string) ($slot['label'] ?? $name);
      $target_id = ($slot['component_uuid'] ?? '') . '/' . ($slot['slot_name'] ?? '');
      if (\array_key_exists($target_id, $labels_by_target)) {
        $this->context->buildViolation($constraint->sharedSlotMessage)
          ->setParameter('@slot', $slot_label)
          ->setParameter('@other', $labels_by_target[$target_id])
          ->atPath("slots.$name")
          ->addViolation();
        continue;
      }
      $labels_by_target[$target_id] = $slot_label;
      $target = $items_by_uuid[$slot['component_uuid'] ?? ''] ?? NULL;
      if ($target === NULL) {
        $this->context->buildViolation($constraint->unknownComponentMessage)
          ->setParameter('@slot', $slot_label)
          ->atPath("slots.$name")
          ->addViolation();
        continue;
      }
      $component = Component::load($target['component_id'] ?? '');
      if ($component instanceof Component) {
        try {
          $slot_definitions = $component->getSlotDefinitions($target['component_version'] ?? NULL);
        }
        catch (\OutOfRangeException) {
          // An unknown version is reported by the component tree validation.
          // @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeStructureConstraintValidator
          $slot_definitions = NULL;
        }
        if ($slot_definitions !== NULL && !\array_key_exists($slot['slot_name'] ?? '', $slot_definitions)) {
          $this->context->buildViolation($constraint->unknownSlotMessage)
            ->setParameter('@slot', $slot_label)
            ->setParameter('@component', self::getComponentLabel($target))
            ->atPath("slots.$name")
            ->addViolation();
          continue;
        }
        // The outlet holds the instance's slot content as a single value, so
        // its children cannot carry a placement inside a grid.
        // @see docs/adr/0031-no-code-components-are-synced-patterns.md
        if ($component->getComponentSource() instanceof Layout) {
          $this->context->buildViolation($constraint->layoutSlotMessage)
            ->setParameter('@slot', $slot_label)
            ->atPath("slots.$name")
            ->addViolation();
          continue;
        }
      }
      foreach ($tree as $item) {
        if (($item['parent_uuid'] ?? NULL) === $slot['component_uuid'] && ($item['slot'] ?? NULL) === ($slot['slot_name'] ?? NULL)) {
          $this->context->buildViolation($constraint->nonEmptySlotMessage)
            ->setParameter('@slot', $slot_label)
            ->atPath("slots.$name")
            ->addViolation();
          break;
        }
      }
    }

    $id = (string) ($pattern['id'] ?? '');
    if ($id === '') {
      return;
    }
    $self = NoCodeDiscovery::getComponentConfigEntityId($id);
    $visited = [];
    foreach ($tree as $item) {
      $component_id = (string) ($item['component_id'] ?? '');
      if ($component_id === $self) {
        $this->context->buildViolation($constraint->selfMessage)->atPath('component_tree')->addViolation();
        return;
      }
      if ($this->containsComponent($component_id, $self, $visited)) {
        $this->context->buildViolation($constraint->indirectSelfMessage)
          ->setParameter('@component', self::getComponentLabel($item))
          ->atPath('component_tree')
          ->addViolation();
        return;
      }
    }
  }

  /**
   * Adds a violation for an input linked to a prop.
   *
   * The path names the component instance, so that identical messages for
   * several instances can be told apart, and the review links to each.
   *
   * @param string $message
   *   The message, with the `@input` and `@component` placeholders.
   * @param array{uuid?: string, component_id?: string, component_version?: string, label?: string} $item
   *   A component instance in the pattern's tree.
   * @param string $input_name
   *   The input name.
   * @param array<string, string> $parameters
   *   Additional message parameters.
   */
  private function addLinkViolation(string $message, array $item, string $input_name, array $parameters = []): void {
    [$component_label, $input_label] = self::getInputLabels($item, $input_name);
    $this->context->buildViolation($message)
      ->setParameters(['@input' => $input_label, '@component' => $component_label] + $parameters)
      ->atPath(\sprintf('component_tree.%s.inputs.%s', $item['uuid'] ?? '', $input_name))
      ->addViolation();
  }

  /**
   * Whether a no-code component's saved pattern contains a component.
   *
   * @param string $component_id
   *   A component ID. Only no-code components contain other components.
   * @param string $target
   *   The component ID to look for, at any depth.
   * @param array<string, true> $visited
   *   The component IDs that were already checked, so that existing cycles do
   *   not recurse forever.
   */
  private function containsComponent(string $component_id, string $target, array &$visited): bool {
    if (!\str_starts_with($component_id, NoCode::SOURCE_PLUGIN_ID . '.') || isset($visited[$component_id])) {
      return FALSE;
    }
    $visited[$component_id] = TRUE;
    $pattern = $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->load(NoCodeDiscovery::getSourceSpecificComponentId($component_id));
    if (!$pattern instanceof Pattern) {
      return FALSE;
    }
    foreach (\array_unique(\array_column($pattern->get('component_tree') ?? [], 'component_id')) as $inner) {
      if ($inner === $target || $this->containsComponent((string) $inner, $target, $visited)) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Validates that the props of the saved component keep their shape.
   *
   * Component instances store values in the shape of the props they were
   * created with, so a prop can be removed, but not changed into another type.
   * The prop editor locks the type of saved props, and this also catches a
   * prop that is removed and added again with the same name.
   *
   * @param \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraint $constraint
   *   The constraint.
   * @param string $id
   *   The pattern ID.
   * @param array<string, array<string, mixed>> $props
   *   The props of the pattern.
   */
  private function validatePublishedPropShapes(ValidNoCodeComponentConstraint $constraint, string $id, array $props): void {
    if ($id === '' || $props === []) {
      return;
    }
    $saved = $this->entityTypeManager->getStorage(Pattern::ENTITY_TYPE_ID)->loadUnchanged($id);
    if (!$saved instanceof Pattern || !$saved->isSynced()) {
      return;
    }
    $saved_props = \array_intersect_key($saved->getProps(), $props);
    if ($saved_props === []) {
      return;
    }
    try {
      $saved_shapes = Pattern::getNormalizedPropShapes($saved_props);
      $shapes = Pattern::getNormalizedPropShapes(\array_intersect_key($props, $saved_props));
    }
    catch (InvalidComponentException) {
      // Invalid props are reported by the prop requirements check.
      return;
    }
    foreach ($saved_shapes as $name => $saved_shape) {
      // TRICKY: specifically do NOT use strict comparisons here, because the
      // keys of an object-shaped prop may be ordered differently.
      // @see \Drupal\canvas\Entity\Pattern::canLinkInputToProp()
      if (\array_key_exists($name, $shapes) && $shapes[$name] != $saved_shape) {
        $this->context->buildViolation($constraint->propShapeChangeMessage)
          ->setParameter('@prop', (string) ($props[$name]['title'] ?? $name))
          ->atPath("props.$name")
          ->addViolation();
      }
    }
  }

  /**
   * Validates that props and slots do not take a name the component removed.
   *
   * @param \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraint $constraint
   *   The constraint.
   * @param string $id
   *   The pattern ID.
   * @param array<string, array<string, mixed>> $props
   *   The props of the pattern.
   * @param array<string, array{label?: string}> $slots
   *   The slots of the pattern.
   *
   * @see \Drupal\canvas\Entity\Pattern::getRetiredNames()
   */
  private function validateRetiredNames(ValidNoCodeComponentConstraint $constraint, string $id, array $props, array $slots): void {
    if ($id === '' || ($props === [] && $slots === [])) {
      return;
    }
    $retired = Pattern::getRetiredNames($id);
    foreach (\array_intersect_key($props, \array_flip($retired['props'])) as $name => $prop) {
      $this->context->buildViolation($constraint->retiredPropNameMessage)
        ->setParameter('@prop', (string) ($prop['title'] ?? $name))
        ->atPath("props.$name")
        ->addViolation();
    }
    foreach (\array_intersect_key($slots, \array_flip($retired['slots'])) as $name => $slot) {
      $this->context->buildViolation($constraint->retiredSlotNameMessage)
        ->setParameter('@slot', (string) ($slot['label'] ?? $name))
        ->atPath("slots.$name")
        ->addViolation();
    }
  }

  /**
   * Gets the violation for a message of the prop requirements check.
   *
   * Messages about a prop's example get their own message, which names the
   * prop by its title, at the path of its examples. Other messages are about
   * prop definitions that the prop editor does not produce, so they are passed
   * on as they are.
   *
   * @param \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraint $constraint
   *   The constraint.
   * @param string $message
   *   A message of the prop requirements check.
   * @param array<string, array<string, mixed>> $props
   *   The props of the pattern.
   *
   * @return array{0: string, 1: array<string, string>, 2: string}
   *   The message template, its parameters, and the property path.
   *
   * @see \Drupal\canvas\ComponentMetadataRequirementsChecker::check()
   */
  private static function getPropRequirementViolation(ValidNoCodeComponentConstraint $constraint, string $message, array $props): array {
    foreach ($props as $name => $prop) {
      $parameters = ['@prop' => (string) ($prop['title'] ?? $name)];
      if (\str_starts_with($message, \sprintf('Prop "%s" is required, but does not have example value', $name))) {
        return [$constraint->requiredExampleMessage, $parameters, "props.$name.examples"];
      }
      if (\str_starts_with($message, \sprintf('Prop "%s" has invalid example value', $name))) {
        return [$constraint->invalidExampleMessage, $parameters, "props.$name.examples"];
      }
    }
    return [$constraint->propRequirementsMessage, ['@message' => $message], 'props'];
  }

  /**
   * Gets the label of a component instance in the pattern's tree.
   *
   * @param array{component_id?: string, label?: string} $item
   *   A component instance in the pattern's tree.
   */
  private static function getComponentLabel(array $item): string {
    if (($item['label'] ?? '') !== '') {
      return (string) $item['label'];
    }
    $component = Component::load($item['component_id'] ?? '');
    return $component instanceof Component ? (string) $component->label() : (string) ($item['component_id'] ?? '');
  }

  /**
   * Gets the labels of a component instance and one of its inputs.
   *
   * @param array{component_id?: string, component_version?: string, label?: string} $item
   *   A component instance in the pattern's tree.
   * @param string $input_name
   *   The input name.
   *
   * @return array{0: string, 1: string}
   *   The label of the component instance, and the title of the input, or its
   *   name if it has no title.
   */
  public static function getInputLabels(array $item, string $input_name): array {
    $input_label = $input_name;
    $component = Component::load($item['component_id'] ?? '');
    if ($component instanceof Component) {
      try {
        $source = $component->loadVersion($item['component_version'] ?? '')->getComponentSource();
        if ($source instanceof JsonSchemaPropsComponentSourceBase) {
          $input_label = (string) ($source->getMetadata()->schema['properties'][$input_name]['title'] ?? $input_name);
        }
      }
      catch (\Exception) {
        // Missing versions are reported by the component tree validation.
      }
    }
    return [self::getComponentLabel($item), $input_label];
  }

  /**
   * Gets the shape of a component instance's input, and whether it is required.
   *
   * @param array{component_id?: string, component_version?: string} $item
   *   A component instance in the pattern's tree.
   * @param string $input_name
   *   The input name.
   *
   * @return array{0: array<string, mixed>, 1: bool}|null
   *   The standardized JSON Schema of the input, and whether the instance's
   *   component version requires it, or NULL if it cannot be determined.
   *   Missing components, versions, and props are reported by the component
   *   tree validation.
   */
  private static function getInput(array $item, string $input_name): ?array {
    $component = Component::load($item['component_id'] ?? '');
    if (!$component instanceof Component) {
      return NULL;
    }
    try {
      $source = $component->loadVersion($item['component_version'] ?? '')->getComponentSource();
      if (!$source instanceof JsonSchemaPropsComponentSourceBase) {
        return NULL;
      }
      $definitions = $source->getExplicitInputDefinitions();
    }
    catch (\Exception) {
      return NULL;
    }
    if (!\array_key_exists($input_name, $definitions['shapes'])) {
      return NULL;
    }
    return [$definitions['shapes'][$input_name], \in_array($input_name, $definitions['required'], TRUE)];
  }

}
