<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\canvas_workflows\Plugin\WorkflowType\WorkspaceReviewWorkflowType;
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
use Drupal\workspaces\WorkspaceInterface;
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

    // A workspace that exists before canvas_workflows is installed has no
    // stored review workflow.
    Workspace::create(['id' => 'preexisting', 'label' => 'Preexisting', 'uid' => 1])->save();
    // A workspace a module keeps for its own purpose, such as an automated
    // sync, uses its own provider. Core saves it without the provider being
    // registered.
    Workspace::create(['id' => 'preexisting_sync', 'label' => 'Sync', 'uid' => 1, 'provider' => 'test'])->save();

    // canvas_workflows adds workspace base fields and ships a workflow; both
    // must install cleanly and leave no trace after uninstall.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_workflows']);
    self::assertTrue($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas_workflows'));
    $workspace_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace');
    $main = $workspace_storage->loadUnchanged(AutoSaveWorkspace::ID);
    self::assertInstanceOf(WorkspaceInterface::class, $main);
    self::assertTrue($main->hasField('canvas_workspace_status'));
    // Main stores no review data: it is outside the review process.
    foreach (['canvas_workspace_status', 'canvas_review_workflow', 'canvas_scheduled_publish_at'] as $field_name) {
      self::assertTrue($main->get($field_name)->isEmpty(), "$field_name is empty on the Main workspace.");
    }
    // A named workspace that existed before the install requires review.
    $preexisting = $workspace_storage->loadUnchanged('preexisting');
    self::assertInstanceOf(WorkspaceInterface::class, $preexisting);
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $preexisting->get('canvas_review_workflow')->target_id);
    self::assertTrue($preexisting->get('canvas_workspace_status')->isEmpty());
    // A workspace of another provider is outside the review process, so it
    // is left without a review workflow.
    $preexisting_sync = $workspace_storage->loadUnchanged('preexisting_sync');
    self::assertInstanceOf(WorkspaceInterface::class, $preexisting_sync);
    self::assertTrue($preexisting_sync->get('canvas_review_workflow')->isEmpty());
    // The same applies when the module is installed by a config import.
    $preexisting->set('canvas_review_workflow', NULL)->save();
    $this->container->get(ModuleHandlerInterface::class)->loadInclude('canvas_workflows', 'install');
    canvas_workflows_install(TRUE);
    $preexisting = $workspace_storage->loadUnchanged('preexisting');
    self::assertInstanceOf(WorkspaceInterface::class, $preexisting);
    self::assertSame(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID, $preexisting->get('canvas_review_workflow')->target_id);
    $preexisting_sync = $workspace_storage->loadUnchanged('preexisting_sync');
    self::assertInstanceOf(WorkspaceInterface::class, $preexisting_sync);
    self::assertTrue($preexisting_sync->get('canvas_review_workflow')->isEmpty());
    $workflow_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workflow');
    self::assertNotNull($workflow_storage->load(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID));

    // A named workspace stores its review workflow. Core moves stored
    // base field values aside when the module is uninstalled, so the data
    // does not block the uninstall.
    // @see \Drupal\Core\Field\FieldStorageDefinitionListener::onFieldStorageDefinitionDelete()
    $named = Workspace::create(['id' => 'named', 'label' => 'Named']);
    $named->save();
    self::assertFalse($named->get('canvas_review_workflow')->isEmpty());

    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_workflows']);
    self::assertFalse($this->container->get(ModuleHandlerInterface::class)->moduleExists('canvas_workflows'));
    $workspace_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace');
    $main = $workspace_storage->loadUnchanged(AutoSaveWorkspace::ID);
    self::assertInstanceOf(WorkspaceInterface::class, $main);
    self::assertFalse($main->hasField('canvas_workspace_status'), 'The review base fields are removed with the sub-module.');
    self::assertNull($this->container->get(EntityTypeManagerInterface::class)->getStorage('workflow')->load(WorkspaceReviewWorkflowType::DEFAULT_WORKFLOW_ID), 'The shipped workflow is removed with the sub-module.');

    // These workspaces must not block the workspaces uninstall validated
    // below.
    $named_workspaces = $workspace_storage->loadMultiple(['preexisting', 'preexisting_sync', 'named']);
    self::assertCount(3, $named_workspaces);
    $workspace_storage->delete($named_workspaces);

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
