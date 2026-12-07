<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EntityHandlers;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\EntityHandlers\ComponentAccessControlHandler;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the `use` and `view` operations on Components.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ComponentAccessControlHandler::class)]
#[Group('canvas')]
final class ComponentAccessControlHandlerTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use UserCreationTrait;

  private const string COMPONENT_ID = 'sdc.canvas_test_sdc.my-cta';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_access',
    'canvas_test_sdc',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->generateComponentConfig();
    // A user with access to the Canvas UI.
    $this->setUpCurrentUser(['uid' => 2], [Pattern::ADMIN_PERMISSION]);
  }

  /**
   * Tests the access results, with and without access hook results.
   *
   * @param bool $status
   *   The status of the Component.
   * @param array<string, 'allowed'|'forbidden'> $hook_results
   *   The access hook results, keyed by operation.
   * @param 'allowed'|'neutral'|'forbidden' $expected_view
   *   The expected `view` access result.
   * @param 'allowed'|'neutral'|'forbidden' $expected_use
   *   The expected `use` access result.
   */
  #[DataProvider('providerAccess')]
  public function testAccess(bool $status, array $hook_results, string $expected_view, string $expected_use): void {
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $component->setStatus($status)->save();
    $this->container->get('keyvalue')->get('canvas_test_access')
      ->set('component_access', [self::COMPONENT_ID => $hook_results]);
    $this->container->get(EntityTypeManagerInterface::class)
      ->getAccessControlHandler(Component::ENTITY_TYPE_ID)
      ->resetCache();

    $view = $component->access('view', return_as_object: TRUE);
    $use = $component->access('use', return_as_object: TRUE);
    self::assertInstanceOf(AccessResult::class, $view);
    self::assertInstanceOf(AccessResult::class, $use);
    self::assertSame($expected_view, self::outcome($view));
    self::assertSame($expected_use, self::outcome($use));

    // Unless a hook forbids `use` outright, `use` depends on everything `view`
    // depends on, and also on the Component unless `view` is forbidden.
    if (($hook_results['use'] ?? NULL) !== 'forbidden') {
      self::assertEmpty(\array_diff($view->getCacheContexts(), $use->getCacheContexts()));
      if (($hook_results['view'] ?? NULL) !== 'forbidden') {
        self::assertContains('config:canvas.component.' . self::COMPONENT_ID, $use->getCacheTags());
      }
    }
    // `view label` stays as it was: Canvas UI access only.
    self::assertTrue($component->access('view label'));
  }

  public static function providerAccess(): iterable {
    yield 'enabled' => [TRUE, [], 'allowed', 'allowed'];
    yield 'disabled' => [FALSE, [], 'neutral', 'forbidden'];
    // Core merges hook results using ::orIf(), so a hook that allows `use`
    // must not override the status.
    yield 'disabled, hook allows use' => [FALSE, ['use' => 'allowed'], 'neutral', 'forbidden'];
    yield 'disabled, hook allows view and use' => [FALSE, ['view' => 'allowed', 'use' => 'allowed'], 'allowed', 'forbidden'];
    // A module that forbids `view` also forbids `use`, without knowing `use`.
    yield 'enabled, hook forbids view' => [TRUE, ['view' => 'forbidden'], 'forbidden', 'forbidden'];
    // Forbidding `use` restricts adding new instances only: the Component
    // stays visible.
    yield 'enabled, hook forbids use' => [TRUE, ['use' => 'forbidden'], 'allowed', 'forbidden'];
  }

  /**
   * Tests that `use` does not fall back to the admin permission.
   */
  public function testUseIsNotGrantedByAdminPermission(): void {
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $component->disable()->save();
    $admin = $this->createUser([Component::ADMIN_PERMISSION, Pattern::ADMIN_PERMISSION]);
    self::assertTrue($component->access('update', $admin));
    self::assertFalse($component->access('use', $admin));
  }

  private static function outcome(AccessResultInterface $access): string {
    return match (TRUE) {
      $access->isAllowed() => 'allowed',
      $access->isForbidden() => 'forbidden',
      default => 'neutral',
    };
  }

}
