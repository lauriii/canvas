<?php

declare(strict_types=1);

namespace Canvas\PHPStan\Rules;

use Canvas\PHPStan\Collectors\ConfigCreationCallCollector;
use PhpParser\Node;
use PHPStan\Analyser\Scope;
use PHPStan\Node\CollectedDataNode;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;

/**
 * Disallows update functions from calling helpers that create config.
 *
 * A helper that creates config, directly or through other calls, has the
 * values of the current release. A later release can change these values, and
 * a site can skip releases when it updates. An update function that calls the
 * helper can thus make config that is different from what its release
 * intended. When the update is released, sites that already ran it cannot be
 * found, so its errors cannot be repaired.
 *
 * Write the values in the update function instead. An update function that
 * calls ::create() with its own values is correct.
 *
 * A helper can be the only definition of the config that it creates. Then all
 * sites get the config from the helper, and the update function must use it
 * too. Ignore the error with a @phpstan-ignore comment that gives the reason.
 *
 * Think of the helpers as a family tree: if a method creates config, then all
 * the methods that call it also create config, and so do their callers.
 *
 * @implements Rule<CollectedDataNode>
 *
 * @see \Canvas\PHPStan\Collectors\ConfigCreationCallCollector
 * @see \Canvas\PHPStan\Rules\NoShippedConfigInUpdateFunctionsRule
 * @see https://git.drupalcode.org/project/canvas/-/work_items/3592508
 */
final class NoConfigCreatingHelpersInUpdateFunctionsRule implements Rule {

  public function getNodeType(): string {
    return CollectedDataNode::class;
  }

  public function processNode(Node $node, Scope $scope): array {
    \assert($node instanceof CollectedDataNode);
    $calls_by_file = $node->get(ConfigCreationCallCollector::class);

    $calls = [];
    foreach ($calls_by_file as $file => $file_calls) {
      foreach ($file_calls as $call) {
        $calls[] = ['file' => $file] + $call;
      }
    }
    $creators = self::getConfigCreators($calls);

    $errors = [];
    foreach ($calls as $call) {
      if (!self::isUpdateFunction($call['caller'])) {
        continue;
      }
      if ($call['callee'] === NULL || !isset($creators[$call['callee']])) {
        continue;
      }
      $errors[] = RuleErrorBuilder::message(\sprintf(
        'Update functions must not call helpers that create config, but %s() creates config. Its values can change in a later release, and sites can skip releases. Write the values in the update function: call ::create() with those values there. If the helper is the only definition of that config, ignore this error with a @phpstan-ignore comment that gives the reason.',
        $call['callee'],
      ))
        ->file($call['file'])
        ->line($call['line'])
        ->identifier('canvas.noConfigCreatingHelpersInUpdateFunctions')
        ->build();
    }
    return $errors;
  }

  /**
   * Gets the functions and methods that create config, directly or not.
   *
   * @param list<array{caller: string, callee: string|null, creates_config: bool, line: int, file: string}> $calls
   *   The calls in all analyzed code.
   *
   * @return array<string, true>
   *   The names of the functions and methods that create config, as keys.
   */
  private static function getConfigCreators(array $calls): array {
    $creators = [];
    $callees_by_caller = [];
    foreach ($calls as $call) {
      if ($call['creates_config']) {
        $creators[$call['caller']] = TRUE;
      }
      if ($call['callee'] !== NULL) {
        $callees_by_caller[$call['caller']][$call['callee']] = TRUE;
      }
    }

    // Add the callers of the creators, until no more callers are found.
    do {
      $found_creator = FALSE;
      foreach ($callees_by_caller as $caller => $callees) {
        if (isset($creators[$caller])) {
          continue;
        }
        if (array_intersect_key($callees, $creators)) {
          $creators[$caller] = TRUE;
          $found_creator = TRUE;
        }
      }
    } while ($found_creator);

    return $creators;
  }

  /**
   * Checks if a name is of a hook_update_N() or hook_post_update_NAME().
   */
  private static function isUpdateFunction(string $name): bool {
    return !str_contains($name, '::')
      && (bool) \preg_match('/_(post_update_\w+|update_\d+)$/', $name);
  }

}
