<?php

declare(strict_types=1);

namespace Drupal\canvas\PropSource;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableDependencyInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\Field\FieldItemListInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Prop source that resolves to a prop of the enclosing no-code component.
 *
 * Only a synced pattern's component tree may contain it. While a no-code
 * component instance renders, it resolves to that instance's value for the
 * prop. When the synced pattern renders by itself, as in its editor, it
 * resolves to the prop's first example.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 *
 * @phpstan-import-type ComponentPropSourceArray from PropSourceBase
 * @internal
 */
final class ComponentPropSource extends PropSourceBase implements LinkablePropSourceInterface {

  public function __construct(
    public readonly string $prop,
  ) {}

  /**
   * @return ComponentPropSourceArray
   */
  public function toArray(): array {
    return [
      'sourceType' => $this->getSourceType(),
      'prop' => $this->prop,
    ];
  }

  /**
   * {@inheritdoc}
   */
  public static function parse(array $prop_source): static {
    \assert(isset($prop_source['sourceType']) && $prop_source['sourceType'] === PropSource::getTypePrefix(self::class));
    \assert(isset($prop_source['prop']) && \is_string($prop_source['prop']));
    return new self($prop_source['prop']);
  }

  /**
   * The resolved props of the rendering no-code component instances.
   *
   * Innermost last.
   *
   * @var list<array<string, \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult>>
   */
  private static array $instanceProps = [];

  /**
   * Runs a callback while a no-code component instance renders.
   *
   * @param array<string, \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult> $props
   *   The resolved props of the instance.
   * @param callable(): array $callback
   *   Builds the render array of the no-code component's tree.
   *
   * @return array
   *   The render array.
   *
   * @see \Drupal\canvas\NoCodeRenderContext::render()
   */
  public static function withInstanceProps(array $props, callable $callback): array {
    self::$instanceProps[] = $props;
    try {
      return $callback();
    }
    finally {
      \array_pop(self::$instanceProps);
    }
  }

  /**
   * Whether a no-code component instance is rendering.
   *
   * If not, a synced pattern is rendering by itself, as in its editor.
   */
  public static function isEvaluatingInstance(): bool {
    return self::$instanceProps !== [];
  }

  /**
   * {@inheritdoc}
   *
   * Resolves to the value of the rendering no-code component instance. Without
   * one, resolves to nothing: use ::evaluateExample() instead.
   */
  public function evaluate(?FieldableEntityInterface $host_entity, bool $is_required): EvaluationResult {
    $props = self::$instanceProps === [] ? [] : self::$instanceProps[\count(self::$instanceProps) - 1];
    return $props[$this->prop] ?? new EvaluationResult(NULL);
  }

  /**
   * Evaluates to the prop's first example.
   *
   * Used when a synced pattern renders by itself, as in its editor, so it
   * previews with example values. An example is in the prop's JSON Schema
   * shape, which is the shape of a resolved value.
   *
   * @param array<string, array<string, mixed>> $component_props
   *   The props of the no-code component, in the code component prop format.
   * @param \Drupal\Core\Cache\CacheableDependencyInterface $cacheability
   *   The cacheability of the props: the synced pattern.
   */
  public function evaluateExample(array $component_props, CacheableDependencyInterface $cacheability): EvaluationResult {
    return new EvaluationResult($component_props[$this->prop]['examples'][0] ?? NULL, $cacheability);
  }

  public function asChoice(): string {
    return (string) $this;
  }

  /**
   * {@inheritdoc}
   */
  public function calculateDependencies(FieldableEntityInterface|FieldItemListInterface|null $host_entity = NULL): array {
    return [];
  }

  /**
   * {@inheritdoc}
   *
   * The linked field box shows the prop's title instead.
   *
   * @see \Drupal\canvas\Element\LinkedProp
   */
  public function label(EntityDataDefinitionInterface $host_entity_data_definition): TranslatableMarkup {
    return new TranslatableMarkup('@prop', ['@prop' => $this->prop]);
  }

}
