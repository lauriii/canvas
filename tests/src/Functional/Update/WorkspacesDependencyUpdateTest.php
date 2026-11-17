<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional\Update;

use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Workspace\CanvasMainWorkspaceProvider;
use Drupal\Core\Entity\EntityLastInstalledSchemaRepositoryInterface;
use Drupal\workspaces\Entity\Workspace;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the update path that makes Workspaces a hard dependency.
 *
 * @legacy-covers \canvas_update_11201
 * @legacy-covers \canvas_update_11202
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class WorkspacesDependencyUpdateTest extends CanvasUpdatePathTestBase {

  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected function setDatabaseDumpFiles(): void {
    $this->databaseDumpFiles[] = \dirname(__DIR__, 3) . '/fixtures/update/drupal-11.2.10-with-canvas-1.2.0.bare.php.gz';
  }

  /**
   * Workspaces gets installed, the Main workspace created, owner revisionable.
   */
  public function testWorkspacesInstalledAndMainWorkspaceCreated(): void {
    self::assertFalse(\Drupal::moduleHandler()->moduleExists('workspaces'));
    self::assertFalse(self::ownerFieldIsRevisionable());

    $this->runUpdates();

    self::assertTrue(\Drupal::moduleHandler()->moduleExists('workspaces'));
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertInstanceOf(Workspace::class, $workspace);
    self::assertSame(AutoSaveWorkspace::LABEL, $workspace->label());
    self::assertSame(CanvasMainWorkspaceProvider::ID, $workspace->get('provider')->value);
    self::assertTrue(\Drupal::moduleHandler()->moduleExists('workspaces_ui'));
    self::assertTrue(self::ownerFieldIsRevisionable());
  }

  private static function ownerFieldIsRevisionable(): bool {
    $repository = \Drupal::service(EntityLastInstalledSchemaRepositoryInterface::class);
    \assert($repository instanceof EntityLastInstalledSchemaRepositoryInterface);
    return $repository->getLastInstalledFieldStorageDefinitions(Page::ENTITY_TYPE_ID)['owner']->isRevisionable();
  }

}
