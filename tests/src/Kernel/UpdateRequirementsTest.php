<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Hook\UpdateHooks;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\Requirement\RequirementSeverity;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the requirements Canvas reports before database updates.
 *
 * @see \Drupal\canvas\Hook\UpdateHooks::updateRequirements()
 */
#[CoversClass(UpdateHooks::class)]
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class UpdateRequirementsTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  public function testWarningWithAssertionsEnabled(): void {
    self::assertSame('1', \ini_get('zend.assertions'), 'PHP assertions must be enabled for this test.');

    $requirements = $this->container->get(ModuleHandlerInterface::class)->invoke('canvas', 'update_requirements');

    self::assertIsArray($requirements);
    self::assertSame(['canvas_assertions'], \array_keys($requirements));
    self::assertSame(RequirementSeverity::Warning, $requirements['canvas_assertions']['severity']);
    self::assertStringContainsString("Canvas' assertions are for Canvas development, not for sites.", (string) $requirements['canvas_assertions']['description']);
    self::assertStringContainsString('https://www.drupal.org/docs/develop/drupal-apis/runtime-assertions', (string) $requirements['canvas_assertions']['description']);
  }

  public function testNoWarningWithAssertionsDisabled(): void {
    \ini_set('zend.assertions', '0');
    try {
      $requirements = $this->container->get(ModuleHandlerInterface::class)->invoke('canvas', 'update_requirements');
    }
    finally {
      \ini_set('zend.assertions', '1');
    }

    self::assertSame([], $requirements);
  }

  /**
   * A 1.x auto-save draft of a deleted user blocks the database updates.
   */
  public function testErrorWithAutoSaveDraftOfDeletedUser(): void {
    $this->installEntitySchema('user');
    $this->installSchema('user', ['users_data']);
    // The anonymous user is an account: its drafts do not block the update.
    User::create(['uid' => 0, 'name' => '', 'status' => 0])->save();
    $editor = $this->createUser();
    self::assertInstanceOf(User::class, $editor);
    $deleted = $this->createUser();
    self::assertInstanceOf(User::class, $deleted);
    $deleted_uid = (int) $deleted->id();

    $store = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE);
    $store->set('canvas_page:1:en', ['owner' => (int) $editor->id()]);
    $store->set('canvas_page:2:en', ['owner' => $deleted_uid]);
    $store->set('canvas_page:3:en', ['owner' => 0]);
    $store->set('js_component:hero', ['owner' => $deleted_uid]);
    // A row without an owner has no editor to keep.
    $store->set('canvas_page:4:en', []);

    self::assertSame([], $this->requirementsWithoutAssertionsWarning(), 'Drafts of existing users do not block the update.');

    $deleted->delete();
    $requirements = $this->requirementsWithoutAssertionsWarning();
    self::assertSame(['canvas_auto_save_deleted_owner'], \array_keys($requirements));
    self::assertSame(RequirementSeverity::Error, $requirements['canvas_auto_save_deleted_owner']['severity']);
    self::assertSame('2 drafts', (string) $requirements['canvas_auto_save_deleted_owner']['value']);
    $description = (string) $requirements['canvas_auto_save_deleted_owner']['description'];
    self::assertStringContainsString('<em class="placeholder">canvas_page:2:en, js_component:hero</em>', $description);

    // Once the drafts are gone, the update is allowed again.
    $store->deleteMultiple(['canvas_page:2:en', 'js_component:hero']);
    self::assertSame([], $this->requirementsWithoutAssertionsWarning());
  }

  /**
   * Canvas' update requirements, without the PHP assertions warning.
   *
   * @return array<string, array<string, mixed>>
   *
   * @phpstan-impure
   */
  private function requirementsWithoutAssertionsWarning(): array {
    $requirements = $this->container->get(ModuleHandlerInterface::class)->invoke('canvas', 'update_requirements');
    self::assertIsArray($requirements);
    return \array_diff_key($requirements, ['canvas_assertions' => TRUE]);
  }

}
