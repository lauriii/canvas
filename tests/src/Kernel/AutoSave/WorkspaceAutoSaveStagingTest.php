<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\AutoSave;

// cspell:ignore Duderino

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ConflictResolutionOutcomeEnum;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Workspace\WorkspaceConflictException;
use Drupal\canvas\Workspace\WorkspaceEntityLockedException;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\entity_test\Entity\EntityTest;
use Drupal\entity_test\Entity\EntityTestMulRevPub;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\path_alias\Entity\PathAlias;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Workspace-backed auto-save staging invariants.
 *
 * @coversDefaultClass \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave
 */
#[Group('canvas')]
#[Group('canvas_auto_save')]
final class WorkspaceAutoSaveStagingTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  protected static $modules = [
    'field',
    'entity_test',
    'language',
    'path_alias',
  ];

  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $this->installEntitySchema('entity_test');
    $this->installEntitySchema('entity_test_mulrevpub');

    $account = $this->createUser([
      'administer workspaces',
      'view any workspace',
      'edit any workspace',
    ]);
    self::assertInstanceOf(User::class, $account);
    $this->setCurrentUser($account);
  }

  private function autoSaveManager(): AutoSaveManager {
    $manager = $this->container->get(AutoSaveManager::class);
    self::assertInstanceOf(AutoSaveManager::class, $manager);
    return $manager;
  }

  private function trackedRevisionCount(string $entity_type_id, string $entity_id, string $workspace_id = AutoSaveWorkspace::ID): int {
    $tracked = $this->container->get(WorkspaceTrackerInterface::class)
      ->getTrackedEntities($workspace_id, $entity_type_id, [$entity_id]);
    return \count($tracked[$entity_type_id] ?? []);
  }

  /**
   * All revisions of an entity, live and pending.
   *
   * The workspace association only tracks the newest pending revision, so it
   * can't show churn.
   */
  private function revisionCount(string $entity_type_id, string $entity_id): int {
    return (int) $this->container->get(EntityTypeManagerInterface::class)->getStorage($entity_type_id)
      ->getQuery()
      ->allRevisions()
      ->condition('id', $entity_id)
      ->count()
      ->accessCheck(FALSE)
      ->execute();
  }

  /**
   * An identical retry from the same client leaves staged state alone.
   *
   * A skipped write keeps the staged revision id; a replaced one changes it.
   */
  public function testIdenticalPayloadRetryIsANoOp(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $manager = $this->autoSaveManager();

    $id = (string) $entity->id();
    $baseline = $this->revisionCount('entity_test_mulrevpub', $id);

    $draft = clone $entity;
    $draft->set('name', 'draft one');
    $manager->saveEntity($draft, 'client-a');
    self::assertSame($baseline + 1, $this->revisionCount('entity_test_mulrevpub', $id));
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id));
    $first_revision_id = $this->stagedRevisionId($entity);

    // Simulate a retry: rebuild the draft from staged state and re-send it.
    $staged = $manager->getEntityForLayoutEditing($entity);
    $manager->saveEntity($staged, 'client-a');
    self::assertSame($baseline + 1, $this->revisionCount('entity_test_mulrevpub', $id), 'An identical retry does not create another staged revision.');
    self::assertSame($first_revision_id, $this->stagedRevisionId($entity), 'An identical retry from the same client keeps the staged revision.');

    // The same payload from another client is not a retry: it is written, so
    // that client becomes the one trusted to send the next update.
    $staged = $manager->getEntityForLayoutEditing($entity);
    $manager->saveEntity($staged, 'client-b');
    self::assertSame($baseline + 1, $this->revisionCount('entity_test_mulrevpub', $id));
    $other_client_revision_id = $this->stagedRevisionId($entity);
    self::assertNotSame($first_revision_id, $other_client_revision_id, 'The same payload from another client replaces the staged revision.');
    self::assertSame('client-b', $manager->getAutoSaveEntity($entity)->clientId);

    // A different payload replaces the staged revision.
    $staged = $manager->getEntityForLayoutEditing($entity);
    $changed = clone $staged;
    $changed->set('name', 'draft two');
    $manager->saveEntity($changed, 'client-b');
    // Only the newest staged revision is kept, so the count stays.
    self::assertSame($baseline + 1, $this->revisionCount('entity_test_mulrevpub', $id));
    self::assertNotSame($other_client_revision_id, $this->stagedRevisionId($entity), 'A different payload replaces the staged revision.');
    $staged = $manager->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('draft two', $staged->get('name')->value);
  }

  /**
   * The revision id of an entity's staged draft.
   */
  private function stagedRevisionId(EntityInterface $entity): int {
    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(RevisionableInterface::class, $staged);
    $revision_id = $staged->getRevisionId();
    self::assertIsNumeric($revision_id);
    return (int) $revision_id;
  }

  /**
   * A draft identical to Live but with form violations is a pending change.
   *
   * Invalid form values are stored only as violations, so the staged content
   * equals Live. The draft must still list so publish can surface them.
   *
   * @see \Drupal\canvas\ClientDataToEntityConverter::convert()
   */
  public function testContentIdenticalDraftWithFormViolationsIsListed(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $manager = $this->autoSaveManager();
    $key = AutoSaveManager::getAutoSaveKey($entity);

    $draft = clone $entity;
    $manager->saveEntityFormViolations($draft, new ConstraintViolationList([
      new ConstraintViolation('There are no users matching "El Duderino".', NULL, [], NULL, 'name', 'El Duderino'),
    ]));
    $manager->saveEntity($draft, 'client-a');

    self::assertFalse($manager->getAutoSaveEntity($entity)->isEmpty(), 'A content-identical draft with stored form violations is a pending change.');
    self::assertArrayHasKey($key, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    // Clearing the violations and re-sending the payload resets the draft.
    $manager->saveEntityFormViolations($draft);
    $manager->saveEntity($draft, 'client-a');
    self::assertTrue($manager->getAutoSaveEntity($entity)->isEmpty());
    self::assertArrayNotHasKey($key, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
  }

  /**
   * Only the newest staged revision of an entity is kept.
   */
  public function testOnlyLatestStagedRevisionIsRetained(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $manager = $this->autoSaveManager();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    \assert($storage instanceof RevisionableStorageInterface);
    $source = $entity;
    foreach (['first draft', 'second draft', 'third draft'] as $name) {
      $draft = clone $source;
      $draft->set('name', $name);
      $manager->saveEntity($draft);
      self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()));
      // The caller's object follows the retained revision: widgets such as
      // the moderation state widget reload the entity by this id.
      self::assertNotNull($storage->loadRevision((int) $draft->getLoadedRevisionId()));
      // Edit the staged revision next, as the editor does; saving it prunes
      // the revision it was loaded from.
      $source = $manager->getAutoSaveEntity($entity)->entity;
      self::assertInstanceOf(EntityTestMulRevPub::class, $source);
    }
    $staged = $manager->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('third draft', $staged->get('name')->value);
  }

  /**
   * Drafts storage rejects as revisions fall back to key-value.
   */
  public function testUnstorableDraftFallsBackToReadableRow(): void {
    // entity_test is neither revisionable nor publishable, so Workspaces
    // refuses to save it inside a workspace.
    $entity = EntityTest::create(['name' => 'live']);
    $entity->save();
    $manager = $this->autoSaveManager();

    $draft = clone $entity;
    $draft->set('name', 'unstorable draft');
    $manager->saveEntity($draft, 'client-a');

    $store = $this->container->get(AutoSaveFallbackStore::class);
    $row = $store->getDraft(AutoSaveWorkspace::ID, AutoSaveFallbackStore::targetKey($entity));
    self::assertNotNull($row, 'The draft was retained as a fallback row.');
    self::assertSame('client-a', $row['client_id']);
    self::assertSame('unstorable draft', $row['data']['name'][0]['value'] ?? NULL);
    // The placeholder revision is refused for the same reason; the row holds
    // the draft anyway.
    self::assertSame(0, $this->trackedRevisionCount('entity_test', (string) $entity->id()));

    $auto_save = $manager->getAutoSaveEntity($entity);
    self::assertFalse($auto_save->isEmpty(), 'Fallback drafts are readable for any entity type.');
    self::assertInstanceOf(EntityTest::class, $auto_save->entity);
    self::assertSame('unstorable draft', $auto_save->entity->get('name')->value);

    // The pending list includes the fallback entry.
    $list = $manager->getAllAutoSaveList(FALSE, FALSE);
    self::assertArrayHasKey(AutoSaveManager::getAutoSaveKey($entity), $list);

    // Discard removes the fallback row.
    $manager->delete($entity);
    self::assertTrue($manager->getAutoSaveEntity($entity)->isEmpty());
    self::assertNull($store->getDraft(AutoSaveWorkspace::ID, AutoSaveFallbackStore::targetKey($entity)));
  }

  /**
   * Deleting all auto-saves clears every staging store.
   */
  public function testDeleteAllClearsWorkspaceTracking(): void {
    $manager = $this->autoSaveManager();

    // One workspace-staged draft.
    $revisionable = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $revisionable->save();
    $draft = clone $revisionable;
    $draft->set('name', 'staged');
    $manager->saveEntity($draft);
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $revisionable->id()));

    // One fallback-staged draft.
    $unstorable = EntityTest::create(['name' => 'live']);
    $unstorable->save();
    $fallback_draft = clone $unstorable;
    $fallback_draft->set('name', 'staged');
    $manager->saveEntity($fallback_draft);

    self::assertNotSame([], $manager->getAllAutoSaveList(FALSE, FALSE));

    $manager->deleteAll();

    self::assertSame([], $manager->getAllAutoSaveList(FALSE, FALSE), 'No pending entries remain after deleteAll().');
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $revisionable->id()), 'Workspace tracking is discarded by deleteAll().');
  }

  /**
   * Staged translations list per language with their own hashes.
   */
  public function testPerTranslationPendingEntries(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $manager = $this->autoSaveManager();

    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();

    $en_draft = clone $entity;
    $en_draft->set('name', 'english draft');
    $manager->saveEntity($en_draft);

    $staged = $manager->getEntityForLayoutEditing($entity);
    $fr_draft = (clone $staged)->getTranslation('fr');
    $fr_draft->set('name', 'french draft');
    $manager->saveEntity($fr_draft);

    $list = $manager->getAllAutoSaveList(FALSE, FALSE);
    $id = $entity->id();
    $en_key = AutoSaveWorkspace::ID . ":entity_test_mulrevpub:$id:en";
    $fr_key = AutoSaveWorkspace::ID . ":entity_test_mulrevpub:$id:fr";
    self::assertArrayHasKey($en_key, $list);
    self::assertArrayHasKey($fr_key, $list);
    self::assertNotSame($list[$en_key]['data_hash'], $list[$fr_key]['data_hash']);
    self::assertSame('en', $list[$en_key]['langcode']);
    self::assertSame('fr', $list[$fr_key]['langcode']);
  }

  /**
   * Staged dependents follow their host and never list on their own.
   */
  public function testDependentPathAliasFollowsHost(): void {
    $manager = $this->autoSaveManager();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();

    $draft = clone $entity;
    $draft->set('name', 'draft');
    $manager->saveEntity($draft);

    // Simulate the alias a host's path change stages: an alias saved inside
    // the auto-save workspace.
    $host_path = '/' . $entity->toUrl()->getInternalPath();
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($host_path): void {
      PathAlias::create(['path' => $host_path, 'alias' => '/staged-alias'])->save();
    });
    self::assertNotSame(0, $this->trackedRevisionCount('path_alias', '1'));

    // Dependents aren't pending changes of their own. Match on the
    // workspace-prefixed key.
    foreach (\array_keys($manager->getAllAutoSaveList(FALSE, FALSE)) as $key) {
      self::assertStringStartsNotWith(AutoSaveWorkspace::ID . ':path_alias:', $key);
    }

    // Discarding the host discards the dependent too.
    $manager->delete($entity);
    self::assertSame(0, $this->trackedRevisionCount('path_alias', '1'), 'The staged alias follows its host on discard.');
  }

  /**
   * Main workspace access follows core workspace permissions.
   */
  public function testMainWorkspaceAccess(): void {
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    $editor = $this->createUser([AutoSaveManager::PUBLISH_PERMISSION]);
    self::assertInstanceOf(User::class, $editor);
    self::assertFalse($workspace->access('view', $editor), 'Canvas permissions alone grant no workspace access.');
    self::assertFalse($workspace->access('publish', $editor));

    $plain = $this->createUser(['view any workspace', 'edit any workspace']);
    self::assertInstanceOf(User::class, $plain);
    self::assertTrue($workspace->access('view', $plain));
    self::assertTrue($workspace->access('publish', $plain), 'Publish follows core workspace permissions.');
    self::assertFalse($workspace->access('delete', $plain), 'The Main workspace cannot be deleted.');

    $admin = $this->createUser(['administer workspaces']);
    self::assertInstanceOf(User::class, $admin);
    self::assertTrue($workspace->access('view', $admin));
    self::assertTrue($workspace->access('publish', $admin));
    self::assertFalse($workspace->access('delete', $admin), 'The Main workspace cannot be deleted, even by administrators.');
  }

  /**
   * Core publishing works on the Main workspace.
   *
   * Workspace::publish() promotes staged revisions; the post-publish
   * subscriber clears Canvas staging.
   */
  public function testCoreWorkspacePublishPublishesMainWorkspace(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $draft = clone $entity;
    $draft->set('name', 'staged draft');
    $this->autoSaveManager()->saveEntity($draft);

    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $workspace->publish();

    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('staged draft', $live->get('name')->value);
    self::assertTrue($this->autoSaveManager()->getAutoSaveEntity($entity)->isEmpty(), 'Staging is cleared by the publish.');
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()));
  }

  /**
   * A staged write for an entity owned by another workspace is rejected.
   *
   * A violations-only draft owns the entity the same way a content draft does.
   */
  public function testCrossWorkspaceLock(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $auto_save_manager = $this->autoSaveManager();

    $workspace_manager->executeInWorkspace('campaign', function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $draft->set('name', 'campaign draft');
      $auto_save_manager->saveEntity($draft);
    });

    // Can't stage it in Main while the campaign owns it.
    try {
      $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($entity, $auto_save_manager): void {
        $draft = clone $entity;
        $draft->set('name', 'main draft');
        $auto_save_manager->saveEntity($draft);
      });
      $this->fail('A staged write for an entity owned by another workspace must throw.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('campaign', $e->workspaceId);
      self::assertSame('Campaign', $e->workspaceLabel);
    }

    // Discarding the owner's staging releases it.
    $workspace_manager->executeInWorkspace('campaign', static function () use ($entity, $auto_save_manager): void {
      $auto_save_manager->delete($entity);
    });
    $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $draft->set('name', 'main draft');
      $auto_save_manager->saveEntity($draft);
    });
    $main_staged = $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static fn () => $auto_save_manager->getAutoSaveEntity($entity));
    self::assertFalse($main_staged->isEmpty());
    $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($entity, $auto_save_manager): void {
      $auto_save_manager->delete($entity);
    });

    // A draft identical to Live with only form violations is staged as a
    // tracked revision too, so it locks the entity like a content draft.
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $auto_save_manager->saveEntityFormViolations($draft, new ConstraintViolationList([
        new ConstraintViolation('There are no users matching "El Duderino".', NULL, [], NULL, 'name', 'El Duderino'),
      ]));
      $auto_save_manager->saveEntity($draft);
    });
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id(), 'campaign'));
    try {
      $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($entity, $auto_save_manager): void {
        $draft = clone $entity;
        $draft->set('name', 'main draft');
        $auto_save_manager->saveEntity($draft);
      });
      $this->fail('A violations-only draft in another workspace must lock the entity.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('campaign', $e->workspaceId);
    }

    // Clearing the violations and re-sending the unchanged draft releases it.
    $workspace_manager->executeInWorkspace('campaign', function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $auto_save_manager->saveEntityFormViolations($draft);
      $auto_save_manager->saveEntity($draft);
    });
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id(), 'campaign'));
    $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($entity, $auto_save_manager): void {
      $draft = clone $entity;
      $draft->set('name', 'main draft');
      $auto_save_manager->saveEntity($draft);
    });
    $main_staged = $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static fn () => $auto_save_manager->getAutoSaveEntity($entity));
    self::assertFalse($main_staged->isEmpty());
  }

  /**
   * A write into a workspace deleted mid-request is a 409, not a 500.
   *
   * Core's negotiation caches the active workspace per request, so a delete
   * from another request leaves this one pointing at a dead ID.
   */
  public function testStagedWriteIntoDeletedWorkspaceIsRefused(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $manager = $this->autoSaveManager();
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManager);
    $workspace_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace');

    $workspace_manager->executeInWorkspace('campaign', function () use ($entity, $manager, $workspace_manager, $workspace_storage): void {
      // Deleting the active workspace drops this process to Live; put the
      // stale object back, as a concurrent request's delete leaves it.
      $stale = $workspace_manager->getActiveWorkspace();
      Workspace::load('campaign')?->delete();
      $workspace_storage->resetCache();
      (fn () => $this->activeWorkspace = $stale)->call($workspace_manager);
      self::assertSame('campaign', $workspace_manager->getActiveWorkspace()?->id());

      $draft = clone $entity;
      $draft->set('name', 'orphaned draft');
      try {
        $manager->saveEntity($draft);
        self::fail('A write into a deleted workspace must be refused.');
      }
      catch (WorkspaceConflictException $e) {
        self::assertSame(ErrorCodesEnum::WorkspaceNoLongerExists, $e->errorCode);
      }
      (fn () => $this->activeWorkspace = NULL)->call($workspace_manager);
    });
    self::assertTrue($manager->getAutoSaveEntity($entity)->isEmpty(), 'Nothing fell through to Main.');
    self::assertSame([], $this->container->get(AutoSaveFallbackStore::class)->getAllDrafts('campaign'));
  }

  /**
   * Stages a Page draft in a workspace, then edits the Live page outside it.
   *
   * @return array{0: \Drupal\canvas\Entity\Page, 1: string}
   *   The Live page as saved externally and the draft's auto-save key.
   */
  private function stageConflictingPageDraft(string $workspace_id): array {
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $page = Page::create(['title' => 'Live title', 'status' => TRUE, 'components' => []]);
    $page->save();
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);

    $key = $workspace_manager->executeInWorkspace($workspace_id, static function () use ($page, $manager): string {
      $draft = clone $page;
      $draft->set('title', 'Draft title');
      $manager->saveEntity($draft);
      return AutoSaveManager::getAutoSaveKey($page);
    });
    self::assertSame(1, $this->trackedRevisionCount(Page::ENTITY_TYPE_ID, (string) $page->id(), $workspace_id));

    // Without an external edit the pending list reports no conflict.
    $list = $workspace_manager->executeInWorkspace($workspace_id, static fn (): array => $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE));
    self::assertArrayHasKey($key, $list);
    self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $list[$key]);

    // An external save of the Live page: Drush, config sync, the entity form.
    $live = Page::load($page->id());
    self::assertInstanceOf(Page::class, $live);
    $live->set('title', 'Externally edited title');
    $live->setNewRevision();
    $live->save();
    return [$live, $key];
  }

  /**
   * An external edit of the Live page is a conflict on the workspace draft.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::getUnresolvedConflict()
   */
  #[TestWith(['campaign'])]
  #[TestWith([AutoSaveWorkspace::ID])]
  public function testExternalEditIsDetectedAsConflict(string $workspace_id): void {
    $this->enableModules(['canvas_dev_cd']);
    if ($workspace_id !== AutoSaveWorkspace::ID) {
      Workspace::create(['id' => $workspace_id, 'label' => $workspace_id])->save();
    }
    [$live, $key] = $this->stageConflictingPageDraft($workspace_id);
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);

    $workspace_manager->executeInWorkspace($workspace_id, function () use ($manager, $live, $key): void {
      $list = $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE);
      self::assertArrayHasKey($key, $list);
      self::assertSame(AutoSaveManager::getConflictId($live), $list[$key][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY] ?? NULL);
      self::assertSame(AutoSaveManager::getConflictId($live), $manager->getUnresolvedConflictForEntity($live));
      // The draft itself is intact.
      $staged = $manager->getAutoSaveEntity($live)->entity;
      self::assertInstanceOf(Page::class, $staged);
      self::assertSame('Draft title', $staged->label());
      // Without the flag's with_conflicts the key is never present.
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)[$key]);
    });
  }

  /**
   * Keeping the draft advances the recorded base hash; the draft stays staged.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::resolveConflict()
   */
  public function testResolveConflictKeepsDraft(): void {
    $this->enableModules(['canvas_dev_cd']);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    [$live, $key] = $this->stageConflictingPageDraft('campaign');
    $manager = $this->autoSaveManager();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);

    $workspace_manager->executeInWorkspace('campaign', function () use ($manager, $workspace_auto_save, $live, $key): void {
      $stale_hash = $workspace_auto_save->getStoredBaseHash($live);
      self::assertNotNull($stale_hash);
      self::assertNotSame($workspace_auto_save->getBaseHash($live), $stale_hash);

      // A stale conflict id is a newer external change from the client's view.
      self::assertSame(ConflictResolutionOutcomeEnum::ConflictMismatch, $manager->resolveConflict($live, 'not-the-active-conflict'));
      self::assertSame(ConflictResolutionOutcomeEnum::Resolved, $manager->resolveConflict($live, AutoSaveManager::getConflictId($live)));
      self::assertSame(ConflictResolutionOutcomeEnum::NoActiveConflict, $manager->resolveConflict($live, AutoSaveManager::getConflictId($live)));

      $list = $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE);
      self::assertArrayHasKey($key, $list);
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $list[$key]);
      self::assertSame($workspace_auto_save->getBaseHash($live), $workspace_auto_save->getStoredBaseHash($live), 'The metadata row holds the current Live hash.');
      self::assertSame(1, $this->trackedRevisionCount(Page::ENTITY_TYPE_ID, (string) $live->id(), 'campaign'), 'The pending revision is still tracked.');

      // Re-saving the draft keeps the advanced hash.
      $staged = $manager->getAutoSaveEntity($live)->entity;
      self::assertInstanceOf(Page::class, $staged);
      $manager->saveEntity($staged->set('title', 'Draft title, edited again'));
      self::assertSame($workspace_auto_save->getBaseHash($live), $workspace_auto_save->getStoredBaseHash($live));
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE)[$key]);
    });
  }

  /**
   * Keeping the Live version is the workspace discard.
   */
  public function testResolveConflictByDiscardingDraft(): void {
    $this->enableModules(['canvas_dev_cd']);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    [$live, $key] = $this->stageConflictingPageDraft('campaign');
    $manager = $this->autoSaveManager();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $store = $this->container->get(AutoSaveFallbackStore::class);

    $workspace_manager->executeInWorkspace('campaign', function () use ($manager, $workspace_auto_save, $live, $key, $store): void {
      $manager->delete($live);
      self::assertArrayNotHasKey($key, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE));
      self::assertNull($workspace_auto_save->getStoredBaseHash($live));
      self::assertSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($live)), 'The metadata row is gone.');
      self::assertSame(ConflictResolutionOutcomeEnum::NoAutoSaveItem, $manager->resolveConflict($live, AutoSaveManager::getConflictId($live)));
    });
    self::assertSame(0, $this->trackedRevisionCount(Page::ENTITY_TYPE_ID, (string) $live->id(), 'campaign'));
    self::assertSame('Externally edited title', Page::load($live->id())?->label());
  }

  /**
   * Detection is Page-only, as on 1.x: a code component edit is no conflict.
   *
   * A config save that changes a non-updatable property discards the draft
   * outright; one that changes only `label` or `status` updates the draft and
   * advances its recorded base hash. The fallback row records that hash, so
   * widening detection is a matter of lifting the entity type check.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::getUnresolvedConflict()
   * @see https://drupal.org/i/3591544
   */
  public function testConfigDraftExternalEditIsNotDetected(): void {
    $this->enableModules(['canvas_dev_cd']);
    $manager = $this->autoSaveManager();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    $component = JavaScriptComponent::create([
      'machineName' => 'hero',
      'name' => 'Hero',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("live")', 'compiled' => 'console.log("live")'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    $component->save();
    $key = AutoSaveManager::getAutoSaveKey($component);

    $draft = clone $component;
    $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
    $manager->saveEntity($draft);
    $recorded = $workspace_auto_save->getStoredBaseHash($component);
    self::assertSame($workspace_auto_save->getBaseHash($component), $recorded, 'The fallback row records the Live hash.');

    // An external config save of the Live component, through the config API.
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    $live->set('name', 'Hero, renamed')->save();

    $list = $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE);
    self::assertArrayHasKey($key, $list, 'The draft survives a label-only change.');
    self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $list[$key]);
    self::assertSame('Hero, renamed', $list[$key]['label']);
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
    self::assertNotSame($recorded, $workspace_auto_save->getStoredBaseHash($component));
    self::assertSame($workspace_auto_save->getBaseHash($component), $workspace_auto_save->getStoredBaseHash($component));
  }

  /**
   * A page created and aliased inside a workspace is not a conflict with itself.
   *
   * Core saves a new entity in a workspace as an unpublished Live stub plus a
   * pending revision, and a staged URL alias resolves on the stub when it is
   * normalized inside the workspace. The base hash must be Live's own, or
   * every page created in the editor is flagged.
   */
  #[TestWith(['campaign'])]
  #[TestWith([AutoSaveWorkspace::ID])]
  public function testPageCreatedInWorkspaceIsNotAConflict(string $workspace_id): void {
    $this->enableModules(['canvas_dev_cd']);
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    if ($workspace_id !== AutoSaveWorkspace::ID) {
      Workspace::create(['id' => $workspace_id, 'label' => 'Campaign'])->save();
    }
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);

    $workspace_manager->executeInWorkspace($workspace_id, static function () use ($manager): void {
      // As the editor's "new page" endpoint does: unpublished, no edits yet.
      $page = Page::create(['title' => 'Created in workspace', 'status' => FALSE, 'components' => []]);
      $page->save();
      $key = AutoSaveManager::getAutoSaveKey($page);
      $draft = clone $page;
      $draft->set('title', 'Edited in workspace');
      $manager->saveEntity($draft);
      $list = $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE);
      self::assertArrayHasKey($key, $list);
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $list[$key], 'A page created in the workspace has no conflict.');
      // Staging a URL alias, as the editor does, must not change the base:
      // the alias is visible to the computed `path` field inside the
      // workspace only.
      $manager->saveEntity($draft->set('path', ['alias' => '/created-in-workspace']));
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE)[$key], 'A staged alias is not a conflict.');
      // Editing again keeps it that way.
      $manager->saveEntity($draft->set('title', 'Edited twice'));
      self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE)[$key]);
    });

    // An external save of the (unpublished) Live stub is still a conflict.
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $live = $storage->loadUnchanged(1);
    self::assertInstanceOf(Page::class, $live);
    $live->set('title', 'Externally edited stub');
    $live->setNewRevision();
    $live->save();
    $workspace_manager->executeInWorkspace($workspace_id, static function () use ($manager, $live): void {
      $list = $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE);
      $key = AutoSaveManager::getAutoSaveKey($live);
      self::assertSame(AutoSaveManager::getConflictId($live), $list[$key][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY] ?? NULL);
    });
  }

  /**
   * A Live delete purges the entity's drafts from every workspace.
   *
   * The delete runs outside any workspace, so the per-workspace discard would
   * only reach Main; a rejected draft left in a named workspace would block
   * its publish with nothing to discard it through.
   *
   * @see \Drupal\canvas\Hook\AutoSaveHooks::entityDelete()
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::purgeDeletedEntity()
   */
  public function testLiveDeletePurgesEveryWorkspace(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $workspace_ids = ['campaign', AutoSaveWorkspace::ID];

    // entity_test is neither revisionable nor publishable, so each workspace
    // holds a rejected draft as a fallback row.
    $rejected = EntityTest::create(['name' => 'live']);
    $rejected->save();
    $rejected_key = AutoSaveFallbackStore::targetKey($rejected);
    // A revisionable entity is tracked by core, with a metadata row.
    $tracked = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $tracked->save();
    $tracked_key = AutoSaveFallbackStore::targetKey($tracked);
    foreach ($workspace_ids as $workspace_id) {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($rejected, $manager, $workspace_id): void {
        $draft = clone $rejected;
        $draft->set('name', "$workspace_id draft");
        $manager->saveEntity($draft);
      });
      self::assertNotNull($store->getDraft($workspace_id, $rejected_key));
    }
    $workspace_manager->executeInWorkspace('campaign', static function () use ($tracked, $manager): void {
      $draft = clone $tracked;
      $draft->set('name', 'campaign draft');
      $manager->saveEntity($draft);
    });
    self::assertNotSame([], $store->getMetadata('campaign', $tracked_key));
    $pending = static fn (string $workspace_id): array => \array_keys($workspace_manager->executeInWorkspace($workspace_id, static fn (): array => $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)));
    self::assertCount(2, $pending('campaign'));
    self::assertCount(1, $pending(AutoSaveWorkspace::ID));

    // Delete from Live, as the content delete endpoint does.
    $rejected->delete();
    $tracked->delete();

    foreach ($workspace_ids as $workspace_id) {
      self::assertNull($store->getDraft($workspace_id, $rejected_key));
      self::assertSame([], $store->getMetadata($workspace_id, $rejected_key));
      self::assertSame([], $store->getMetadata($workspace_id, $tracked_key));
      self::assertSame([], $pending($workspace_id));
    }
  }

  /**
   * A Live translation delete drops it from every workspace's staged copy.
   *
   * @see \Drupal\canvas\Hook\AutoSaveHooks::entityTranslationDelete()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::discardStagedTranslation()
   */
  public function testLiveTranslationDeleteReachesEveryWorkspace(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');

    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();
    $id = (string) $entity->id();
    $workspace_manager->executeInWorkspace('campaign', static function () use ($entity, $manager): void {
      $en_draft = clone $entity;
      $en_draft->set('name', 'english draft');
      $manager->saveEntity($en_draft);
      $fr_draft = (clone $manager->getEntityForLayoutEditing($entity))->getTranslation('fr');
      $fr_draft->set('name', 'french draft');
      $manager->saveEntity($fr_draft);
      $manager->saveEntityFormViolations($fr_draft, new ConstraintViolationList([
        new ConstraintViolation('Invalid French name.', NULL, [], NULL, 'name', 'french draft'),
      ]));
    });
    $pending = static fn (): array => \array_keys($workspace_manager->executeInWorkspace('campaign', static fn (): array => $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)));
    self::assertSame(["campaign:entity_test_mulrevpub:$id:en", "campaign:entity_test_mulrevpub:$id:fr"], $pending());
    $fr_violations = static fn (): int => $workspace_manager->executeInWorkspace('campaign', static fn (): int => \count($manager->getEntityFormViolations($entity->getTranslation('fr'))));
    self::assertSame(1, $fr_violations());

    // Delete the translation from Live, outside any workspace, as the
    // translation delete endpoint does.
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    $live->removeTranslation('fr');
    $live->save();

    self::assertSame(["campaign:entity_test_mulrevpub:$id:en"], $pending());
    self::assertSame(0, $fr_violations(), 'The deleted translation leaves no form violations in the named workspace.');
    $staged = $workspace_manager->executeInWorkspace('campaign', static function () use ($storage, $id): EntityTestMulRevPub {
      $storage->resetCache([$id]);
      $staged = $storage->load($id);
      self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
      return $staged;
    });
    self::assertFalse($staged->hasTranslation('fr'), 'The staged revision dropped the translation.');
    self::assertSame('english draft', $staged->get('name')->value, 'The sibling draft survives.');

    // Publishing doesn't bring the translation back.
    $workspace = Workspace::load('campaign');
    self::assertNotNull($workspace);
    $workspace->publish();
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertFalse($live->hasTranslation('fr'));
    self::assertSame('english draft', $live->get('name')->value);
  }

  /**
   * A fallback row staged in a named workspace is readable from Live.
   *
   * Config drafts are fallback rows in the workspace's own collection, so Live
   * code (cron, Drush, the config delete listener) reads a named workspace's
   * draft without activating it, while a Live session's staging workspace
   * (Main) holds nothing for the entity.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getAllList()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::findFallbackDraftsOfType()
   */
  public function testFallbackRowStagedInNamedWorkspaceIsReadableFromLive(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $manager = $this->autoSaveManager();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $component = JavaScriptComponent::create([
      'machineName' => 'hero',
      'name' => 'Hero',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("live")', 'compiled' => 'console.log("live")'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    $component->save();
    $target_key = AutoSaveFallbackStore::targetKey($component);

    $workspace_manager->executeInWorkspace('campaign', static function () use ($component, $manager): void {
      $draft = clone $component;
      $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
      $manager->saveEntity($draft, 'client-a');
    });
    self::assertFalse($workspace_manager->hasActiveWorkspace());

    // Live reads the named workspace's row without activating the workspace.
    $row = $store->getDraft('campaign', $target_key);
    self::assertNotNull($row);
    self::assertSame('console.log("draft")', $row['data']['js']['original'] ?? NULL);
    self::assertSame('client-a', $row['client_id']);
    self::assertArrayHasKey('campaign:' . $target_key, $workspace_auto_save->getAllList('campaign'));
    $found = $workspace_auto_save->findFallbackDraftsOfType(JavaScriptComponent::ENTITY_TYPE_ID);
    self::assertCount(1, $found);
    self::assertSame('campaign', $found[0]['workspace']);
    self::assertFalse($workspace_manager->hasActiveWorkspace(), 'Reading the row did not activate the workspace.');

    // A Live session stages in Main, which holds nothing for the component,
    // and Live config is untouched.
    self::assertTrue($manager->getAutoSaveEntity($component)->isEmpty());
    self::assertNull($store->getDraft(AutoSaveWorkspace::ID, $target_key));
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    self::assertSame('console.log("live")', $live->get('js')['original']);
  }

  /**
   * A throwing callback leaves the previous workspace active, not the target.
   *
   * Core's executeInWorkspace() switches back only after the callback returns.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::executeInWorkspaceUnchecked()
   */
  public function testUncheckedSwitchRestoresWorkspaceOnThrow(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $throw = static function (): never {
      throw new \RuntimeException('staging bookkeeping failed');
    };

    // From Live.
    self::assertFalse($workspace_manager->hasActiveWorkspace());
    try {
      $workspace_auto_save->executeInWorkspaceUnchecked('campaign', $throw);
      self::fail('The exception must propagate.');
    }
    catch (\RuntimeException $e) {
      self::assertSame('staging bookkeeping failed', $e->getMessage());
    }
    self::assertFalse($workspace_manager->hasActiveWorkspace(), 'Live is restored.');
    self::assertFalse($workspace_auto_save->isUncheckedSwitchInto('campaign'), 'The switch is over.');

    // From another workspace.
    $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($workspace_auto_save, $workspace_manager, $throw): void {
      try {
        $workspace_auto_save->executeInWorkspaceUnchecked('campaign', $throw);
        self::fail('The exception must propagate.');
      }
      catch (\RuntimeException) {
      }
      self::assertSame(AutoSaveWorkspace::ID, $workspace_manager->getActiveWorkspace()?->id(), 'The previous workspace is restored.');
    });
    self::assertFalse($workspace_manager->hasActiveWorkspace());
  }

}
