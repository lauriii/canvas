<?php

declare(strict_types=1);

namespace Drupal\canvas;

use Drupal\canvas\PropSource\ComponentPropSource;

/**
 * The no-code component instances whose trees are rendering, innermost last.
 *
 * A no-code component renders its synced pattern's tree inside its own render.
 * While it does, the tree's ComponentPropSources resolve to the instance's
 * props, and the slots the pattern exposes become outlets for the instance's
 * slot content. A nested no-code component pushes its own context.
 *
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode::renderComponent()
 * @see \Drupal\canvas\PropSource\ComponentPropSource
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 *
 * @phpstan-type NoCodeContext array{pattern: string, outlets: array<string, string>}
 *
 * @internal
 */
final class NoCodeRenderContext {

  /**
   * The render array key that marks a slot outlet.
   *
   * Its value is the exposed slot name.
   *
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode::setSlots()
   */
  public const string OUTLET_KEY = '#canvas_no_code_outlet';

  /**
   * @var list<NoCodeContext>
   */
  private static array $stack = [];

  /**
   * Runs a callback with a context pushed.
   *
   * @param string $pattern
   *   The synced pattern ID.
   * @param array<string, \Drupal\canvas\PropExpressions\StructuredData\EvaluationResult> $props
   *   The resolved props of the instance.
   * @param array<string, string> $outlets
   *   The exposed slot names, keyed by `<component UUID>/<slot name>` of the
   *   inner slot they render in.
   * @param callable(): array $callback
   *   Builds the render array.
   */
  public static function render(string $pattern, array $props, array $outlets, callable $callback): array {
    if (self::contains($pattern)) {
      throw new \LogicException(\sprintf('The %s component contains itself.', $pattern));
    }
    self::$stack[] = ['pattern' => $pattern, 'outlets' => $outlets];
    try {
      // The prop source keeps the props, so prop sources do not depend on
      // rendering infrastructure.
      return ComponentPropSource::withInstanceProps($props, $callback);
    }
    finally {
      array_pop(self::$stack);
    }
  }

  /**
   * @return NoCodeContext|null
   */
  public static function current(): ?array {
    return self::$stack === [] ? NULL : self::$stack[\count(self::$stack) - 1];
  }

  public static function contains(string $pattern): bool {
    return \in_array($pattern, array_column(self::$stack, 'pattern'), TRUE);
  }

  /**
   * The exposed slot rendering in an inner component's slot, if any.
   */
  public static function outlet(string $component_uuid, string $slot): ?string {
    return self::current()['outlets']["$component_uuid/$slot"] ?? NULL;
  }

}
