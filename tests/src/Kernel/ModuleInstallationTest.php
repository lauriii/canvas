<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\Core\Entity\EntityStorageException;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleHandlerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\entity_test\Entity\EntityTest;
use Drupal\KernelTests\KernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests module installation.
 *
 * Note this cannot use CanvasKernelTestBase because it needs to test
 * installation and uninstallation of the module, which is not possible when the
 * module is already installed for the test class.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class ModuleInstallationTest extends KernelTestBase {

  use UserCreationTrait;

  protected static $modules = ['system', 'user', 'entity_test'];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installSchema('user', ['users_data']);
    $this->installEntitySchema('user');
    $this->installEntitySchema('entity_test');
  }

  public function testModuleInstallation(): void {
    self::assertFalse($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas'));
    self::assertFalse($this->container->get(ModuleHandlerInterface::class)->moduleExists('workspaces'));
    self::assertFalse($this->container->get(ThemeHandlerInterface::class)->themeExists('canvas_stark'));

    $this->container->get(ModuleInstallerInterface::class)->install(['canvas']);
    self::assertTrue($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas'));
    $this->assertTCanvasStarkThemeExists();
    $this->assertMainWorkspaceExists();

    Workspace::create(['id' => 'stage', 'label' => 'Stage', 'uid' => 1])->save();

    $test_entity = EntityTest::create([
      'name' => 'Test entity',
    ]);
    $test_entity->save();

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = \Drupal::service(AutoSaveManager::class);
    // Update a value to allow auto-save to be stored.
    $test_entity->set('name', 'I can haz auto save');
    $autoSave->saveEntity($test_entity);
    self::assertCount(1, $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas']);
    self::assertFalse($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas'));
    $this->assertTCanvasStarkThemeExists();
    self::assertCount(0, $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE), 'Auto-save items are removed after uninstallation.');
    // Workspaces stays installed, without the Main workspace: its workspace
    // provider is gone with Canvas.
    self::assertTrue($this->container->get(ModuleHandlerInterface::class)->moduleExists('workspaces'));
    $workspace_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace');
    $workspace_storage->resetCache();
    self::assertNull($workspace_storage->load(AutoSaveWorkspace::ID));
    $stage = $workspace_storage->load('stage');
    self::assertInstanceOf(Workspace::class, $stage, 'Other workspaces are kept.');
    // Access checks on the remaining workspaces work without the provider.
    $viewer = $this->createUser(['view any workspace']);
    self::assertInstanceOf(User::class, $viewer);
    self::assertTrue($stage->access('view', $viewer));
    // Workspaces can be uninstalled once the other workspaces are deleted.
    $stage->delete();
    self::assertSame([], $this->container->get(ModuleInstallerInterface::class)->validateUninstall(['workspaces']));

    // Installing the module after uninstallation does not lead to errors, and
    // creates the Main workspace again.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas']);
    self::assertTrue($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas'));
    $this->assertTCanvasStarkThemeExists();
    $this->assertMainWorkspaceExists();
  }

  /**
   * The Main workspace cannot be deleted; other workspaces can.
   *
   * @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
   * @see \Drupal\canvas\Hook\WorkspaceAutoSaveRevisionHooks::workspacePredelete()
   */
  public function testMainWorkspaceCannotBeDeleted(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas']);
    $main = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($main);
    $other = Workspace::create(['id' => 'stage', 'label' => 'Stage', 'uid' => 1]);
    $other->save();

    $admin = $this->createUser(['administer workspaces']);
    self::assertInstanceOf(User::class, $admin);
    self::assertFalse($main->access('view', $admin), 'The Main workspace can only be viewed in a Canvas editor request.');
    self::assertFalse($main->access('delete', $admin), 'The Main workspace cannot be deleted, even by administrators.');
    self::assertTrue($other->access('delete', $admin), 'The delete guard only covers the Main workspace.');

    $other->delete();
    self::assertNull(Workspace::load('stage'));

    $this->expectException(EntityStorageException::class);
    $this->expectExceptionMessage('The "canvas_default" workspace (Canvas drafts) cannot be deleted until the Canvas module is uninstalled.');
    $main->delete();
  }

  private function assertTCanvasStarkThemeExists(): void {
    $this->container->get(ThemeHandlerInterface::class)->reset();
    self::assertTrue($this->container->get(ThemeHandlerInterface::class)->themeExists('canvas_stark'));
  }

  /**
   * Asserts Workspaces is installed and the Main workspace exists.
   *
   * @see canvas_install()
   */
  private function assertMainWorkspaceExists(): void {
    self::assertTrue($this->container->get(ModuleHandlerInterface::class)->moduleExists('workspaces'));
    $workspace = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->load(AutoSaveWorkspace::ID);
    self::assertInstanceOf(Workspace::class, $workspace);
    self::assertSame(AutoSaveWorkspace::LABEL, $workspace->label());
    self::assertSame(CanvasMainWorkspaceProvider::ID, $workspace->get('provider')->value);
  }

}
