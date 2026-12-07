<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\ComponentDoesNotMeetRequirementsException;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\Core\DependencyInjection\ContainerInjectionInterface;
use Drupal\Core\Render\Component\Exception\InvalidComponentException;
use Drupal\Core\Theme\Component\ComponentValidator;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;
use Symfony\Component\Validator\Exception\UnexpectedTypeException;
use Symfony\Component\Validator\Exception\UnexpectedValueException;

/**
 * @internal
 */
final class JsComponentHasValidAndSupportedSdcMetadataConstraintValidator extends ConstraintValidator implements ContainerInjectionInterface {

  /**
   * The prop names that core's component validator accepts.
   *
   * @see \Drupal\Core\Theme\Component\ComponentValidator::validateDefinition()
   */
  private const string TWIG_VARIABLE_NAME = '/^[a-zA-Z_][a-zA-Z0-9_]*$/';

  public function __construct(
    private readonly ComponentValidator $componentValidator,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): static {
    return new static(
      $container->get(ComponentValidator::class),
    );
  }

  /**
   * {@inheritdoc}
   *
   * @throws \Symfony\Component\Validator\Exception\UnexpectedTypeException
   *   Thrown when the given constraint is not supported by this validator.
   * @throws \Symfony\Component\Validator\Exception\UnexpectedValueException
   *   Thrown when the given value is not supported by this validator.
   */
  public function validate(mixed $data, Constraint $constraint): void {
    if (!$constraint instanceof JsComponentHasValidAndSupportedSdcMetadataConstraint) {
      throw new UnexpectedTypeException($constraint, JsComponentHasValidAndSupportedSdcMetadataConstraint::class);
    }

    if (!$data instanceof JavaScriptComponent) {
      throw new UnexpectedValueException($data, JavaScriptComponent::class);
    }

    [$equivalent_sdc_definition, $prop_names_by_placeholder] = self::replacePropNamesThatAreNotTwigVariables($data->toSdcDefinition());
    try {
      $result = $this->componentValidator->validateDefinition($equivalent_sdc_definition, TRUE);
      \assert($result === TRUE);
    }
    catch (InvalidComponentException $e) {
      $this->context->addViolation(\strtr($e->getMessage(), $prop_names_by_placeholder));
      return;
    }

    // The JavaScriptComponent has *valid* SDC metadata, but does it also meet
    // Canvas's additional requirements? Only then is it supported by Canvas.
    try {
      $data->checkRequirements();
    }
    catch (ComponentDoesNotMeetRequirementsException $e) {
      foreach ($e->getMessages() as $message) {
        $this->context->addViolation($message);
      }
    }
  }

  /**
   * Replaces the prop names that are not valid Twig variable names.
   *
   * Since Drupal 11.5, core's component validator only accepts prop names that
   * are valid Twig variable names. The props of a code component are passed to
   * JavaScript, not to Twig, so a code component can use other prop names, for
   * example in a non-Latin script. Before validation, each such prop name is
   * replaced with a placeholder. A prop name that is also a slot name is kept,
   * so core's validator still reports the collision.
   *
   * @param array $definition
   *   The SDC definition of a code component.
   *
   * @return array{0: array, 1: array<string, string>}
   *   The definition with the placeholders, and the original prop names keyed
   *   by placeholder.
   *
   * @todo Remove this once Canvas disallows these prop names in https://git.drupalcode.org/project/canvas/-/work_items/3592485.
   *
   * @see https://www.drupal.org/i/3465228
   * @see \Drupal\canvas\Entity\JavaScriptComponent::toSdcDefinition()
   */
  private static function replacePropNamesThatAreNotTwigVariables(array $definition): array {
    $slot_names = \array_map(\strval(...), \array_keys($definition['slots'] ?? []));
    $taken_names = [...\array_map(\strval(...), \array_keys($definition['props']['properties'])), ...$slot_names];
    $properties = [];
    $placeholders_by_prop_name = [];
    foreach ($definition['props']['properties'] as $prop_name => $prop_definition) {
      $prop_name = (string) $prop_name;
      if (\preg_match(self::TWIG_VARIABLE_NAME, $prop_name) === 1 || \in_array($prop_name, $slot_names, TRUE)) {
        $properties[$prop_name] = $prop_definition;
        continue;
      }
      $i = 0;
      do {
        $placeholder = 'canvas_prop_' . $i++;
      } while (\in_array($placeholder, $taken_names, TRUE));
      $taken_names[] = $placeholder;
      $placeholders_by_prop_name[$prop_name] = $placeholder;
      $properties[$placeholder] = $prop_definition;
    }
    $definition['props']['properties'] = $properties;
    if (isset($definition['props']['required'])) {
      $definition['props']['required'] = \array_map(
        static fn (string $prop_name): string => $placeholders_by_prop_name[$prop_name] ?? $prop_name,
        $definition['props']['required'],
      );
    }
    return [$definition, \array_flip($placeholders_by_prop_name)];
  }

}
