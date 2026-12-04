<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional\Update;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Url;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Tests the Workspaces auto-save upgrade path on the bare Canvas dump.
 *
 * Canvas_update_11201() enables Workspaces and Workspaces UI, installs the
 * staging schema and creates the Main workspace; canvas_post_update_0031 then
 * moves 1.x `canvas.auto_save` key-value rows into workspace staging. Key-value
 * data is seeded before the updates and must be gone afterward.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator
 *
 * @legacy-covers \canvas_update_11201
 * @legacy-covers \canvas_post_update_0031_migrate_auto_save_to_workspace
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_update_path')]
final class CanvasWorkspacesAutoSaveUpdate11201Test extends CanvasUpdatePathTestBase {

  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected function setDatabaseDumpFiles(): void {
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/drupal-11.2.10-with-canvas-1.2.0.bare.php.gz';
  }

  /**
   * Legacy key-value auto-saves end up in workspace staging after updates.
   */
  public function testLegacyKvAutoSaveMigratedToWorkspaceAfterUpdates(): void {
    $storage = \Drupal::entityTypeManager()->getStorage(Page::ENTITY_TYPE_ID);
    $ids = $storage->getQuery()->accessCheck(FALSE)->range(0, 1)->execute();
    self::assertNotEmpty($ids, 'The update fixture must contain at least one canvas page.');
    $page = $storage->load(reset($ids));
    self::assertInstanceOf(Page::class, $page);

    // 1.x keys carry no workspace prefix.
    $legacy_key = Page::ENTITY_TYPE_ID . ':' . $page->id() . ':' . $page->language()->getId();
    $legacy = [
      'entity_type' => Page::ENTITY_TYPE_ID,
      'entity_id' => (string) $page->id(),
      'data' => [
        'title' => 'Legacy KV auto-save migration test',
        'components' => [],
      ],
      'langcode' => $page->language()->getId(),
      'label' => 'Legacy KV auto-save migration test',
      'data_hash' => 'legacy_workspace_migration_hash',
      'client_id' => NULL,
      'owner' => 1,
      'updated' => 1700000000,
    ];

    $kv = \Drupal::keyValue(AutoSaveManager::AUTO_SAVE_STORE);
    $kv->set($legacy_key, $legacy);
    self::assertSame($legacy, $kv->get($legacy_key));
    // 1.x violation rows share the bare key; component instance rows are keyed
    // by instance UUID.
    $violations = \Drupal::keyValue(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $violations->set($legacy_key, new ConstraintViolationList());
    $instance_violations = \Drupal::keyValue(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE);
    $instance_violations->set('7f5c1d7e-7c7d-4a5d-9a0e-0b0a3c2f9b11', new ConstraintViolationList());

    // The 1.x conflict detection flag module must survive the update.
    \Drupal::service(ModuleInstallerInterface::class)->install(['canvas_dev_cd']);

    $this->runUpdates();

    self::assertSame([], $kv->getAll(), 'Legacy key-value auto-save must be removed after migration to workspace staging.');
    $prefix = AutoSaveWorkspace::ID . ':';
    self::assertSame([$prefix . $legacy_key], \array_keys($violations->getAll()), 'Form violation rows are re-keyed under the Main workspace.');
    self::assertSame([$prefix . '7f5c1d7e-7c7d-4a5d-9a0e-0b0a3c2f9b11'], \array_keys($instance_violations->getAll()), 'Component instance violation rows are re-keyed under the Main workspace.');

    /** @var \Drupal\workspaces\WorkspaceInterface $workspace */
    $workspace = \Drupal::entityTypeManager()->getStorage('workspace')->load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    self::assertSame(AutoSaveWorkspace::LABEL, $workspace->label());
    self::assertSame(CanvasMainWorkspaceProvider::ID, $workspace->get('provider')->value);
    self::assertTrue(\Drupal::moduleHandler()->moduleExists('workspaces'));
    self::assertTrue(\Drupal::moduleHandler()->moduleExists('workspaces_ui'));
    self::assertTrue(\Drupal::moduleHandler()->moduleExists('canvas_dev_cd'), 'The 1.x conflict detection flag module stays installed.');

    // Attribution survives: the legacy editor and edit time, not the migration
    // run.
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $list = $auto_save_manager->getAllAutoSaveList(FALSE, FALSE);
    $key = AutoSaveManager::getAutoSaveKey($page);
    self::assertArrayHasKey($key, $list);
    self::assertSame(1, $list[$key]['owner']);
    self::assertSame(1700000000, $list[$key]['updated']);
    self::assertSame('Legacy KV auto-save migration test', $list[$key]['label']);
  }

  /**
   * A 1.x auto-save draft of a deleted user blocks update.php.
   *
   * @see \Drupal\canvas\Hook\UpdateHooks::updateRequirements()
   */
  public function testAutoSaveDraftOfDeletedUserBlocksUpdates(): void {
    $kv = \Drupal::keyValue(AutoSaveManager::AUTO_SAVE_STORE);
    $row = [
      'entity_type' => Page::ENTITY_TYPE_ID,
      'entity_id' => '1',
      'data' => ['title' => 'Draft of a deleted user', 'components' => []],
      'langcode' => 'en',
      'label' => 'Draft of a deleted user',
      'data_hash' => 'deleted_owner_hash',
      'client_id' => NULL,
      'owner' => 99999,
      'updated' => 1700000000,
    ];
    $kv->set('canvas_page:1:en', $row);
    $this->writeSettings([
      'settings' => [
        'update_free_access' => (object) ['value' => TRUE, 'required' => TRUE],
      ],
    ]);

    $this->drupalGet(Url::fromRoute('system.db_update'));

    $assert_session = $this->assertSession();
    $assert_session->pageTextContains('Errors found');
    $assert_session->pageTextContains('Drupal Canvas: auto-save drafts of deleted users');
    $assert_session->pageTextContains('canvas_page:1:en');
    $assert_session->linkNotExists('Continue');
    self::assertSame($row, $kv->get('canvas_page:1:en'), 'The draft is not migrated.');
    self::assertFalse(\Drupal::moduleHandler()->moduleExists('workspaces'), 'No update ran.');
  }

}
