<?php

declare(strict_types=1);

namespace Canvas\PHPStan\Collectors;

use Drupal\Core\Config\ConfigInstallerInterface;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Config\Entity\ConfigEntityStorageInterface;
use Drupal\Core\Config\FileStorage;
use PhpParser\Node;
use PhpParser\Node\Expr\CallLike;
use PhpParser\Node\Expr\FuncCall;
use PhpParser\Node\Expr\MethodCall;
use PhpParser\Node\Expr\New_;
use PhpParser\Node\Expr\NullsafeMethodCall;
use PhpParser\Node\Expr\StaticCall;
use PhpParser\Node\Identifier;
use PhpParser\Node\Name;
use PHPStan\Analyser\Scope;
use PHPStan\Collectors\Collector;
use PHPStan\Reflection\MethodReflection;
use PHPStan\Type\ObjectType;
use PHPStan\Type\Type;

/**
 * Collects the calls in each function and method, to make a call graph.
 *
 * For each call, this collects the function or method that makes the call, the
 * function or method that it calls, and if the call creates config.
 *
 * A call creates config if it:
 * - calls ::create() on a config entity class or config entity storage.
 * - makes a FileStorage, which reads the config files of an extension.
 * - calls one of the ConfigInstallerInterface methods that install config.
 *
 * @implements Collector<CallLike, array{caller: string, callee: string|null, creates_config: bool, line: int}>
 *
 * @see \Canvas\PHPStan\Rules\NoConfigCreatingHelpersInUpdateFunctionsRule
 */
final class ConfigCreationCallCollector implements Collector {

  /**
   * The ConfigInstallerInterface methods that install config.
   */
  private const array CONFIG_INSTALLER_METHODS = [
    'installDefaultConfig',
    'installOptionalConfig',
    'installCollectionDefaultConfig',
  ];

  public function getNodeType(): string {
    return CallLike::class;
  }

  public function processNode(Node $node, Scope $scope): ?array {
    $caller = self::getCallerName($scope);
    if ($caller === NULL) {
      return NULL;
    }

    $callee = self::getCalleeName($node, $scope);
    $creates_config = self::isConfigCreation($node, $scope);
    if ($callee === NULL && !$creates_config) {
      return NULL;
    }

    return [
      'caller' => $caller,
      'callee' => $callee,
      'creates_config' => $creates_config,
      'line' => $node->getStartLine(),
    ];
  }

  /**
   * Gets the name of the function or method that contains the scope.
   *
   * @return string|null
   *   A function name, or a method name as "Class::method". NULL if the scope
   *   is not in a function or method.
   */
  public static function getCallerName(Scope $scope): ?string {
    $function = $scope->getFunction();
    if ($function instanceof MethodReflection) {
      return $function->getDeclaringClass()->getName() . '::' . $function->getName();
    }
    return $function?->getName();
  }

  /**
   * Gets the name of the function or method that a call calls.
   *
   * @return string|null
   *   A function name, or a method name as "Class::method". NULL if the call
   *   target is not known.
   */
  private static function getCalleeName(CallLike $node, Scope $scope): ?string {
    if ($node instanceof FuncCall && $node->name instanceof Name) {
      return $node->name->toString();
    }

    if (!\property_exists($node, 'name') || !$node->name instanceof Identifier) {
      return NULL;
    }
    $method_name = $node->name->toString();

    if ($node instanceof MethodCall || $node instanceof NullsafeMethodCall) {
      $type = $scope->getType($node->var);
    }
    elseif ($node instanceof StaticCall && $node->class instanceof Name) {
      $type = new ObjectType($scope->resolveName($node->class));
    }
    else {
      return NULL;
    }
    if (!$type->hasMethod($method_name)->yes()) {
      return NULL;
    }

    $method = $scope->getMethodReflection($type, $method_name);
    if ($method === NULL) {
      return NULL;
    }
    return $method->getDeclaringClass()->getName() . '::' . $method->getName();
  }

  /**
   * Checks if a call creates config.
   */
  private static function isConfigCreation(CallLike $node, Scope $scope): bool {
    if ($node instanceof New_) {
      return self::isType($scope->getType($node), FileStorage::class);
    }

    if (!\property_exists($node, 'name') || !$node->name instanceof Identifier) {
      return FALSE;
    }
    $method_name = $node->name->toString();

    if ($node instanceof StaticCall && $node->class instanceof Name) {
      $class = new ObjectType($scope->resolveName($node->class));
      return $method_name === 'create' && self::isType($class, ConfigEntityInterface::class);
    }

    if ($node instanceof MethodCall || $node instanceof NullsafeMethodCall) {
      $type = $scope->getType($node->var);
      if ($method_name === 'create') {
        return self::isType($type, ConfigEntityStorageInterface::class);
      }
      return \in_array($method_name, self::CONFIG_INSTALLER_METHODS, TRUE)
        && self::isType($type, ConfigInstallerInterface::class);
    }

    return FALSE;
  }

  /**
   * Checks if a type is a class or interface, or a subtype of it.
   */
  private static function isType(Type $type, string $class): bool {
    return (new ObjectType($class))->isSuperTypeOf($type)->yes();
  }

}
