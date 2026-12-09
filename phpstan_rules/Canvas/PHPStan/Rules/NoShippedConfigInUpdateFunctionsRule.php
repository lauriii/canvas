<?php

declare(strict_types=1);

namespace Canvas\PHPStan\Rules;

use Drupal\Core\Config\ConfigInstallerInterface;
use Drupal\Core\Config\FileStorage;
use PhpParser\Node;
use PhpParser\Node\Expr\CallLike;
use PhpParser\Node\Expr\MethodCall;
use PhpParser\Node\Expr\New_;
use PhpParser\Node\Expr\NullsafeMethodCall;
use PhpParser\Node\Identifier;
use PHPStan\Analyser\Scope;
use PHPStan\Reflection\FunctionReflection;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\ObjectType;
use PHPStan\Type\VerbosityLevel;

/**
 * Disallows reading a module's shipped config in update functions.
 *
 * The files in config/install and config/optional can change in a later
 * release, and a site can skip releases when it updates. An update function
 * that reads these files can thus make config that is different from what its
 * release intended. When the update is released, sites that already ran it
 * cannot be found, so its errors cannot be repaired.
 *
 * Write the values in the update function instead.
 *
 * This rule finds the calls in the update function itself. Another rule finds
 * the helpers that update functions call.
 *
 * @implements Rule<CallLike>
 *
 * @see \Canvas\PHPStan\Rules\NoConfigCreatingHelpersInUpdateFunctionsRule
 * @see https://git.drupalcode.org/project/canvas/-/work_items/3592508
 */
final class NoShippedConfigInUpdateFunctionsRule implements Rule {

  /**
   * The ConfigInstallerInterface methods that read shipped config.
   */
  private const array CONFIG_INSTALLER_METHODS = [
    'installDefaultConfig',
    'installOptionalConfig',
    'installCollectionDefaultConfig',
  ];

  public function getNodeType(): string {
    return CallLike::class;
  }

  public function processNode(Node $node, Scope $scope): array {
    if (!self::isInUpdateFunction($scope)) {
      return [];
    }

    $violation = self::getViolation($node, $scope);
    if ($violation === NULL) {
      return [];
    }

    return [
      RuleErrorBuilder::message(\sprintf(
        'Update functions must not read shipped config, but %s does. Shipped config can change in a later release, and sites can skip releases. Write the values in the update function: call ::create() with those values there.',
        $violation,
      ))
        ->identifier('canvas.noShippedConfigInUpdateFunctions')
        ->build(),
    ];
  }

  /**
   * Checks if the scope is in a hook_update_N() or hook_post_update_NAME().
   */
  private static function isInUpdateFunction(Scope $scope): bool {
    $function = $scope->getFunction();
    if ($function instanceof FunctionReflection) {
      return (bool) \preg_match('/_(post_update_\w+|update_\d+)$/', $function->getName());
    }
    return FALSE;
  }

  /**
   * Gets a description of the call if it reads shipped config.
   *
   * @return string|null
   *   The description, or NULL if the call does not read shipped config.
   */
  private static function getViolation(CallLike $node, Scope $scope): ?string {
    if ($node instanceof New_) {
      $type = $scope->getType($node);
      if ((new ObjectType(FileStorage::class))->isSuperTypeOf($type)->yes()) {
        return \sprintf('new %s()', $type->describe(VerbosityLevel::typeOnly()));
      }
      return NULL;
    }

    if ($node instanceof MethodCall || $node instanceof NullsafeMethodCall) {
      if (!$node->name instanceof Identifier) {
        return NULL;
      }
      $method = $node->name->toString();
      $is_config_installer = (new ObjectType(ConfigInstallerInterface::class))->isSuperTypeOf($scope->getType($node->var))->yes();
      if ($is_config_installer && \in_array($method, self::CONFIG_INSTALLER_METHODS, TRUE)) {
        return \sprintf('ConfigInstallerInterface::%s()', $method);
      }
    }

    return NULL;
  }

}
