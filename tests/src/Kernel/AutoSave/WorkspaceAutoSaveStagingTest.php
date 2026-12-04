<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\AutoSave;

// cspell:ignore Duderino

use ColinODell\PsrTestLogger\TestLogger;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ConflictResolutionOutcomeEnum;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\EntityConstraintViolationList;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\StagedConfigUpdate;
use Drupal\canvas\EntityHandlers\ContentTemplateAwareViewBuilder;
use Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber;
use Drupal\canvas\Exception\Workspace\WorkspaceConflictException;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\canvas\Exception\Workspace\WorkspacePublishValidationException;
use Drupal\canvas\Health\Doctor;
use Drupal\canvas\Health\HealthCheck;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Validation\Constraint\AutoSaveEntityConflictConstraint;
use Drupal\canvas\Workspace\CanvasWorkspacePublisher;
use Drupal\canvas\Workspace\WorkspaceNormalizer;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Database\Connection;
use Drupal\Core\DependencyInjection\ContainerBuilder;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityStorageException;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Core\Entity\TranslatableInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\KeyValueStore\KeyValueFactoryInterface;
use Drupal\Core\Language\LanguageInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Logger\RfcLogLevel;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\entity_test\Entity\EntityTest;
use Drupal\entity_test\Entity\EntityTestMulRevPub;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\node\NodeInterface;
use Drupal\path_alias\Entity\PathAlias;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\content_moderation\Traits\ContentModerationTestTrait;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use Drupal\Tests\node\Traits\NodeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\Event\WorkspacePrePublishEvent;
use Drupal\workspaces\WorkspaceAccessException;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspacePublishException;
use Drupal\workspaces\WorkspaceTrackerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\DependencyInjection\Reference;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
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

  use ContentModerationTestTrait;
  use ContentTypeCreationTrait;
  use CrawlerTrait;
  use GenerateComponentConfigTrait;
  use NodeCreationTrait;
  use UserCreationTrait;

  /**
   * Whether the next marker save is beaten by a concurrent one.
   *
   * @see ::saveRivalMarker()
   */
  private bool $rivalMarker = FALSE;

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

  /**
   * {@inheritdoc}
   */
  public function register(ContainerBuilder $container): void {
    parent::register($container);
    // Kernel tests keep key-value data in memory, which a database rollback
    // does not restore. On a site the fallback store is in the database.
    // @see ::testFailedPublishIsRolledBack()
    // @see ::testRefusedPublishRollsBackStagedConfig()
    $container->getDefinition(AutoSaveFallbackStore::class)
      ->setArgument('$keyValueFactory', new Reference('keyvalue.database'));
  }

  /**
   * Publishes a workspace through CanvasWorkspacePublisher, as the API does.
   *
   * A workspace that holds config fallback drafts publishes only this way.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  private function publishInTransaction(Workspace $workspace): void {
    $this->canvasPublisher()->publish((string) $workspace->id());
  }

  /**
   * Saves a copy of the marker first, as a concurrent auto-save would.
   *
   * On create, not presave: the copy must not share the save's transaction.
   */
  #[Hook('canvas_auto_save_draft_marker_create')]
  public function saveRivalMarker(AutoSaveDraftMarker $marker): void {
    if ($this->rivalMarker) {
      $this->rivalMarker = FALSE;
      $marker->createDuplicate()->save();
    }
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
   * Stages a valid config fallback draft of a new code component.
   *
   * Refusal tests add it next to the offending item, to show a refused
   * publish leaves Live config untouched too.
   *
   * @return string
   *   The fallback store key of the draft.
   *
   * @see ::assertConfigDraftNotPublished()
   */
  private function stageValidConfigDraft(string $workspace_id = AutoSaveWorkspace::ID): string {
    $component = self::createLiveCodeComponent();
    $draft = clone $component;
    $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
    $manager = $this->autoSaveManager();
    if ($workspace_id === AutoSaveWorkspace::ID) {
      $manager->saveEntity($draft);
    }
    else {
      $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace($workspace_id, static function () use ($manager, $draft): void {
        $manager->saveEntity($draft);
      });
    }
    $key = AutoSaveFallbackStore::targetKey($component);
    self::assertNotNull($this->container->get(AutoSaveFallbackStore::class)->getDraft($workspace_id, $key));
    return $key;
  }

  /**
   * Saves a page variant to Live on a site that can translate it to French.
   *
   * The merged base and translation data is validated by an entity-level
   * constraint that exists only with config_translation installed.
   *
   * @see \Drupal\canvas\Hook\ConfigTranslationHooks::entityTypeAlter()
   */
  private function createLiveTranslatablePageVariant(): PageVariant {
    $this->installConfig(['language']);
    $this->container->get(ModuleInstallerInterface::class)->install(['config_translation']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    // Adding the first language only invalidates the container; rebuild so the
    // config manager knows the `language.fr` collection the publish writes to.
    $this->container->get('kernel')->rebuildContainer();
    // The marker component ships in the module's default config.
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);
    $variant = PageVariant::create([
      'id' => 'hero',
      'label' => 'Hero',
      'component_tree' => [
        [
          'uuid' => '0d4c6d2e-9a43-4a41-9c5b-1d2f3a4b5c6d',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $variant->save();
    return $variant;
  }

  /**
   * Saves an enabled code component to Live, which generates its Component.
   */
  private static function createLiveCodeComponent(string $machine_name = 'hero'): JavaScriptComponent {
    $component = JavaScriptComponent::create([
      'machineName' => $machine_name,
      'name' => \ucfirst($machine_name),
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("live")', 'compiled' => 'console.log("live")'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    $component->save();
    return $component;
  }

  /**
   * Asserts the draft from ::stageValidConfigDraft() is still not on Live.
   */
  private function assertConfigDraftNotPublished(string $key, string $workspace_id = AutoSaveWorkspace::ID): void {
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    self::assertSame('console.log("live")', $live->get('js')['original'], 'Live config is untouched.');
    self::assertNotNull($this->container->get(AutoSaveFallbackStore::class)->getDraft($workspace_id, $key), 'The config draft is still pending.');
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

    // So does the switcher's pending count.
    $normalizer = $this->container->get(WorkspaceNormalizer::class);
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertInstanceOf(Workspace::class, $workspace);
    self::assertSame(1, $normalizer->normalize($workspace, NULL)['pendingChangesCount']);

    // Discard removes the fallback row.
    $manager->delete($entity);
    self::assertTrue($manager->getAutoSaveEntity($entity)->isEmpty());
    self::assertNull($store->getDraft(AutoSaveWorkspace::ID, AutoSaveFallbackStore::targetKey($entity)));
    self::assertSame(0, $normalizer->normalize($workspace, NULL)['pendingChangesCount']);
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
   * In the editor, Canvas access and core's workspace permissions govern Main.
   *
   * @see \Drupal\Tests\canvas\Kernel\CanvasMainWorkspaceTest::testViewAccess()
   */
  public function testMainWorkspaceAccess(): void {
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    // Main can only be viewed in a Canvas editor request.
    // @see \Drupal\canvas\Workspace\CanvasMainWorkspaceProvider::checkAccess()
    $request_stack = $this->container->get(RequestStack::class);
    $editor_request = Request::create('/canvas');
    $editor_request->setSession($request_stack->getSession());
    while ($request_stack->getCurrentRequest() !== NULL) {
      $request_stack->pop();
    }
    $request_stack->push($editor_request);

    $editor = $this->createUser([AutoSaveManager::PUBLISH_PERMISSION]);
    self::assertInstanceOf(User::class, $editor);
    self::assertFalse($workspace->access('view', $editor), 'The publish permission alone does not open the Canvas UI.');
    self::assertTrue($workspace->access('publish', $editor), 'The Canvas publish permission publishes Main.');

    $plain = $this->createUser(['view any workspace', 'edit any workspace']);
    self::assertInstanceOf(User::class, $plain);
    self::assertTrue($workspace->access('view', $plain));
    self::assertTrue($workspace->access('publish', $plain), 'Core workspace permissions publish Main too.');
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
   * An invalid draft makes the core publish throw and leaves Live untouched.
   *
   * Entity validation and the recorded form violations both count. Every
   * offending item is reported, and the drafts stay staged to be fixed.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  public function testCoreWorkspacePublishRefusesInvalidDraft(): void {
    $manager = $this->autoSaveManager();
    self::assertSame([], $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    // The name field allows 64 characters.
    $too_long = EntityTestMulRevPub::create(['name' => 'live one', 'status' => TRUE]);
    $too_long->save();
    $draft = clone $too_long;
    $draft->set('name', \str_repeat('x', 65));
    $manager->saveEntity($draft);
    // A draft identical to Live whose form submission recorded a violation.
    $form_rejected = EntityTestMulRevPub::create(['name' => 'live two', 'status' => TRUE]);
    $form_rejected->save();
    $draft = clone $form_rejected;
    $manager->saveEntityFormViolations($draft, new ConstraintViolationList([
      new ConstraintViolation('There are no users matching "El Duderino".', NULL, [], NULL, 'name', 'El Duderino'),
    ]));
    $manager->saveEntity($draft);
    $component_key = $this->stageValidConfigDraft();
    $component = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $component);
    self::assertEqualsCanonicalizing([
      AutoSaveManager::getAutoSaveKey($too_long),
      AutoSaveManager::getAutoSaveKey($form_rejected),
      AutoSaveManager::getAutoSaveKey($component),
    ], \array_keys($manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)));
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    try {
      $workspace->publish();
      self::fail('Publishing a workspace with an invalid draft must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(2, $violation_sets);
      $messages = [];
      foreach ($violation_sets as $violations) {
        self::assertCount(1, $violations);
        $messages[] = (string) $violations->get(0)->getMessage();
      }
      \sort($messages);
      self::assertSame('<em class="placeholder">Name</em>: may not be longer than 64 characters.', $messages[0]);
      self::assertSame('There are no users matching "El Duderino".', $messages[1]);
      // Core's publish form and Drush only log the message, so it names every
      // offending item.
      self::assertStringStartsWith(WorkspacePublishValidationException::MESSAGE . ' ', $e->getMessage());
      self::assertStringContainsString(\str_repeat('x', 65) . ': name.0.value: Name: may not be longer than 64 characters.', $e->getMessage());
      self::assertStringContainsString('live two: name: There are no users matching "El Duderino".', $e->getMessage());
    }
    foreach ([[$too_long, 'live one'], [$form_rejected, 'live two']] as [$entity, $name]) {
      $live = $storage->loadUnchanged((string) $entity->id());
      self::assertInstanceOf(EntityTestMulRevPub::class, $live);
      self::assertSame($name, $live->get('name')->value, 'Live is untouched.');
      self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()), 'The draft is still staged.');
    }
    $this->assertConfigDraftNotPublished($component_key);

    // Fixing both drafts unblocks the publish.
    $draft = clone $too_long;
    $draft->set('name', 'fixed draft');
    $manager->saveEntity($draft);
    $draft = clone $form_rejected;
    $manager->saveEntityFormViolations($draft);
    $manager->saveEntity($draft);
    $this->publishInTransaction($workspace);
    $live = $storage->loadUnchanged((string) $too_long->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('fixed draft', $live->get('name')->value);
    $live = $storage->loadUnchanged((string) $form_rejected->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live two', $live->get('name')->value);
    self::assertSame([], $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
  }

  /**
   * The core publish saves the fallback drafts to Live and empties every store.
   *
   * Config drafts are fallback rows, not tracked revisions, so core's revision
   * promotion never sees them: the pre-publish subscriber saves them to Live
   * and the post-publish subscriber clears the workspace's fallback, metadata
   * and form violation rows. The config drafts are saved only inside
   * CanvasWorkspacePublisher's transaction; a bare core publish is refused.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::stageFallbackDrafts()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::clearWorkspaceStores()
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher
   */
  public function testCoreWorkspacePublishSavesFallbackDraftsAndClearsStores(): void {
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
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
    $component_key = AutoSaveFallbackStore::targetKey($component);
    $draft = clone $component;
    $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
    $manager->saveEntity($draft, 'client-a');
    self::assertNotNull($store->getDraft(AutoSaveWorkspace::ID, $component_key));

    // A content draft next to it, with its metadata row.
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $content_draft = clone $entity;
    $content_draft->set('name', 'staged draft');
    $manager->saveEntity($content_draft);
    $content_key = AutoSaveFallbackStore::targetKey($entity);
    self::assertNotSame([], $store->getMetadata(AutoSaveWorkspace::ID, $content_key));

    // A component instance form violation recorded while editing.
    $manager->saveComponentInstanceFormViolations('component-uuid', new ConstraintViolationList([
      new ConstraintViolation('Invalid.', NULL, [], NULL, 'label', ''),
    ]));
    $violations_store = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE);
    self::assertArrayHasKey(AutoSaveWorkspace::ID . ':component-uuid', $violations_store->getAll());
    self::assertCount(2, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    // Outside CanvasWorkspacePublisher, a workspace with config drafts is
    // refused before anything is written: a failure after the config saves
    // could not roll them back.
    try {
      $workspace->publish();
      self::fail('Publishing config drafts outside CanvasWorkspacePublisher must throw.');
    }
    catch (WorkspacePublishException $e) {
      self::assertSame((string) AutoSaveWorkspacePublishSubscriber::configDraftsOutsideTransactionReason(), $e->getMessage());
    }
    $this->assertConfigDraftNotPublished($component_key);
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live content is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()), 'The content draft is still staged.');
    self::assertCount(2, $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    $this->publishInTransaction($workspace);

    $live_component = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live_component);
    self::assertSame('console.log("draft")', $live_component->get('js')['original']);
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('staged draft', $live->get('name')->value);
    self::assertSame([], $store->getAllDrafts(AutoSaveWorkspace::ID), 'The fallback rows are gone.');
    self::assertSame([], $store->getMetadata(AutoSaveWorkspace::ID, $component_key), 'The metadata rows are gone.');
    self::assertSame([], $store->getMetadata(AutoSaveWorkspace::ID, $content_key), 'The metadata rows are gone.');
    self::assertSame([], $violations_store->getAll(), 'The form violation rows are gone.');
    self::assertSame([], $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
    self::assertNotNull(Workspace::load(AutoSaveWorkspace::ID), 'Main survives its publish.');
  }

  /**
   * A publish keeps a named workspace, which then stages new drafts.
   *
   * Core removes only the workspace's tracking on publish. Canvas clears its
   * staging stores and deletes no workspace: not one holding Canvas drafts,
   * not one with a child workspace (which core refuses to delete) and not one
   * holding no Canvas draft. The workspace is kept by a publish through
   * CanvasWorkspacePublisher, the only one that takes config drafts, and by a
   * bare core publish.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPostPublish()
   * @see \Drupal\workspaces\WorkspaceTracker::onPostPublish()
   * @see \Drupal\workspaces\Entity\Workspace::preDelete()
   */
  public function testCoreWorkspacePublishKeepsNamedWorkspace(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'campaign_child', 'label' => 'Campaign child', 'parent' => 'campaign'])->save();
    Workspace::create(['id' => 'no_canvas_drafts', 'label' => 'No Canvas drafts'])->save();
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $id = (string) $entity->id();

    $stage_and_publish = function (string $name, bool $with_config_draft) use ($manager, $store, $workspace_manager, $storage, $id): void {
      if ($with_config_draft) {
        $this->stageValidConfigDraft('campaign');
      }
      $workspace_manager->executeInWorkspace('campaign', static function () use ($manager, $storage, $id, $name): void {
        $draft = $storage->loadUnchanged($id);
        self::assertInstanceOf(EntityTestMulRevPub::class, $draft);
        $draft->set('name', $name);
        $manager->saveEntity($draft);
      });
      self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id, 'campaign'));
      $workspace = Workspace::load('campaign');
      self::assertNotNull($workspace);
      $with_config_draft ? $this->publishInTransaction($workspace) : $workspace->publish();
      self::assertSame($name, $storage->loadUnchanged($id)?->label());
      self::assertNotNull(Workspace::load('campaign'), 'A named workspace survives its publish.');
      self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', $id, 'campaign'));
      self::assertSame([], $store->getAllDrafts('campaign'), 'The fallback rows are gone.');
      self::assertSame([], $workspace_manager->executeInWorkspace('campaign', static fn (): array => $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)));
    };

    // The workspace has a child: deleting it would throw after core committed
    // the publish.
    $stage_and_publish('first draft', TRUE);
    self::assertSame('console.log("draft")', JavaScriptComponent::load('hero')?->get('js')['original']);
    self::assertNotNull(Workspace::load('campaign_child'));

    // The published workspace stages a second draft, which a bare core
    // publish takes to Live.
    $stage_and_publish('second draft', FALSE);

    // The subscriber runs for every published workspace, also for one that
    // never held a Canvas draft.
    $no_canvas_drafts = Workspace::load('no_canvas_drafts');
    self::assertNotNull($no_canvas_drafts);
    $no_canvas_drafts->publish();
    self::assertNotNull(Workspace::load('no_canvas_drafts'));
  }

  /**
   * A publish stopped by another listener leaves the drafts staged.
   *
   * The content_moderation listener stops the publish when the workspace
   * holds a revision in a draft state. The Canvas listener runs after it and
   * stages nothing.
   */
  public function testStoppedPublishStagesNothing(): void {
    // The language module's install hook needs its config.
    $this->installConfig(['language']);
    $this->container->get(ModuleInstallerInterface::class)->install(['content_moderation']);
    $workflow = $this->createEditorialWorkflow();
    $this->addEntityTypeAndBundleToWorkflow($workflow, 'entity_test_mulrevpub', 'entity_test_mulrevpub');
    $manager = $this->autoSaveManager();

    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE, 'moderation_state' => 'published']);
    $entity->save();
    $draft = clone $entity;
    $draft->set('name', 'moderated draft');
    $draft->set('moderation_state', 'draft');
    $manager->saveEntity($draft);
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()));
    $component_key = $this->stageValidConfigDraft();

    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    try {
      $workspace->publish();
      self::fail('The publish was not stopped.');
    }
    catch (WorkspacePublishException $e) {
      self::assertStringContainsString('unpublished moderation state', $e->getMessage());
    }
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $live = $storage->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()), 'The draft is still staged.');
    $this->assertConfigDraftNotPublished($component_key);

    // Moving the revision to a published state unblocks the publish.
    $draft->set('moderation_state', 'published');
    $manager->saveEntity($draft);
    $this->publishInTransaction($workspace);
    $live = $storage->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('moderated draft', $live->get('name')->value);
    $live_component = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live_component);
    self::assertSame('console.log("draft")', $live_component->get('js')['original'], 'The staged edit reached Live.');
    self::assertSame([], $this->container->get(AutoSaveFallbackStore::class)->getAllDrafts(AutoSaveWorkspace::ID), 'The fallback rows are gone.');
  }

  /**
   * A publish that fails after the config drafts were saved changes nothing.
   *
   * The pre-publish subscriber saves the config fallback drafts to Live before
   * core opens its own transaction. CanvasWorkspacePublisher rolls those
   * saves back, returns their rows to the fallback store and leaves the
   * content draft staged.
   *
   * @param string $failing_step
   *   Where the publish fails:
   *   - 'config draft': storage refuses one config draft while another one
   *     saves, so the pre-publish subscriber refuses the publish.
   *   - 'revision promotion': saving the promoted revision throws, inside
   *     core's transaction.
   * @param class-string<\Throwable> $expected_exception
   *   The exception the publish throws.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   * @see canvas_force_publish_error_entity_presave()
   */
  #[TestWith(['config draft', WorkspacePublishValidationException::class])]
  #[TestWith(['revision promotion', EntityStorageException::class])]
  public function testFailedPublishIsRolledBack(string $failing_step, string $expected_exception): void {
    $manager = $this->autoSaveManager();
    $component_key = $this->stageValidConfigDraft();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $draft = clone $entity;
    // The label that makes canvas_force_publish_error refuse a save. The
    // module is not installed yet, so staging the drafts works.
    $draft->set('name', $failing_step === 'revision promotion' ? 'cause exception' : 'staged draft');
    $manager->saveEntity($draft);
    if ($failing_step === 'config draft') {
      $refused = self::createLiveCodeComponent('teaser');
      $refused_draft = clone $refused;
      $refused_draft->set('name', 'cause exception');
      $manager->saveEntity($refused_draft);
    }
    $pending = \array_keys($manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
    self::assertCount($failing_step === 'config draft' ? 3 : 2, $pending);

    $this->enableModules(['canvas_force_publish_error']);
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    try {
      $this->publishInTransaction($workspace);
      self::fail('The publish did not fail.');
    }
    catch (WorkspacePublishValidationException | EntityStorageException $e) {
      self::assertInstanceOf($expected_exception, $e);
      self::assertStringContainsString('Forced exception for testing purposes.', $e->getMessage());
    }
    self::assertFalse($this->canvasPublisher()->isActiveTransaction(), 'A failed publish clears the transaction flag.');

    // A rollback restores the database only. The config factory and the
    // entity caches still hold what the publish wrote; kernel tests keep
    // those in memory.
    $this->container->get(ConfigFactoryInterface::class)->reset();
    $this->container->get('cache.config')->deleteAll();
    $this->container->get('entity.memory_cache')->deleteAll();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $live = $storage->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live content is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()), 'The content draft is still staged.');
    $this->assertConfigDraftNotPublished($component_key);
    self::assertSame($pending, \array_keys($this->autoSaveManager()->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)), 'Every pending change is still listed.');

    // Once storage accepts every save, the same drafts publish.
    $this->disableModules(['canvas_force_publish_error']);
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $this->publishInTransaction($workspace);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $live = $storage->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame($draft->get('name')->value, $live->get('name')->value);
    $live_component = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live_component);
    self::assertSame('console.log("draft")', $live_component->get('js')['original']);
    self::assertSame([], $this->container->get(AutoSaveFallbackStore::class)->getAllDrafts(AutoSaveWorkspace::ID), 'The fallback rows are gone.');
    self::assertSame([], $this->autoSaveManager()->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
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
      // The test user has access to every workspace, so the message offers the
      // switch.
      self::assertSame('This content has pending changes in the "Campaign" workspace. Publish or discard them there first, or switch to that workspace to continue editing.', $e->getMessage());
    }

    // The lock message should only offer "switch workspace" when the user can
    // view the owning workspace. `executeInWorkspace()` leaves that workspace
    // active after the callback, so switch back to Live before creating the
    // user (roles cannot be saved in a workspace).
    $workspace_manager->switchToLive();
    $outsider = $this->createUser(['administer entity_test content']);
    \assert($outsider instanceof User);
    $this->setCurrentUser($outsider);
    try {
      $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, function () use ($entity, $auto_save_manager): void {
        $draft = clone $entity;
        $draft->set('name', 'main draft');
        $auto_save_manager->saveEntity($draft);
      });
      $this->fail('A staged write for an entity owned by another workspace must throw.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('This content has pending changes in the "Campaign" workspace. Publish or discard them there first to continue editing.', $e->getMessage());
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
   * The pending list flags Page conflicts only, as on 1.x.
   *
   * A config save made in the draft's own workspace that changes a
   * non-updatable property discards the draft outright; one that changes only
   * `label` or `status` updates the draft and advances its recorded base
   * hash. Neither is a conflict. A save the draft's workspace does not see is
   * refused at publish instead.
   *
   * @see ::testPublishIsBlockedByConfigDraftWithChangedLiveBase()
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
   * A config draft whose Live copy changed after it started blocks the publish.
   *
   * A Live config save reconciles with the entity's draft in whichever
   * workspace holds it, so a single draft never goes stale that way. A second
   * draft of the same entity does: two first auto-saves that passed the lock
   * at the same moment, simulated by writing the second row directly. The
   * first workspace's publish saves the entity to Live without reconciling
   * the second draft, which keeps the base hash it started from.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::hasChangedLiveBase()
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  public function testPublishIsBlockedByConfigDraftWithChangedLiveBase(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
    $key = $this->stageValidConfigDraft('campaign');
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $stage_draft = static function (string $workspace_id, string $js) use ($manager, $workspace_manager): void {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($manager, $js): void {
        $draft = JavaScriptComponent::load('hero');
        self::assertInstanceOf(JavaScriptComponent::class, $draft);
        $manager->saveEntity($draft->set('js', ['original' => $js, 'compiled' => $js]));
      });
    };
    $publish = function (string $workspace_id): void {
      $workspace = Workspace::load($workspace_id);
      self::assertNotNull($workspace);
      $this->publishInTransaction($workspace);
    };

    // A Live save that changes the draft's base discards the draft, so it
    // cannot leave a stale one behind.
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    $live->set('js', ['original' => 'console.log("external")', 'compiled' => 'console.log("external")'])->save();
    self::assertNull($store->getDraft('campaign', $key), 'A Live save reconciles with the draft in another workspace.');

    // Two drafts of one entity: the second slipped past the lock. The lock
    // refuses a second staged write, so the second row is written directly.
    $stage_draft('campaign', 'console.log("campaign")');
    $row = $store->drafts('campaign')->get($key);
    self::assertIsArray($row);
    $row['data']['js'] = ['original' => 'console.log("other")', 'compiled' => 'console.log("other")'];
    $store->drafts('other')->set($key, $row);

    // The first publish reaches Live without reconciling the second draft.
    $publish('campaign');
    $workspace_manager->switchToLive();
    $unchanged = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $unchanged);
    self::assertSame('console.log("campaign")', $unchanged->get('js')['original']);
    self::assertNotNull($store->getDraft('other', $key), 'The second draft is not reconciled by a publish.');
    $workspace_manager->executeInWorkspace('other', static function () use ($manager, $unchanged): void {
      self::assertTrue($manager->hasChangedLiveBase($unchanged));
    });

    try {
      $publish('other');
      self::fail('Publishing a config draft whose Live copy changed must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame('other:' . $key, $violation->getPropertyPath());
      self::assertSame('Hero was changed after this draft was started, and publishing the draft would replace that change. Discard the draft, then edit again.', $violation->getMessage());
    }
    // Core's executeInWorkspace() doesn't restore the previous workspace when
    // the callback throws; the request negotiator does that for HTTP callers.
    $workspace_manager->switchToLive();
    $unchanged = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $unchanged);
    self::assertSame('console.log("campaign")', $unchanged->get('js')['original'], 'Live keeps the first publish.');
    self::assertNotNull($store->getDraft('other', $key), 'The draft is still pending.');

    // Discarding, then drafting again from the current Live copy, unblocks
    // the publish.
    $workspace_manager->executeInWorkspace('other', static function () use ($manager, $unchanged): void {
      $manager->delete($unchanged);
    });
    $stage_draft('other', 'console.log("other 2")');
    $workspace_manager->executeInWorkspace('other', static function () use ($manager, $unchanged): void {
      self::assertFalse($manager->hasChangedLiveBase($unchanged));
    });

    // The base hash does not depend on the request's config override
    // language: a draft started in French publishes from English.
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $language_manager->getLanguageConfigOverride('fr', 'canvas.js_component.hero')->set('name', 'Héros')->save();
    $workspace_manager->executeInWorkspace('other', static function () use ($manager, $unchanged): void {
      $manager->delete($unchanged);
    });
    $language_manager->setConfigOverrideLanguage($language_manager->getLanguage('fr'));
    $stage_draft('other', 'console.log("other 2")');
    $language_manager->setConfigOverrideLanguage($language_manager->getDefaultLanguage());
    $workspace_manager->executeInWorkspace('other', static function () use ($manager, $unchanged): void {
      self::assertFalse($manager->hasChangedLiveBase($unchanged));
    });
    $publish('other');
    $published = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $published);
    self::assertSame('console.log("other 2")', $published->get('js')['original']);

    // A config entity stored only in auto-save has no Live copy, so a second
    // auto-save does not read as a Live change.
    $stage_slogan = static function (string $slogan) use ($workspace_manager): void {
      $workspace_manager->executeInWorkspace('campaign', static function () use ($slogan): void {
        StagedConfigUpdate::create([
          'id' => 'canvas_set_slogan',
          'label' => 'Update the slogan',
          'target' => 'system.site',
          'actions' => [
            [
              'name' => 'simpleConfigUpdate',
              'input' => ['slogan' => $slogan],
            ],
          ],
        ])->save();
      });
    };
    $stage_slogan('First');
    $stage_slogan('Second');
    $publish('campaign');
    self::assertSame('Second', $this->config('system.site')->get('slogan'));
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
   * An unresolved conflict blocks every publish surface until a version is picked.
   *
   * The gate lives in the pre-publish event core dispatches for the Canvas
   * API, the Workspaces UI and programmatic publishes alike. Without
   * `canvas_dev_cd` the draft publishes and the external edit is overwritten.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  #[TestWith([TRUE])]
  #[TestWith([FALSE])]
  public function testPublishIsBlockedByUnresolvedConflict(bool $conflict_detection): void {
    if ($conflict_detection) {
      $this->enableModules(['canvas_dev_cd']);
    }
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    [$live, $key] = $this->stageConflictingPageDraft('campaign');
    self::assertInstanceOf(Page::class, $live);
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $page_id = (string) $live->id();
    $workspace = Workspace::load('campaign');
    self::assertNotNull($workspace);
    $component_key = $this->stageValidConfigDraft('campaign');

    // Publish from inside the workspace, as CanvasWorkspacePublisher does.
    $publish = function () use ($workspace): void {
      $this->publishInTransaction($workspace);
    };
    if (!$conflict_detection) {
      $publish();
      self::assertSame('Draft title', $storage->loadUnchanged($page_id)?->label(), 'Without the flag the draft overwrites the external edit.');
      return;
    }

    try {
      $publish();
      self::fail('Publishing a workspace with an unresolved conflict must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertInstanceOf(AutoSaveEntityConflictConstraint::class, $violation->getConstraint());
      self::assertSame($key, $violation->getPropertyPath());
      self::assertSame((string) ErrorCodesEnum::ItemEntityUpdatedExternally->value, $violation->getCode());
      self::assertSame([AutoSaveManager::AUTO_SAVE_CONFLICT_KEY => AutoSaveManager::getConflictId($live)], $violation->getParameters());
    }
    // Core's executeInWorkspace() doesn't restore the previous workspace when
    // the callback throws; the request negotiator does that for HTTP callers.
    $workspace_manager->switchToLive();
    self::assertSame('Externally edited title', $storage->loadUnchanged($page_id)?->label(), 'Live is untouched.');
    self::assertSame(1, $this->trackedRevisionCount(Page::ENTITY_TYPE_ID, (string) $live->id(), 'campaign'), 'The draft is still staged.');
    self::assertNotNull(Workspace::load('campaign'));
    $this->assertConfigDraftNotPublished($component_key, 'campaign');

    // Keeping the draft unblocks the publish.
    $workspace_manager->executeInWorkspace('campaign', static function () use ($manager, $live): void {
      self::assertSame(ConflictResolutionOutcomeEnum::Resolved, $manager->resolveConflict($live, AutoSaveManager::getConflictId($live)));
    });
    $publish();
    $published = $storage->loadUnchanged($page_id);
    self::assertInstanceOf(Page::class, $published);
    self::assertSame('Draft title', $published->label());
  }

  /**
   * Publishing the workspace drops the base hash with the rest of staging.
   */
  public function testPublishClearsBaseHash(): void {
    $this->enableModules(['canvas_dev_cd']);
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $page = Page::create(['title' => 'Live title', 'status' => TRUE, 'components' => []]);
    $page->save();
    $manager = $this->autoSaveManager();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    $store = $this->container->get(AutoSaveFallbackStore::class);

    $draft = clone $page;
    $draft->set('title', 'Draft title');
    $manager->saveEntity($draft);
    $target_key = AutoSaveFallbackStore::targetKey($page);
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY, $store->getMetadata(AutoSaveWorkspace::ID, $target_key));

    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $workspace->publish();

    self::assertSame('Draft title', Page::load($page->id())?->label());
    self::assertSame([], $store->getMetadata(AutoSaveWorkspace::ID, $target_key), 'The metadata row is gone after publish.');
    self::assertNull($workspace_auto_save->getStoredBaseHash($page));
    self::assertArrayNotHasKey(AutoSaveManager::getAutoSaveKey($page), $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: TRUE));
  }

  /**
   * A pending change the publishing user may not update blocks the publish.
   */
  public function testPublishIsBlockedByUpdateAccessViolation(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $id = (string) $entity->id();
    $draft = clone $entity;
    $draft->set('name', 'staged draft');
    $this->autoSaveManager()->saveEntity($draft);
    $component_key = $this->stageValidConfigDraft();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    // The setUp user is uid 1, which bypasses access checks. This user may
    // work in the workspace and update the code component, but lacks
    // 'administer entity_test content'.
    $admin = $this->container->get(AccountProxyInterface::class)->getAccount();
    $editor = $this->createUser(['view any workspace', 'edit any workspace', JavaScriptComponent::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $editor);
    $this->setCurrentUser($editor);
    try {
      $workspace->publish();
      self::fail('Publishing a draft the current user may not update must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame('You do not have permission to update staged draft.', (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($entity), $violation->getPropertyPath());
    }
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id), 'The draft is still staged.');
    $this->assertConfigDraftNotPublished($component_key);

    // A user with update access publishes the same draft.
    $this->setCurrentUser($admin);
    $this->publishInTransaction($workspace);
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('staged draft', $live->get('name')->value);
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', $id));
  }

  /**
   * A generated Component's draft is gated by its code component's access.
   *
   * The draft is staged without a draft of the code component, so the check
   * runs against the Live code component.
   */
  public function testGeneratedComponentPublishIsGatedByCodeComponentAccess(): void {
    $code_component = self::createLiveCodeComponent();
    $component = Component::load('js.' . $code_component->id());
    self::assertInstanceOf(Component::class, $component);
    self::assertSame('js.hero', $component->id());
    $draft = clone $component;
    $draft->set('label', 'Hero draft');
    $this->autoSaveManager()->saveEntity($draft);
    $key = AutoSaveFallbackStore::targetKey($component);
    $fallback_store = $this->container->get(AutoSaveFallbackStore::class);
    self::assertNotNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $key));
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    // The 'administer components' permission grants update access to the
    // Component itself, but not to the code component it was generated from.
    $component_admin = $this->createUser(['view any workspace', 'edit any workspace', Component::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $component_admin);
    $this->setCurrentUser($component_admin);
    try {
      $workspace->publish();
      self::fail('Publishing a generated Component draft without update access to its code component must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame('You do not have permission to update Hero draft.', (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($component), $violation->getPropertyPath());
    }
    $live = Component::load($component->id());
    self::assertInstanceOf(Component::class, $live);
    self::assertSame('Hero', $live->label(), 'Live is untouched.');
    self::assertNotNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $key), 'The draft is still pending.');

    // The 'administer code components' permission grants update access to the
    // code component, which is what publishing its generated Component needs.
    $code_component_admin = $this->createUser(['view any workspace', 'edit any workspace', JavaScriptComponent::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $code_component_admin);
    $this->setCurrentUser($code_component_admin);
    $this->publishInTransaction($workspace);
    $live = Component::load($component->id());
    self::assertInstanceOf(Component::class, $live);
    self::assertSame('Hero draft', $live->label());
    self::assertNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $key));
  }

  /**
   * Without its code component, a generated Component's draft is checked alone.
   *
   * Deleting a code component through the entity API also deletes its
   * Component and that Component's draft, so this deletes only the code
   * component's config, leaving the draft behind.
   */
  public function testGeneratedComponentPublishWithoutCodeComponentIsGatedByComponentAccess(): void {
    $code_component = self::createLiveCodeComponent();
    $component = Component::load('js.' . $code_component->id());
    self::assertInstanceOf(Component::class, $component);
    $draft = clone $component;
    $draft->set('label', 'Hero draft');
    $this->autoSaveManager()->saveEntity($draft);
    $key = AutoSaveFallbackStore::targetKey($component);
    $fallback_store = $this->container->get(AutoSaveFallbackStore::class);
    $this->container->get(ConfigFactoryInterface::class)->getEditable($code_component->getConfigDependencyName())->delete();
    $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->resetCache();
    self::assertNull(JavaScriptComponent::load((string) $code_component->id()));
    self::assertNotNull(Component::load($component->id()));
    self::assertNotNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $key));
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    // With the code component gone, the 'administer code components'
    // permission no longer grants it: the check runs against the Component.
    $code_component_admin = $this->createUser(['view any workspace', 'edit any workspace', JavaScriptComponent::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $code_component_admin);
    $this->setCurrentUser($code_component_admin);
    try {
      $workspace->publish();
      self::fail('Publishing a Component draft without update access to the Component must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame('You do not have permission to update Hero draft.', (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($component), $violation->getPropertyPath());
    }
    $live = Component::load($component->id());
    self::assertInstanceOf(Component::class, $live);
    self::assertSame('Hero', $live->label(), 'Live is untouched.');
    self::assertNotNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $key), 'The draft is still pending.');
  }

  /**
   * A staged config translation gets the access and validation gates too.
   *
   * StagedLanguageConfigOverride drafts are hidden from the pending list but
   * are staged to Live with the other config drafts, with or without a pending
   * draft of their base config entity.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::validateStagedConfigTranslations()
   */
  public function testStagedConfigTranslationPublishIsGated(): void {
    $variant = $this->createLiveTranslatablePageVariant();
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
    $config_name = $variant->getConfigDependencyName();
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    // Only the translation is drafted: the base entity has no pending draft.
    $override = $variant->getTranslation('fr');
    $override->setData('label', '');
    $manager->saveEntity($override);
    self::assertSame([], $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE), 'The translation draft is not a listed item.');
    self::assertCount(1, $store->getAllDrafts(AutoSaveWorkspace::ID));

    // The setUp user is uid 1, which bypasses access checks. This user may
    // work in the workspace but lacks the page variant's admin permission.
    $admin = $this->container->get(AccountProxyInterface::class)->getAccount();
    $editor = $this->createUser(['view any workspace', 'edit any workspace']);
    self::assertInstanceOf(User::class, $editor);
    $this->setCurrentUser($editor);
    try {
      $workspace->publish();
      self::fail('Publishing a translation draft the current user may not update must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame("You do not have permission to update fr translation of $config_name.", (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($override), $violation->getPropertyPath());
    }
    self::assertTrue($language_manager->getLanguageConfigOverride('fr', $config_name)->isNew(), 'Live has no translation.');
    self::assertCount(1, $store->getAllDrafts(AutoSaveWorkspace::ID), 'The draft is still staged.');

    // With access, the merged base and translation data is validated against
    // the base entity's schema: an empty label is not a `required_label`.
    $this->setCurrentUser($admin);
    try {
      $workspace->publish();
      self::fail('Publishing an invalid translation draft must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violations = $violation_sets[0];
      self::assertInstanceOf(EntityConstraintViolationList::class, $violations);
      self::assertSame($variant->id(), $violations->entity->id());
      self::assertCount(1, $violations);
      self::assertSame('[fr] [label] This value should not be blank.', \strip_tags((string) $violations->get(0)->getMessage()));
    }
    self::assertTrue($language_manager->getLanguageConfigOverride('fr', $config_name)->isNew(), 'Live has no translation.');

    // A valid translation goes live on its own.
    $override->setData('label', 'Héros');
    $manager->saveEntity($override);
    $this->publishInTransaction($workspace);
    self::assertSame('Héros', $language_manager->getLanguageConfigOverride('fr', $config_name)->get('label'));
    self::assertSame([], $store->getAllDrafts(AutoSaveWorkspace::ID));

    // The publish released the lock the translation draft shared with its base
    // entity, so another workspace can draft the base entity. Its draft is
    // based on the translated Live copy.
    // @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getOwningWorkspaceId()
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $workspace_manager->executeInWorkspace('campaign', static function () use ($manager): void {
      $draft = PageVariant::load('hero');
      self::assertInstanceOf(PageVariant::class, $draft);
      $manager->saveEntity($draft->set('label', 'Hero, campaign'));
      $live = PageVariant::load('hero');
      self::assertInstanceOf(PageVariant::class, $live);
      self::assertFalse($manager->hasChangedLiveBase($live));
    });
    $campaign = Workspace::load('campaign');
    self::assertNotNull($campaign);
    $this->publishInTransaction($campaign);
    $workspace_manager->switchToLive();
    $published = PageVariant::load('hero');
    self::assertInstanceOf(PageVariant::class, $published);
    self::assertSame('Hero, campaign', $published->label());
    self::assertSame('Héros', $language_manager->getLanguageConfigOverride('fr', $config_name)->get('label'), 'The translation survives the publish of the base entity.');
  }

  /**
   * A content draft the storage layer refused blocks the publish until discarded.
   */
  public function testRejectedDraftBlocksPublishUntilDiscarded(): void {
    // entity_test is neither revisionable nor publishable, so Workspaces
    // refuses to save it inside a workspace and the fallback row records why.
    $entity = EntityTest::create(['name' => 'live']);
    $entity->save();
    $id = (string) $entity->id();
    $manager = $this->autoSaveManager();
    $draft = clone $entity;
    $draft->set('name', 'unstorable draft');
    $manager->saveEntity($draft);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $target_key = AutoSaveFallbackStore::targetKey($entity);
    $storage_error = $store->getDraft(AutoSaveWorkspace::ID, $target_key)[AutoSaveFallbackStore::STORAGE_ERROR_KEY] ?? NULL;
    self::assertIsString($storage_error);
    $component_key = $this->stageValidConfigDraft();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test');
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    try {
      $workspace->publish();
      self::fail('Publishing a workspace with a rejected content draft must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame(\sprintf('The draft of unstorable draft could not be saved to the workspace (%s). Edit it again to retry, or discard it.', $storage_error), (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($entity), $violation->getPropertyPath());
    }
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTest::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');
    self::assertNotNull($store->getDraft(AutoSaveWorkspace::ID, $target_key), 'The rejected draft is still pending.');
    $this->assertConfigDraftNotPublished($component_key);

    // Discarding the draft unblocks the publish.
    $manager->delete($entity);
    $this->publishInTransaction($workspace);
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTest::class, $live);
    self::assertSame('live', $live->get('name')->value);
    self::assertNull($store->getDraft(AutoSaveWorkspace::ID, $target_key));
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
    // Deleting a code component audits the content that uses it.
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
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
    // A config draft in each workspace, each with a tracked marker. One
    // workspace holds one draft per config entity, so they differ.
    $campaign_component = self::createLiveCodeComponent('hero');
    $main_component = self::createLiveCodeComponent('teaser');
    foreach ([['campaign', $campaign_component], [AutoSaveWorkspace::ID, $main_component]] as [$workspace_id, $component]) {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($component, $manager): void {
        $draft = clone $component;
        $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
        $manager->saveEntity($draft);
      });
      self::assertCount(1, $this->markerIds($workspace_id));
    }
    $pending = static fn (string $workspace_id): array => \array_keys($workspace_manager->executeInWorkspace($workspace_id, static fn (): array => $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE)));
    self::assertCount(3, $pending('campaign'));
    self::assertCount(2, $pending(AutoSaveWorkspace::ID));

    // Delete from Live, as the content delete endpoint does.
    $rejected->delete();
    $tracked->delete();
    $campaign_component->delete();
    $main_component->delete();

    foreach ($workspace_ids as $workspace_id) {
      self::assertNull($store->getDraft($workspace_id, $rejected_key));
      self::assertSame([], $store->getMetadata($workspace_id, $rejected_key));
      self::assertSame([], $store->getMetadata($workspace_id, $tracked_key));
      self::assertSame([], $pending($workspace_id));
      self::assertSame([], $this->markerIds($workspace_id), 'A Live delete deletes the markers of its drafts.');
    }
    // Nothing blocks the publish any more.
    $workspace = Workspace::load('campaign');
    self::assertNotNull($workspace);
    $workspace->publish();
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
   * Publishing a named workspace keeps it and keeps the session on it.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPostPublish()
   */
  public function testPublishNamedWorkspaceStaysActive(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $id = (string) $entity->id();
    $manager = $this->autoSaveManager();
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $store = $this->container->get(AutoSaveFallbackStore::class);

    $workspace_manager->executeInWorkspace('campaign', static function () use ($entity, $manager): void {
      $draft = clone $entity;
      $draft->set('name', 'campaign draft');
      $manager->saveEntity($draft);
    });
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id, 'campaign'));
    self::assertNotSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($entity)));

    $publisher = $this->container->get(CanvasWorkspacePublisher::class);
    self::assertInstanceOf(CanvasWorkspacePublisher::class, $publisher);
    // Publish with the workspace active, as the API does for a session on it.
    $published = $workspace_manager->executeInWorkspace('campaign', function () use ($publisher, $workspace_manager): int {
      $published = $publisher->publish('campaign');
      self::assertSame('campaign', $workspace_manager->getActiveWorkspace()?->id(), 'The session stays on the published workspace.');
      return $published;
    });
    self::assertSame(1, $published);

    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('campaign draft', $live->get('name')->value);
    self::assertNotNull(Workspace::load('campaign'), 'A named workspace is kept once published.');
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', $id, 'campaign'), 'The workspace holds no changes.');
    self::assertSame([], $store->getAllDrafts('campaign'), 'The fallback drafts are cleared.');
    self::assertSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($entity)), 'The metadata row is cleared.');
    self::assertSame([], $manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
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
   * A Live config save reconciles the entity's draft, whichever workspace has it.
   *
   * Config has no workspace-aware storage: the save reaches Live whatever
   * workspace is active, while the draft is a fallback row of the one
   * workspace that owns the entity, which need not be the staging one.
   *
   * @param string $draft_workspace_id
   *   The workspace holding the draft.
   * @param string|null $active_workspace_id
   *   The workspace active during the Live saves; NULL for none.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::findFallbackDraftOfEntity()
   */
  #[TestWith([AutoSaveWorkspace::ID, NULL], 'Main draft, no active workspace')]
  #[TestWith([AutoSaveWorkspace::ID, 'campaign'], 'Main draft, a named workspace is active')]
  #[TestWith(['campaign', NULL], 'named workspace draft, no active workspace')]
  #[TestWith(['campaign', 'campaign'], 'named workspace draft, that workspace is active')]
  public function testLiveConfigSaveReconcilesDraftInAnyWorkspace(string $draft_workspace_id, ?string $active_workspace_id): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $manager = $this->autoSaveManager();
    $component = self::createLiveCodeComponent();
    $key = AutoSaveFallbackStore::targetKey($component);
    $workspace_manager->executeInWorkspace($draft_workspace_id, static function () use ($component, $manager): void {
      $draft = clone $component;
      $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
      $manager->saveEntity($draft, 'client-a');
    });
    $recorded = $workspace_auto_save->getStoredBaseHash($component, $draft_workspace_id);
    self::assertSame($workspace_auto_save->getBaseHash($component), $recorded);
    $save_live = static function (string $property, mixed $value) use ($workspace_manager, $active_workspace_id): void {
      $save = static function () use ($property, $value): void {
        $live = JavaScriptComponent::load('hero');
        self::assertInstanceOf(JavaScriptComponent::class, $live);
        $live->set($property, $value)->save();
      };
      $active_workspace_id === NULL ? $save() : $workspace_manager->executeInWorkspace($active_workspace_id, $save);
      self::assertFalse($workspace_manager->hasActiveWorkspace(), 'The save left no workspace active.');
    };

    // A label change is copied into the draft.
    $save_live('name', 'Hero, renamed');
    $row = $store->getDraft($draft_workspace_id, $key);
    self::assertNotNull($row, 'The draft survives a label-only change.');
    self::assertSame('Hero, renamed', $row['data']['name']);
    self::assertSame('Hero, renamed', $row['label']);
    self::assertSame('console.log("draft")', $row['data']['js']['original'], 'The draft keeps its own change.');
    self::assertSame('client-a', $row['client_id']);
    self::assertNotSame($recorded, $workspace_auto_save->getStoredBaseHash($component, $draft_workspace_id));
    self::assertSame($workspace_auto_save->getBaseHash($component), $workspace_auto_save->getStoredBaseHash($component, $draft_workspace_id), 'The draft is based on the renamed Live copy.');

    // A change to any other property discards the draft.
    $save_live('js', ['original' => 'console.log("live, edited")', 'compiled' => 'console.log("live, edited")']);
    self::assertNull($store->getDraft($draft_workspace_id, $key), 'The draft is discarded.');
    self::assertSame([], $workspace_auto_save->getAllList($draft_workspace_id));
  }

  /**
   * A Live translation save or delete advances the base hash of a draft.
   *
   * A translation is not an edit of the entity, but the first one changes the
   * normalized form the base hash is made from, and deleting the last one
   * changes it back. Without the advance, the publish check would read the
   * draft as based on a changed Live copy.
   *
   * @param string $draft_workspace_id
   *   The workspace holding the draft.
   * @param string|null $active_workspace_id
   *   The workspace active during the Live translation changes; NULL for none.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigOverrideChange()
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::hasChangedLiveBase()
   * @see \Drupal\canvas\Entity\ComponentTreeConfigEntityBase::setComponentTree()
   */
  #[TestWith([AutoSaveWorkspace::ID, NULL], 'Main draft, no active workspace')]
  #[TestWith([AutoSaveWorkspace::ID, 'campaign'], 'Main draft, a named workspace is active')]
  #[TestWith(['campaign', NULL], 'named workspace draft, no active workspace')]
  #[TestWith(['campaign', 'campaign'], 'named workspace draft, that workspace is active')]
  public function testLiveConfigTranslationChangeAdvancesDraftBaseHash(string $draft_workspace_id, ?string $active_workspace_id): void {
    $variant = $this->createLiveTranslatablePageVariant();
    $config_name = $variant->getConfigDependencyName();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
    $manager = $this->autoSaveManager();
    $workspace_manager->executeInWorkspace($draft_workspace_id, static function () use ($manager): void {
      $draft = PageVariant::load('hero');
      self::assertInstanceOf(PageVariant::class, $draft);
      $manager->saveEntity($draft->set('label', 'Hero, draft'));
    });
    $recorded = $workspace_auto_save->getStoredBaseHash($variant, $draft_workspace_id);
    self::assertNotNull($recorded);
    self::assertSame($workspace_auto_save->getBaseHash($variant), $recorded);
    $change_live = static function (callable $change) use ($workspace_manager, $active_workspace_id): void {
      $active_workspace_id === NULL ? $change() : $workspace_manager->executeInWorkspace($active_workspace_id, $change);
      self::assertFalse($workspace_manager->hasActiveWorkspace(), 'The change left no workspace active.');
    };
    $assert_draft_is_current = static function (string $message) use ($workspace_auto_save, $workspace_manager, $manager, $variant, $draft_workspace_id): void {
      self::assertSame($workspace_auto_save->getBaseHash($variant), $workspace_auto_save->getStoredBaseHash($variant, $draft_workspace_id), $message);
      $changed = $workspace_manager->executeInWorkspace($draft_workspace_id, static function () use ($manager): bool {
        $live = PageVariant::load('hero');
        self::assertInstanceOf(PageVariant::class, $live);
        return $manager->hasChangedLiveBase($live);
      });
      self::assertFalse($changed, $message);
    };

    // A translation of another module's config is ignored.
    $change_live(static fn () => $language_manager->getLanguageConfigOverride('fr', 'system.site')->set('name', 'Site')->save());
    self::assertSame($recorded, $workspace_auto_save->getStoredBaseHash($variant, $draft_workspace_id));

    // The entity's first translation.
    $change_live(static fn () => $language_manager->getLanguageConfigOverride('fr', $config_name)->set('label', 'Héros')->save());
    $translated = $workspace_auto_save->getBaseHash($variant);
    self::assertNotSame($recorded, $translated, 'The first translation changes the base hash.');
    $assert_draft_is_current('The draft is based on the translated Live copy.');

    // Deleting its last translation.
    $change_live(static fn () => $language_manager->getLanguageConfigOverride('fr', $config_name)->delete());
    self::assertNotSame($translated, $workspace_auto_save->getBaseHash($variant), 'Deleting the last translation changes the base hash.');
    $assert_draft_is_current('The draft is based on the untranslated Live copy.');
  }

  /**
   * Deleting a used code component in Live discards its Component's draft.
   *
   * The delete does not reach the Component: Component::onDependencyRemoval()
   * sees the usage, switches the Component to the fallback version and
   * disables it, so core saves it. That save is reconciled like any other in
   * the owning workspace, and the version change discards the draft.
   *
   * @see \Drupal\canvas\Entity\Component::onDependencyRemoval()
   */
  public function testLiveCodeComponentDeleteDiscardsDraftOfUsedComponent(): void {
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $code_component = self::createLiveCodeComponent();
    $component = Component::load('js.' . $code_component->id());
    self::assertInstanceOf(Component::class, $component);
    $key = AutoSaveFallbackStore::targetKey($component);
    $page = Page::create([
      'title' => 'Uses the hero',
      'status' => TRUE,
      'components' => [
        [
          'uuid' => '6f1a0b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $page->save();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $workspace_manager->executeInWorkspace('campaign', function () use ($component): void {
      $draft = clone $component;
      $draft->set('label', 'Hero draft');
      $this->autoSaveManager()->saveEntity($draft);
    });
    self::assertNotNull($store->getDraft('campaign', $key));
    self::assertNotNull($workspace_auto_save->getStoredBaseHash($component, 'campaign'));

    $code_component->delete();

    self::assertNull(JavaScriptComponent::load((string) $code_component->id()));
    $live = Component::load($component->id());
    self::assertInstanceOf(Component::class, $live);
    self::assertSame(ComponentInterface::FALLBACK_VERSION, $live->getActiveVersion(), 'The used Component is kept at the fallback version.');
    self::assertFalse($live->status());
    self::assertNull($store->getDraft('campaign', $key), 'The named workspace draft is discarded.');
    self::assertNull($workspace_auto_save->getStoredBaseHash($component, 'campaign'));
    self::assertSame([], $workspace_auto_save->getAllList('campaign'));
  }

  /**
   * A content template created in a workspace is enabled only by its publish.
   *
   * Config has no workspace storage, so a new template is saved to Live at
   * once, whichever workspace is active. It is created disabled, so the core
   * display keeps rendering for every visitor. The workspace publish enables
   * the template when it saves the draft to Live.
   *
   * @see \Drupal\canvas\Controller\ApiConfigControllers::post()
   * @see \Drupal\canvas\Entity\ContentTemplate::createFromClientSide()
   * @see \Drupal\canvas\Entity\ContentTemplate::autoSavePublish()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::stageFallbackDrafts()
   */
  public function testContentTemplateCreatedInWorkspaceIsEnabledAtPublish(): void {
    $this->enableModules(['node']);
    $this->installEntitySchema('node');
    $this->installConfig(['node', 'filter']);
    $this->createContentType(['type' => 'article']);
    $this->generateComponentConfig();
    $node = $this->createNode([
      'type' => 'article',
      'title' => 'An article',
      'body' => ['value' => 'Rendered by the core display.', 'format' => 'plain_text'],
    ]);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    self::assertInstanceOf(WorkspaceManagerInterface::class, $workspace_manager);
    $core_display = 'p:contains("Rendered by the core display.")';
    $template_display = 'h1:contains("Rendered by the content template.")';

    // As the config API's POST does for the editor's "Add new template".
    $workspace_manager->executeInWorkspace('campaign', static function (): void {
      ContentTemplate::createFromClientSide([
        'entityType' => 'node',
        'bundle' => 'article',
        'viewMode' => 'full',
      ])->save();
    });
    $template = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    self::assertFalse($template->status(), 'The new template is disabled in Live.');
    $target_key = AutoSaveFallbackStore::targetKey($template);
    self::assertNull($store->getDraft('campaign', $target_key), 'Creating the template stages no draft.');
    $crawler = $this->renderNode($node);
    self::assertCount(1, $crawler->filter($core_display), 'Live still renders the core display.');

    // An edit in the workspace is a fallback draft: Live does not change.
    $workspace_manager->executeInWorkspace('campaign', static function () use ($template, $manager): void {
      $draft = clone $template;
      $draft->set('component_tree', [
        [
          'uuid' => '0b4e3c5a-6a0f-4c8e-9d3b-5e2f7a1c9d41',
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'inputs' => ['heading' => 'Rendered by the content template.'],
        ],
      ]);
      $manager->saveEntity($draft);
    });
    self::assertNotNull($store->getDraft('campaign', $target_key));
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID)->loadUnchanged('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $live);
    self::assertFalse($live->status(), 'The template is still disabled in Live.');
    self::assertCount(0, $live->getComponentTree());
    $crawler = $this->renderNode($node);
    self::assertCount(1, $crawler->filter($core_display), 'Live still renders the core display.');
    self::assertCount(0, $crawler->filter($template_display));

    $workspace = Workspace::load('campaign');
    self::assertNotNull($workspace);
    $this->publishInTransaction($workspace);

    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID)->loadUnchanged('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $live);
    self::assertTrue($live->status(), 'The publish enables the template.');
    self::assertSameInputs(['heading' => 'Rendered by the content template.'], $live->getComponentTree()->first()?->getInputs());
    self::assertNull($store->getDraft('campaign', $target_key), 'The draft left the fallback store.');
    $crawler = $this->renderNode($node);
    self::assertCount(1, $crawler->filter($template_display), 'Live renders the published template.');
    self::assertCount(0, $crawler->filter($core_display));
  }

  /**
   * Renders a node in the `full` view mode, as Live does.
   */
  private function renderNode(NodeInterface $node): Crawler {
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $node = $storage->loadUnchanged((string) $node->id());
    self::assertInstanceOf(NodeInterface::class, $node);
    $view_builder = $this->container->get(EntityTypeManagerInterface::class)->getViewBuilder('node');
    self::assertInstanceOf(ContentTemplateAwareViewBuilder::class, $view_builder);
    $view_builder->resetCache();
    $build = $view_builder->view($node, 'full');
    return $this->crawlerForRenderArray($build);
  }

  /**
   * A config draft locks its entity to one workspace, the same as content.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getOwningWorkspaceId()
   */
  public function testCrossWorkspaceLockOfConfigDraft(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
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
    // The draft's source as stored in one workspace's fallback row.
    $draft_js = static fn (string $workspace_id): ?string => $store->getDraft($workspace_id, $target_key)['data']['js']['original'] ?? NULL;
    $stage = static function (string $workspace_id, string $js) use ($component, $manager, $workspace_manager): void {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($component, $manager, $js): void {
        $draft = clone $component;
        $draft->set('js', ['original' => $js, 'compiled' => $js]);
        $manager->saveEntity($draft, 'client-a');
      });
    };

    $stage('campaign', 'console.log("campaign")');
    // The owner is not locked out of its own draft.
    $stage('campaign', 'console.log("campaign 2")');
    self::assertNull($workspace_manager->executeInWorkspace('campaign', static fn () => $workspace_auto_save->getOwningWorkspaceId($component)));

    // Neither another named workspace nor Main, with or without it active,
    // can stage or discard while the campaign holds the draft.
    $refused = [
      'other' => static fn () => $stage('other', 'console.log("other")'),
      'Main, active' => static fn () => $stage(AutoSaveWorkspace::ID, 'console.log("main")'),
      'Main, from Live' => static function () use ($component, $manager): void {
        $draft = clone $component;
        $draft->set('js', ['original' => 'console.log("main")', 'compiled' => 'console.log("main")']);
        $manager->saveEntity($draft, 'client-a');
      },
      'discard from other' => static fn () => $workspace_manager->executeInWorkspace('other', static fn () => $workspace_auto_save->assertNotLockedInAnotherWorkspace($component)),
    ];
    foreach ($refused as $case => $attempt) {
      try {
        $attempt();
        self::fail("$case: a config entity drafted in another workspace must be locked.");
      }
      catch (WorkspaceEntityLockedException $e) {
        self::assertSame('campaign', $e->workspaceId, $case);
        self::assertSame('Campaign', $e->workspaceLabel, $case);
      }
    }
    self::assertNull($draft_js('other'));
    self::assertNull($draft_js(AutoSaveWorkspace::ID));
    self::assertSame([], $this->markerIds('other'), 'A refused write leaves no marker.');
    self::assertSame([], $this->markerIds(AutoSaveWorkspace::ID));
    self::assertSame('console.log("campaign 2")', $draft_js('campaign'));

    // Discarding the owner's draft releases the entity.
    $workspace_manager->executeInWorkspace('campaign', static function () use ($component, $manager): void {
      $manager->delete($component);
    });
    $stage('other', 'console.log("other")');
    self::assertSame('console.log("other")', $draft_js('other'));

    // The lock now points at the new owner.
    try {
      $stage('campaign', 'console.log("campaign 3")');
      self::fail('The other workspace now owns the draft.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('other', $e->workspaceId);
    }
    // Publishing the owner releases the entity too: the draft goes Live and
    // Main can stage.
    $other = Workspace::load('other');
    self::assertInstanceOf(Workspace::class, $other);
    $this->publishInTransaction($other);
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    self::assertSame('console.log("other")', $live->get('js')['original']);
    $stage(AutoSaveWorkspace::ID, 'console.log("main")');
    self::assertSame('console.log("main")', $draft_js(AutoSaveWorkspace::ID));

    // The fallback row is the lock, not its marker: a row without a marker,
    // as the 1.x auto-save migration writes, still locks the entity.
    $this->container->get(AutoSaveDraftMarkerManager::class)->delete(AutoSaveWorkspace::ID, $target_key);
    try {
      $stage('campaign', 'console.log("campaign 4")');
      self::fail('A fallback row without a marker must lock the entity.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame(AutoSaveWorkspace::ID, $e->workspaceId);
    }
    $workspace_manager->switchToLive();
    self::assertNull($draft_js('campaign'));

    // A marker without its fallback row, as a stopped publish leaves behind,
    // locks nothing.
    $stage(AutoSaveWorkspace::ID, 'console.log("main 2")');
    $store->drafts(AutoSaveWorkspace::ID)->delete($target_key);
    self::assertCount(1, $this->markerIds(AutoSaveWorkspace::ID));
    $stage('campaign', 'console.log("campaign 5")');
    self::assertSame('console.log("campaign 5")', $draft_js('campaign'));
  }

  /**
   * A staged config translation shares its config entity's lock, in both directions.
   *
   * A workspace holding only the fr translation draft of a config entity locks
   * the parent too, and one holding the parent draft locks the translation:
   * both are members of one lock group, so a write can never partially pass.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getFallbackDraftOwningWorkspaceId()
   */
  public function testCrossWorkspaceLockOfConfigTranslationDraft(): void {
    $this->installConfig(['language']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    // Adding the first language only invalidates the container; rebuild so the
    // config manager knows the `language.fr` collection.
    $this->container->get('kernel')->rebuildContainer();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
    $manager = $this->autoSaveManager();
    $store = $this->container->get(AutoSaveFallbackStore::class);
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    // The marker component ships in the module's default config.
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);
    $variant = PageVariant::create([
      'id' => 'hero',
      'label' => 'Hero',
      'component_tree' => [
        [
          'uuid' => '0d4c6d2e-9a43-4a41-9c5b-1d2f3a4b5c6d',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $variant->save();
    $parent_key = AutoSaveFallbackStore::targetKey($variant);
    $config_name = $variant->getConfigDependencyName();
    $override_key = 'staged_language_config_override:fr.' . $config_name;
    $stage_parent = static function (string $workspace_id) use ($variant, $manager, $workspace_manager): void {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($variant, $manager): void {
        $draft = clone $variant;
        $draft->set('label', 'Hero draft');
        $manager->saveEntity($draft);
      });
    };
    $stage_override = static function (string $workspace_id) use ($variant, $manager, $workspace_manager): void {
      $workspace_manager->executeInWorkspace($workspace_id, static function () use ($variant, $manager): void {
        $override = $variant->getTranslation('fr');
        $override->setData('label', 'Héros');
        $manager->saveEntity($override);
      });
    };

    // Campaign stages only the fr translation draft: the parent has no draft.
    $stage_override('campaign');
    self::assertNotNull($store->getDraft('campaign', $override_key));
    self::assertNull($store->getDraft('campaign', $parent_key));

    // The lock group is closed: no workspace, Main included, can stage the
    // parent or the translation while campaign holds a member of the group.
    $refused = [
      'other stages the parent' => static fn () => $stage_parent('other'),
      'Main stages the parent' => static fn () => $stage_parent(AutoSaveWorkspace::ID),
      'other stages the fr override' => static fn () => $stage_override('other'),
    ];
    foreach ($refused as $case => $attempt) {
      try {
        $attempt();
        self::fail("$case: a member of a lock group drafted in another workspace must be locked.");
      }
      catch (WorkspaceEntityLockedException $e) {
        self::assertSame('campaign', $e->workspaceId, $case);
        self::assertSame('Campaign', $e->workspaceLabel, $case);
      }
    }
    self::assertSame([], $store->getAllDrafts('other'), 'No partial draft landed in the other workspace.');
    self::assertNull($store->getDraft(AutoSaveWorkspace::ID, $parent_key));

    // Discarding the owner's translation draft releases the group.
    $workspace_manager->executeInWorkspace('campaign', static function () use ($variant, $manager): void {
      $manager->delete($variant->getTranslation('fr'));
    });
    self::assertNull($store->getDraft('campaign', $override_key));
    $stage_parent('other');
    self::assertNotNull($store->getDraft('other', $parent_key));

    // The parent draft locks the translation the other way around.
    try {
      $stage_override('campaign');
      self::fail('A workspace holding the parent draft locks its translations.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('other', $e->workspaceId);
      self::assertSame('Other', $e->workspaceLabel);
    }
    self::assertNull($store->getDraft('campaign', $override_key));

    // Publishing the owner releases the group: Main can stage the override.
    $other = Workspace::load('other');
    self::assertInstanceOf(Workspace::class, $other);
    $this->publishInTransaction($other);
    self::assertNull($store->getDraft('other', $parent_key));
    $stage_override(AutoSaveWorkspace::ID);
    self::assertNotNull($store->getDraft(AutoSaveWorkspace::ID, $override_key));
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

  /**
   * Reloads a saved entity, as a 1.x editor session would hold it.
   *
   * @param \Drupal\Core\Entity\ContentEntityInterface $entity
   *   A saved entity.
   *
   * @return \Drupal\Core\Entity\ContentEntityInterface
   *   A fresh copy of the same class, which can be edited without touching the
   *   saved one.
   */
  private function freshCopy(ContentEntityInterface $entity): ContentEntityInterface {
    $id = $entity->id();
    self::assertNotNull($id);
    $loaded = $this->container->get(EntityTypeManagerInterface::class)->getStorage($entity->getEntityTypeId())->loadUnchanged($id);
    self::assertInstanceOf($entity::class, $loaded);
    return $loaded;
  }

  /**
   * Seeds a 1.x `canvas.auto_save` row for a draft of an entity.
   *
   * @return string
   *   The 1.x key: no workspace prefix.
   */
  private function seedLegacyRow(EntityInterface $draft, array $overrides = []): string {
    $key = $draft->getEntityTypeId() . ':' . $draft->id() . ($draft instanceof TranslatableInterface ? ':' . $draft->language()->getId() : '');
    $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->set($key, $overrides + [
      'entity_type' => $draft->getEntityTypeId(),
      'entity_id' => (string) $draft->id(),
      'data' => AutoSaveManager::toStorableArray($draft),
      'langcode' => $draft->language()->getId(),
      'is_default_translation' => !($draft instanceof TranslatableInterface) || $draft->isDefaultTranslation(),
      'label' => (string) $draft->label(),
      'data_hash' => 'legacy',
      'client_id' => NULL,
      'owner' => 1,
      'updated' => 1700000000,
    ]);
    return $key;
  }

  private const string LOCKED_COMPONENT_UUID = '0b6f2c1e-5a4d-4c3b-9e2f-1a7d8c6b5e4f';

  private const string FREE_COMPONENT_UUID = '7c9e4a2b-1d3f-4e5a-8b6c-2f0a9d8e7c6b';

  /**
   * Creates a published page that holds one component instance.
   */
  private function createLivePageWithComponent(string $title, string $component_instance_uuid): Page {
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $component = Component::load('js.hero') ?? Component::load('js.' . self::createLiveCodeComponent()->id());
    self::assertInstanceOf(Component::class, $component);
    $page = Page::create([
      'title' => $title,
      'status' => TRUE,
      'components' => [
        [
          'uuid' => $component_instance_uuid,
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $page->save();
    return $page;
  }

  private function legacyMigrator(): LegacyAutoSaveMigrator {
    $migrator = $this->container->get(LegacyAutoSaveMigrator::class);
    self::assertInstanceOf(LegacyAutoSaveMigrator::class, $migrator);
    return $migrator;
  }

  /**
   * Records what is logged on the Canvas channel from now on.
   */
  private function recordCanvasLog(): TestLogger {
    $logger = new TestLogger();
    $this->container->get(LoggerChannelFactoryInterface::class)
      ->get('canvas')
      ->addLogger($logger);
    return $logger;
  }

  /**
   * The 1.x rows the migration logged as dropped, with the reason of each.
   *
   * @return list<array{string, array<string, mixed>}>
   *   One message and its context per warning, in the order they were
   *   logged. The message names the reason; `@key` in the context is the
   *   1.x key.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::drop()
   */
  private static function loggedLegacyDrops(TestLogger $logger): array {
    $drops = [];
    foreach ($logger->recordsByLevel[RfcLogLevel::WARNING] ?? [] as $record) {
      if (\str_starts_with($record['message'], 'Canvas dropped the 1.x auto-save draft ')) {
        $drops[] = [$record['message'], $record['context']];
      }
    }
    return $drops;
  }

  /**
   * Asserts the migration logged one dropped 1.x row, with its reason.
   *
   * @param string $expected_reason
   *   The message text after '…draft @key during the update: '.
   * @param array<string, mixed> $expected_context
   *   The expected placeholder values besides `@key`.
   */
  private static function assertLegacyDropLogged(TestLogger $logger, string $key, string $expected_reason, array $expected_context = []): void {
    $drops = self::loggedLegacyDrops($logger);
    self::assertCount(1, $drops, 'Exactly one drop is logged.');
    [$message, $context] = $drops[0];
    self::assertStringStartsWith('Canvas dropped the 1.x auto-save draft @key during the update: ', $message);
    self::assertSame($expected_reason, \substr($message, \strlen('Canvas dropped the 1.x auto-save draft @key during the update: ')));
    $expected = ['@key' => $key] + $expected_context;
    self::assertSame($expected, \array_intersect_key($context, $expected));
  }

  /**
   * A migrated 1.x draft of one translation keeps the sibling translations.
   *
   * 1.x rows hold a single translation; publishing Main must not drop the
   * others from Live.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyDraftKeepsSiblingTranslations(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();

    $draft = $this->freshCopy($entity);
    $draft->set('name', 'english draft');
    $key = $this->seedLegacyRow($draft);
    $this->legacyMigrator()->migrate($key);

    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $workspace->publish();

    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('english draft', $live->get('name')->value);
    self::assertTrue($live->hasTranslation('fr'), 'The French translation survives the publish.');
    self::assertSame('french live', $live->getTranslation('fr')->get('name')->value);
  }

  /**
   * A migrated 1.x draft of a non-default translation keeps the default.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyNonDefaultTranslationDraftKeepsDefaultLanguage(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();

    $fr = $this->freshCopy($entity)->getTranslation('fr');
    $fr->set('name', 'french draft');
    $key = $this->seedLegacyRow($fr);
    $this->legacyMigrator()->migrate($key);

    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity->getTranslation('fr'))->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('en', $staged->getUntranslated()->language()->getId(), 'The staged revision keeps English as its default language.');
    self::assertSame('english live', $staged->getUntranslated()->get('name')->value);
    self::assertSame('french draft', $staged->getTranslation('fr')->get('name')->value);
  }

  /**
   * A migrated 1.x draft keeps its editor and edit time.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::importLegacyArray()
   */
  public function testLegacyDraftKeepsEditorAndEditTime(): void {
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $editor = $this->createUser(['access content']);
    self::assertInstanceOf(User::class, $editor);
    $page = Page::create(['title' => 'Live title', 'status' => TRUE, 'components' => []]);
    $page->save();
    $draft = $this->freshCopy($page);
    $draft->set('title', 'Draft title');
    $key = $this->seedLegacyRow($draft, ['owner' => (int) $editor->id()]);
    $logger = $this->recordCanvasLog();

    $this->legacyMigrator()->migrate($key);

    $list = $this->autoSaveManager()->getAllAutoSaveList(FALSE, FALSE);
    $staged_key = AutoSaveWorkspace::ID . ':' . $key;
    self::assertArrayHasKey($staged_key, $list);
    self::assertSame((int) $editor->id(), $list[$staged_key]['owner']);
    self::assertSame(1700000000, $list[$staged_key]['updated']);
    self::assertSame([], self::loggedLegacyDrops($logger), 'A migrated row is not logged as dropped.');
  }

  /**
   * A 1.x draft the workspace rejects is kept as a readable fallback row.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyDraftOfUnstorableEntityBecomesFallbackRow(): void {
    // entity_test is neither revisionable nor publishable.
    $entity = EntityTest::create(['name' => 'live']);
    $entity->save();
    $draft = $this->freshCopy($entity);
    $draft->set('name', 'legacy draft');
    $key = $this->seedLegacyRow($draft, ['client_id' => 'client-a']);

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    $row = $this->container->get(AutoSaveFallbackStore::class)->getDraft(AutoSaveWorkspace::ID, AutoSaveFallbackStore::targetKey($entity));
    self::assertNotNull($row);
    self::assertSame('client-a', $row['client_id']);
    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity);
    self::assertFalse($staged->isEmpty());
    self::assertInstanceOf(EntityTest::class, $staged->entity);
    self::assertSame('legacy draft', $staged->entity->get('name')->value);
  }

  /**
   * A 1.x config draft is moved into the staging workspace.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyConfigDraftIsReadableAfterMigration(): void {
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
    $draft = clone $component;
    $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
    $key = $this->seedLegacyRow($draft);

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    $staged = $this->autoSaveManager()->getAutoSaveEntity($component);
    self::assertFalse($staged->isEmpty());
    self::assertInstanceOf(JavaScriptComponent::class, $staged->entity);
    self::assertSame('console.log("draft")', $staged->entity->get('js')['original']);
    self::assertArrayHasKey(AutoSaveWorkspace::ID . ':' . $key, $this->autoSaveManager()->getAllAutoSaveList(FALSE, FALSE));
  }

  /**
   * The post-update migrates every row, in batches.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  public function testLegacyPostUpdateMigratesAllRowsInBatches(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    for ($i = 0; $i < 26; $i++) {
      $entity = EntityTestMulRevPub::create(['name' => "live $i", 'status' => TRUE]);
      $entity->save();
      $draft = $this->freshCopy($entity);
      $draft->set('name', "draft $i");
      $this->seedLegacyRow($draft);
    }

    $sandbox = [];
    $passes = 0;
    do {
      \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
      $passes++;
    } while (($sandbox['#finished'] ?? 0) < 1 && $passes < 5);

    self::assertSame(2, $passes, '26 rows take two batches of up to 25.');
    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    self::assertCount(26, $this->autoSaveManager()->getAllAutoSaveList(FALSE, FALSE));
  }

  /**
   * Violation rows of a dropped 1.x draft are removed with it.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyDraftOfDeletedEntityDropsItsViolations(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $draft = $this->freshCopy($entity);
    $entity->delete();
    // Seeded after the delete, as a 1.x site leaves them; the delete hook
    // would otherwise purge them.
    $key = $this->seedLegacyRow($draft);
    // Bare 1.x key: the post-update re-keys the rows after the last migration.
    $violations = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $violations->set($key, new ConstraintViolationList());
    $logger = $this->recordCanvasLog();

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    self::assertSame([], $violations->getAll(), 'No violation row outlives its draft.');
    self::assertLegacyDropLogged($logger, $key, 'its entity no longer exists.');
  }

  /**
   * A 1.x row the migration cannot read is dropped and logged.
   *
   * Covers a malformed row, a row whose entity type no longer exists, and a
   * key that has no row at all, which is not logged.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyUnreadableRowIsDropped(): void {
    $store = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE);
    // No `data`: nothing to rebuild a draft from.
    $key = 'entity_test_mulrevpub:1:en';
    $store->set($key, ['entity_type' => 'entity_test_mulrevpub', 'entity_id' => '1']);
    $logger = $this->recordCanvasLog();

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $store->getAll());
    self::assertLegacyDropLogged($logger, $key, 'the row is malformed.');

    // The key has no row now, so there is no draft to drop.
    $this->legacyMigrator()->migrate($key);
    self::assertCount(1, self::loggedLegacyDrops($logger), 'A key without a row is not logged as dropped.');

    // A row of an entity type the site no longer has.
    $key = 'canvas_gone:1:en';
    $store->set($key, ['entity_type' => 'canvas_gone', 'entity_id' => '1', 'data' => []]);
    $logger = $this->recordCanvasLog();

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $store->getAll());
    self::assertLegacyDropLogged($logger, $key, 'its entity type no longer exists.');
  }

  /**
   * A 1.x row for an entity already staged in Main keeps the staged draft.
   *
   * The staged draft's violation row survives too; the 1.x row's is dropped
   * with the row, before the post-update re-keys it onto the same key.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::hasWorkspaceStaging()
   */
  public function testLegacyRowDoesNotOverwriteStagedDraft(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $new = clone $entity;
    $new->set('name', 'new draft');
    $this->autoSaveManager()->saveEntity($new);
    $this->autoSaveManager()->saveEntityFormViolations($new, new ConstraintViolationList());

    $old = $this->freshCopy($entity);
    $old->set('name', 'old draft');
    $key = $this->seedLegacyRow($old);
    $violations = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $violations->set($key, new ConstraintViolationList());
    $logger = $this->recordCanvasLog();
    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('new draft', $staged->get('name')->value);
    self::assertSame([AutoSaveWorkspace::ID . ':' . $key], \array_keys($violations->getAll()), 'Only the staged draft keeps a violation row.');
    self::assertLegacyDropLogged($logger, $key, 'its entity already has a draft in the Main workspace.');
  }

  /**
   * Two translations' 1.x drafts with violation rows are both staged.
   *
   * The post-update re-keys the violation rows only after the last row is
   * migrated. Re-keyed earlier, the second translation's row would read as a
   * draft already staged in Main and be dropped.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::hasWorkspaceStaging()
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   */
  public function testLegacySiblingTranslationDraftsWithViolationsAreBothStaged(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();

    $violations = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $keys = [];
    foreach (['en' => 'english draft', 'fr' => 'french draft'] as $langcode => $name) {
      $draft = $this->freshCopy($entity)->getTranslation($langcode);
      $draft->set('name', $name);
      $keys[$langcode] = $this->seedLegacyRow($draft);
      $violations->set($keys[$langcode], new ConstraintViolationList());
    }

    // The seeded drafts were set on the statically cached entity; the migration
    // must load Live, not those in-memory changes.
    $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->resetCache();

    $sandbox = [];
    do {
      \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
    } while (($sandbox['#finished'] ?? 0) < 1);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('english draft', $staged->getTranslation('en')->get('name')->value);
    self::assertSame('french draft', $staged->getTranslation('fr')->get('name')->value);
    $expected = \array_map(static fn (string $key): string => AutoSaveWorkspace::ID . ':' . $key, \array_values($keys));
    \sort($expected);
    $actual = \array_keys($violations->getAll());
    \sort($actual);
    self::assertSame($expected, $actual, 'Both violation rows are re-keyed under the Main workspace.');

    // A second run, for example after a failed updb, leaves the keys alone.
    $sandbox = [];
    \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
    $actual = \array_keys($violations->getAll());
    \sort($actual);
    self::assertSame($expected, $actual, 'Re-running the post-update does not prefix the keys again.');
  }

  /**
   * A 1.x row locked by a core workspace is staged into that workspace.
   *
   * The entity cannot also be staged in Main, so the 1.x draft joins the
   * workspace that holds the lock, replacing its edits, and the update
   * migrates the other rows.
   *
   * @see canvas_post_update_0031_migrate_auto_save_to_workspace()
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyRowLockedInAnotherWorkspaceDoesNotStopTheBatch(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $locked = $this->createLivePageWithComponent('locked live', self::LOCKED_COMPONENT_UUID);
    $free = $this->createLivePageWithComponent('free live', self::FREE_COMPONENT_UUID);
    $manager = $this->autoSaveManager();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($locked, $manager): void {
      $draft = clone $locked;
      $draft->set('title', 'campaign draft');
      $manager->saveEntity($draft);
    });
    $key_value = $this->container->get(KeyValueFactoryInterface::class);
    $violations = $key_value->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $keys = [];
    foreach ([$locked, $free] as $entity) {
      $draft = $this->freshCopy($entity);
      $draft->set('title', 'legacy draft');
      $keys[$entity->id()] = $this->seedLegacyRow($draft);
      $violations->set($keys[$entity->id()], new ConstraintViolationList());
    }
    // 1.x keyed component instance form violations by the bare UUID.
    $component_violations = $key_value->get(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE);
    $component_violations->set(self::LOCKED_COMPONENT_UUID, new ConstraintViolationList());
    $component_violations->set(self::FREE_COMPONENT_UUID, new ConstraintViolationList());

    $sandbox = [];
    \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
    self::assertSame(1, $sandbox['#finished']);

    self::assertSame([], $key_value->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    // The unlocked row is staged in Main, its violation row under Main.
    $staged_free = $manager->getAutoSaveEntity($free)->entity;
    self::assertInstanceOf(Page::class, $staged_free);
    self::assertSame('legacy draft', $staged_free->get('title')->value, 'The unlocked row is staged.');
    self::assertTrue($violations->has(AutoSaveWorkspace::ID . ':' . $keys[$free->id()]));
    // The locked row is staged in the workspace that holds the lock, so the
    // 1.x values replace that workspace's edits; its violation row is
    // re-keyed there, not under Main.
    self::assertNull($violations->get($keys[$locked->id()]), 'No violation row keeps its bare key.');
    self::assertTrue($violations->has('campaign:' . $keys[$locked->id()]));
    self::assertFalse($violations->has(AutoSaveWorkspace::ID . ':' . $keys[$locked->id()]));
    // The component instance violation rows follow their drafts.
    self::assertSame(
      ['campaign:' . self::LOCKED_COMPONENT_UUID, AutoSaveWorkspace::ID . ':' . self::FREE_COMPONENT_UUID],
      \array_keys($component_violations->getAll()),
    );
    $staged_locked = NULL;
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($locked, $manager, &$staged_locked): void {
      $staged_locked = $manager->getAutoSaveEntity($locked)->entity;
    });
    self::assertInstanceOf(Page::class, $staged_locked);
    self::assertSame('legacy draft', $staged_locked->get('title')->value, 'The locked row is staged into its owning workspace.');
    self::assertNull($manager->getAutoSaveEntity($locked)->entity, 'The locked row is not staged in Main.');
  }

  /**
   * A 1.x row locked by another provider's workspace is dropped and logged.
   *
   * Canvas can only edit in core-workspace staging, so the row cannot be
   * staged into a workspace of another provider, such as a sync tool's
   * hidden workspace. The update migrates the other rows and logs the loss.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::migrate()
   */
  public function testLegacyRowLockedByForeignProviderWorkspaceIsDropped(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    $this->enableModules(['canvas_test_workspace_provider']);
    $logger = $this->recordCanvasLog();
    Workspace::create(['id' => 'foreign', 'label' => 'Foreign', 'provider' => 'canvas_test_foreign'])->save();
    $locked = $this->createLivePageWithComponent('locked live', self::LOCKED_COMPONENT_UUID);
    $free = $this->createLivePageWithComponent('free live', self::FREE_COMPONENT_UUID);
    $manager = $this->autoSaveManager();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('foreign', static function () use ($locked, $manager): void {
      $draft = clone $locked;
      $draft->set('title', 'foreign draft');
      $manager->saveEntity($draft);
    });
    $key_value = $this->container->get(KeyValueFactoryInterface::class);
    $violations = $key_value->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $keys = [];
    foreach ([$locked, $free] as $entity) {
      $draft = $this->freshCopy($entity);
      $draft->set('title', 'legacy draft');
      $keys[$entity->id()] = $this->seedLegacyRow($draft);
      $violations->set($keys[$entity->id()], new ConstraintViolationList());
    }
    // 1.x keyed component instance form violations by the bare UUID.
    $component_violations = $key_value->get(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE);
    $component_violations->set(self::LOCKED_COMPONENT_UUID, new ConstraintViolationList());
    $component_violations->set(self::FREE_COMPONENT_UUID, new ConstraintViolationList());

    $sandbox = [];
    \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
    self::assertSame(1, $sandbox['#finished']);

    self::assertSame([], $key_value->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll(), 'The dropped row does not stop the migration.');
    $staged_free = $manager->getAutoSaveEntity($free)->entity;
    self::assertInstanceOf(Page::class, $staged_free);
    self::assertSame('legacy draft', $staged_free->get('title')->value, 'The unlocked row is staged.');
    self::assertNull($violations->get($keys[$locked->id()]), 'The locked row is dropped with its violation row.');
    self::assertFalse($violations->has(AutoSaveWorkspace::ID . ':' . $keys[$locked->id()]));
    self::assertFalse($violations->has('foreign:' . $keys[$locked->id()]));
    // The dropped draft's component instance violation row is dropped too.
    self::assertSame(
      [AutoSaveWorkspace::ID . ':' . self::FREE_COMPONENT_UUID],
      \array_keys($component_violations->getAll()),
    );
    // The other workspace's revision is untouched.
    self::assertSame(1, $this->trackedRevisionCount(Page::ENTITY_TYPE_ID, (string) $locked->id(), 'foreign'));
    self::assertLegacyDropLogged(
      $logger,
      $keys[$locked->id()],
      'its entity is tracked in the @workspace workspace (provider @provider), which Canvas cannot stage into.',
      ['@workspace' => 'foreign', '@provider' => 'canvas_test_foreign'],
    );
  }

  /**
   * A partial run re-keys each violation row once and keeps newer rows.
   *
   * A failed `updb` can leave keys already prefixed, keys written by editors
   * in other workspaces, and keys that exist bare and prefixed.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::rekeyViolation()
   */
  public function testLegacyPartialRunRekeysEachViolationRowOnce(): void {
    \Drupal::moduleHandler()->loadInclude('canvas', 'php', 'canvas.post_update');
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $key_value = $this->container->get(KeyValueFactoryInterface::class);
    $violations = $key_value->get(AutoSaveManager::FORM_VIOLATIONS_STORE);
    $component_violations = $key_value->get(AutoSaveManager::COMPONENT_INSTANCE_FORM_VIOLATIONS_STORE);
    $main = AutoSaveWorkspace::ID . ':';

    $bare = new ConstraintViolationList();
    $already = new ConstraintViolationList();
    $already->add(new ConstraintViolation('already', NULL, [], NULL, 'name', 'already'));
    $newer = new ConstraintViolationList();
    $newer->add(new ConstraintViolation('newer', NULL, [], NULL, 'name', 'newer'));
    $stale = new ConstraintViolationList();
    $other = new ConstraintViolationList();
    $violations->set('entity_test_mulrevpub:1:en', $bare);
    $violations->set($main . 'entity_test_mulrevpub:2:en', $already);
    $violations->set('entity_test_mulrevpub:3:en', $stale);
    $violations->set($main . 'entity_test_mulrevpub:3:en', $newer);
    $violations->set('campaign:entity_test_mulrevpub:4:en', $other);

    $component_uuid = '22222222-2222-4222-8222-222222222222';
    $component_violations->set($component_uuid, $bare);
    $component_violations->set('campaign:' . $component_uuid, $other);

    $sandbox = [];
    \canvas_post_update_0031_migrate_auto_save_to_workspace($sandbox);
    self::assertSame(1, $sandbox['#finished']);

    self::assertFalse($violations->has('entity_test_mulrevpub:1:en'));
    self::assertSame($bare, $violations->get($main . 'entity_test_mulrevpub:1:en'));
    self::assertSame($already, $violations->get($main . 'entity_test_mulrevpub:2:en'));
    // The newer prefixed row wins over the stale bare row.
    self::assertFalse($violations->has('entity_test_mulrevpub:3:en'));
    self::assertSame($newer, $violations->get($main . 'entity_test_mulrevpub:3:en'));
    // A row of another workspace keeps its prefix.
    self::assertSame($other, $violations->get('campaign:entity_test_mulrevpub:4:en'));
    self::assertFalse($violations->has($main . 'campaign:entity_test_mulrevpub:4:en'));
    self::assertFalse($violations->has($main . $main . 'entity_test_mulrevpub:2:en'));

    self::assertFalse($component_violations->has($component_uuid));
    self::assertSame($bare, $component_violations->get($main . $component_uuid));
    self::assertSame($other, $component_violations->get('campaign:' . $component_uuid));
    self::assertFalse($component_violations->has($main . 'campaign:' . $component_uuid));
  }

  /**
   * A legacy row adding a translation keeps the stored translations.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::resolveTarget()
   */
  public function testLegacyDraftAddingTranslationKeepsLiveTranslations(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    ConfigurableLanguage::createFromLangcode('de')->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('de', ['name' => 'german live']);
    $entity->save();

    $fr = $this->freshCopy($entity)->addTranslation('fr', ['name' => 'french draft', 'status' => TRUE]);
    $key = $this->seedLegacyRow($fr);
    // Clear the cached entity, which has the added translation, so the
    // migrator loads it from storage without it.
    $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->resetCache();
    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE)->getAll());
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $workspace->publish();

    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('en', $live->getUntranslated()->language()->getId());
    self::assertSame('english live', $live->getUntranslated()->get('name')->value);
    self::assertSame('german live', $live->getTranslation('de')->get('name')->value);
    self::assertSame('french draft', $live->getTranslation('fr')->get('name')->value);
  }

  /**
   * A legacy row adding a translation is staged next to a sibling draft.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::hasWorkspaceStaging()
   */
  public function testLegacyDraftAddingTranslationIsNotDroppedBySiblingDraft(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->save();

    $en = $this->freshCopy($entity);
    $en->set('name', 'english draft');
    $en_key = $this->seedLegacyRow($en);
    $fr = $this->freshCopy($entity)->addTranslation('fr', ['name' => 'french draft', 'status' => TRUE]);
    $fr_key = $this->seedLegacyRow($fr);
    // Clear the cached entity, which has the added translation, so the
    // migrator loads it from storage without it.
    $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->resetCache();
    $this->legacyMigrator()->migrate($en_key);
    $this->legacyMigrator()->migrate($fr_key);

    $staged = $this->autoSaveManager()->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(EntityTestMulRevPub::class, $staged);
    self::assertSame('english draft', $staged->get('name')->value);
    self::assertTrue($staged->hasTranslation('fr'));
    self::assertSame('french draft', $staged->getTranslation('fr')->get('name')->value);
  }

  /**
   * A legacy row adding a translation the entity cannot have is dropped.
   *
   * The language can be gone from the site, or the entity can be language
   * neutral. Both are logged with the same reason.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\LegacyAutoSaveMigrator::resolveTarget()
   */
  public function testLegacyDraftAddingImpossibleTranslationIsDropped(): void {
    $store = $this->container->get(KeyValueFactoryInterface::class)->get(AutoSaveManager::AUTO_SAVE_STORE);
    $french = ConfigurableLanguage::createFromLangcode('fr');
    $french->save();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->save();

    $fr = $this->freshCopy($entity)->addTranslation('fr', ['name' => 'french draft', 'status' => TRUE]);
    $key = $this->seedLegacyRow($fr);
    $french->delete();
    // Clear the cached entity, which has the French translation.
    $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->resetCache();
    $logger = $this->recordCanvasLog();
    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $store->getAll());
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()));
    self::assertLegacyDropLogged($logger, $key, 'its entity cannot have a translation in the language of the draft.');

    // The stored entity is language neutral, so it cannot be translated.
    $entity = EntityTestMulRevPub::create(['name' => 'neutral live', 'status' => TRUE, 'langcode' => LanguageInterface::LANGCODE_NOT_SPECIFIED]);
    $entity->save();
    // The row is a French draft.
    $key = $this->seedLegacyRow($this->freshCopy($entity), ['langcode' => 'fr']);
    $logger = $this->recordCanvasLog();

    $this->legacyMigrator()->migrate($key);

    self::assertSame([], $store->getAll());
    self::assertSame(0, $this->trackedRevisionCount('entity_test_mulrevpub', (string) $entity->id()));
    self::assertLegacyDropLogged($logger, $key, 'its entity cannot have a translation in the language of the draft.');
  }

  /**
   * Makes every publish refuse, after Canvas has staged its config drafts.
   *
   * Canvas's pre-publish listener runs at -100; this one runs after it, so a
   * refusal here has config already written to Live to roll back.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::getSubscribedEvents()
   */
  private function refuseEveryPublish(): void {
    $this->container->get(EventDispatcherInterface::class)->addListener(WorkspacePrePublishEvent::class, static function (WorkspacePrePublishEvent $event): void {
      $event->stopPublishing();
      $event->setPublishingStoppedReason('Refused by the test.');
    }, -200);
  }

  /**
   * ROLLBACK: a publish refused from Live leaves the session on Live.
   *
   * Expected to pass. A failure means CanvasWorkspacePublisher leaves the
   * session on the workspace it tried to publish.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testRefusedPublishFromLiveRestoresLive(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $this->stageContentDraft('campaign');
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    self::assertFalse($workspace_manager->hasActiveWorkspace());
    $this->refuseEveryPublish();

    try {
      $this->canvasPublisher()->publish('campaign');
      self::fail('The refused publish must throw.');
    }
    catch (WorkspacePublishException) {
    }

    self::assertFalse($workspace_manager->hasActiveWorkspace(), 'The session is back on Live.');
    self::assertNotNull(Workspace::load('campaign'), 'The refused workspace survives.');
  }

  /**
   * ROLLBACK: a publish refused from another workspace restores that one.
   *
   * Expected to pass. A failure means the session is left on the workspace the
   * publish named, or on Live.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testRefusedPublishFromOtherWorkspaceRestoresIt(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'summer', 'label' => 'Summer'])->save();
    $this->stageContentDraft('campaign');
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $this->refuseEveryPublish();
    $publisher = $this->canvasPublisher();

    $workspace_manager->executeInWorkspace('summer', static function () use ($publisher, $workspace_manager): void {
      try {
        $publisher->publish('campaign');
        self::fail('The refused publish must throw.');
      }
      catch (WorkspacePublishException) {
      }
      self::assertSame('summer', $workspace_manager->getActiveWorkspace()?->id(), 'The session is back on the workspace it started on.');
    });
  }

  /**
   * ROLLBACK: a refused publish rolls back config already written to Live.
   *
   * Expected to pass. A failure means the transaction in
   * CanvasWorkspacePublisher does not cover the config the pre-publish
   * listener applied.
   *
   * The assertion reads the config table, not the config factory: kernel tests
   * use a memory cache for config, which a database rollback does not reach.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testRefusedPublishRollsBackStagedConfig(): void {
    $component_key = $this->stageValidConfigDraft();
    $this->stageContentDraft(AutoSaveWorkspace::ID);
    $this->refuseEveryPublish();

    try {
      $this->canvasPublisher()->publish(AutoSaveWorkspace::ID);
      self::fail('The refused publish must throw.');
    }
    catch (WorkspacePublishException) {
    }

    $statement = $this->container->get(Connection::class)->select('config', 'c')->fields('c', ['data'])->condition('name', 'canvas.js_component.hero')->execute();
    self::assertNotNull($statement);
    $row = $statement->fetchField();
    self::assertIsString($row);
    self::assertSame('console.log("live")', \unserialize($row)['js']['original'], 'Live config is untouched in the database.');
    // The fallback store is database-backed in this test, so the rollback
    // returns the draft the pre-publish listener had deleted.
    // @see ::register()
    self::assertNotNull($this->container->get(AutoSaveFallbackStore::class)->getDraft(AutoSaveWorkspace::ID, $component_key), 'The config draft is back in the fallback store.');
  }

  /**
   * ROLLBACK: publishing a named workspace from elsewhere keeps the session.
   *
   * Expected to pass. The session started on another workspace and stays
   * there; the published workspace is kept.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testPublishNamedWorkspaceFromElsewhereKeepsSession(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    Workspace::create(['id' => 'summer', 'label' => 'Summer'])->save();
    $entity = $this->stageContentDraft('campaign');
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $publisher = $this->canvasPublisher();

    $published = $workspace_manager->executeInWorkspace('summer', static function () use ($publisher, $workspace_manager): int {
      $count = $publisher->publish('campaign');
      self::assertSame('summer', $workspace_manager->getActiveWorkspace()?->id(), 'The session stays on the workspace it started on.');
      return $count;
    });

    self::assertSame(1, $published);
    self::assertNotNull(Workspace::load('campaign'), 'The published workspace is kept.');
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('campaign draft', $live->get('name')->value);
  }

  /**
   * CONCERN: the published count is the number of pending entries.
   *
   * CanvasWorkspacePublisher counts getAllAutoSaveList() entries before it
   * publishes, not the revisions core promotes. The test stages a content
   * draft with a translation and a config draft, and compares the count with
   * what reaches Live. It passes if the two agree and fails, showing the
   * difference, if they do not.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testPublishedCountMatchesWhatReachesLive(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $manager = $this->autoSaveManager();
    $entity = EntityTestMulRevPub::create(['name' => 'english live', 'status' => TRUE]);
    $entity->addTranslation('fr', ['name' => 'french live']);
    $entity->save();
    $en_draft = clone $entity;
    $en_draft->set('name', 'english draft');
    $manager->saveEntity($en_draft);
    $fr_draft = (clone $manager->getEntityForLayoutEditing($entity))->getTranslation('fr');
    $fr_draft->set('name', 'french draft');
    $manager->saveEntity($fr_draft);
    $this->stageValidConfigDraft();
    $pending = \count($manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

    $published = $this->canvasPublisher()->publish(AutoSaveWorkspace::ID);

    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    $live = $storage->loadUnchanged((string) $entity->id());
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    $reached_live = 0;
    $reached_live += $live->get('name')->value === 'english draft' ? 1 : 0;
    $reached_live += $live->getTranslation('fr')->get('name')->value === 'french draft' ? 1 : 0;
    $component = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $component);
    $reached_live += $component->get('js')['original'] === 'console.log("draft")' ? 1 : 0;
    self::assertSame($pending, $published, 'The count equals the pending entries.');
    self::assertSame($published, $reached_live, 'The count equals the changes that reached Live.');
  }

  /**
   * ACCESS: a user without `publish` access to the workspace is refused.
   *
   * The user may update every item, so only the workspace check refuses them.
   * Then a user who may also publish the workspace publishes.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   */
  public function testPublishRefusesUserWithoutPublishAccess(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $id = (string) $entity->id();
    $draft = clone $entity;
    $draft->set('name', 'staged draft');
    $this->autoSaveManager()->saveEntity($draft);
    $component_key = $this->stageValidConfigDraft();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub');
    /** @var \Drupal\workspaces\WorkspaceManagerInterface $workspace_manager */
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    self::assertFalse($workspace_manager->hasActiveWorkspace());
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);

    $item_editor = $this->createUser(['view any workspace', 'administer entity_test content', JavaScriptComponent::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $item_editor);
    self::assertFalse($workspace->access('publish', $item_editor));
    $this->setCurrentUser($item_editor);
    try {
      $this->canvasPublisher()->publish(AutoSaveWorkspace::ID);
      self::fail('Publishing without publish access must throw.');
    }
    catch (WorkspaceAccessException $e) {
      self::assertSame('You do not have permission to publish the "' . AutoSaveWorkspace::ID . '" workspace.', $e->getMessage());
    }
    self::assertFalse($workspace_manager->hasActiveWorkspace(), 'The session is not switched.');
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id), 'The draft is still staged.');
    $this->assertConfigDraftNotPublished($component_key);

    // Item update access comes from the content and code component
    // permissions, not the workspace ones.
    $publisher_user = $this->createUser(['view any workspace', 'edit any workspace', 'administer entity_test content', JavaScriptComponent::ADMIN_PERMISSION]);
    self::assertInstanceOf(User::class, $publisher_user);
    $this->setCurrentUser($publisher_user);
    self::assertSame(2, $this->canvasPublisher()->publish(AutoSaveWorkspace::ID));
    $live = $storage->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('staged draft', $live->get('name')->value);
  }

  /**
   * ACCESS: `publish` access to the workspace doesn't grant item access.
   *
   * The pre-publish subscriber still refuses an item the user may not update.
   *
   * @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPrePublish()
   */
  public function testPublishChecksItemAccess(): void {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $id = (string) $entity->id();
    $draft = clone $entity;
    $draft->set('name', 'staged draft');
    $this->autoSaveManager()->saveEntity($draft);

    // May publish the workspace, but lacks 'administer entity_test content'.
    $editor = $this->createUser(['view any workspace', 'edit any workspace']);
    self::assertInstanceOf(User::class, $editor);
    $this->setCurrentUser($editor);
    try {
      $this->canvasPublisher()->publish(AutoSaveWorkspace::ID);
      self::fail('Publishing a draft the current user may not update must throw.');
    }
    catch (WorkspacePublishValidationException $e) {
      $violation_sets = $e->getViolationSets();
      self::assertCount(1, $violation_sets);
      $violation = $violation_sets[0]->get(0);
      self::assertSame('You do not have permission to update staged draft.', (string) $violation->getMessage());
      self::assertSame(AutoSaveManager::getAutoSaveKey($entity), $violation->getPropertyPath());
    }
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage('entity_test_mulrevpub')->loadUnchanged($id);
    self::assertInstanceOf(EntityTestMulRevPub::class, $live);
    self::assertSame('live', $live->get('name')->value, 'Live is untouched.');
    self::assertSame(1, $this->trackedRevisionCount('entity_test_mulrevpub', $id), 'The draft is still staged.');
  }

  private function canvasPublisher(): CanvasWorkspacePublisher {
    $publisher = $this->container->get(CanvasWorkspacePublisher::class);
    self::assertInstanceOf(CanvasWorkspacePublisher::class, $publisher);
    return $publisher;
  }

  /**
   * Stages a name change on a new entity in a workspace.
   */
  private function stageContentDraft(string $workspace_id): EntityTestMulRevPub {
    $entity = EntityTestMulRevPub::create(['name' => 'live', 'status' => TRUE]);
    $entity->save();
    $manager = $this->autoSaveManager();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace($workspace_id, static function () use ($entity, $manager): void {
      $draft = clone $entity;
      $draft->set('name', 'campaign draft');
      $manager->saveEntity($draft);
    });
    return $entity;
  }

  /**
   * The IDs of the draft markers one workspace holds.
   *
   * @return list<string>
   */
  private function markerIds(string $workspace_id): array {
    $ids = $this->container->get(EntityTypeManagerInterface::class)->getStorage(AutoSaveDraftMarker::ENTITY_TYPE_ID)
      ->getQuery()
      ->accessCheck(FALSE)
      ->condition('draft_workspace', $workspace_id)
      ->execute();
    return \array_values(\array_map('strval', $ids));
  }

  /**
   * A config draft gets one tracked marker, saved once and never again.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager::ensure()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::appendWorkspaceTrackedEntities()
   */
  public function testConfigDraftGetsOneTrackedMarker(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    // A concurrent first auto-save inserts the marker between this request's
    // check and its insert; the unique key refuses the second marker.
    $this->rivalMarker = TRUE;
    $key = $this->stageValidConfigDraft('campaign');
    $marker_ids = $this->markerIds('campaign');
    self::assertCount(1, $marker_ids);
    $marker = $this->container->get(EntityTypeManagerInterface::class)->getStorage(AutoSaveDraftMarker::ENTITY_TYPE_ID)->load($marker_ids[0]);
    self::assertInstanceOf(AutoSaveDraftMarker::class, $marker);
    // Validated inside its workspace: core's EntityWorkspaceConflict constraint
    // refuses a tracked entity from anywhere else.
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($marker): void {
      self::assertEntityIsValid($marker);
    });
    self::assertSame('campaign', $marker->getWorkspaceId());
    self::assertSame($key, $marker->getTargetKey());
    self::assertSame('Hero', $marker->label(), 'The label is the draft\'s, read from the fallback row.');
    self::assertFalse($marker->isPublished(), 'Unpublished, so core made one default revision instead of two.');
    self::assertSame(1, $this->trackedRevisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0], 'campaign'), 'Core tracks the marker in the workspace.');
    self::assertSame(1, $this->revisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]));
    // Viewing a marker is viewing its workspace; nothing else is allowed
    // without `administer workspaces`.
    $viewer = $this->createUser(['view any workspace']);
    $outsider = $this->createUser([]);
    $administrator = $this->createUser(['administer workspaces']);
    self::assertInstanceOf(User::class, $viewer);
    self::assertInstanceOf(User::class, $outsider);
    self::assertInstanceOf(User::class, $administrator);
    self::assertTrue($marker->access('view', $viewer));
    self::assertFalse($marker->access('view', $outsider));
    self::assertFalse($marker->access('update', $viewer));
    self::assertFalse($marker->access('delete', $viewer));
    self::assertTrue($marker->access('view', $administrator));
    self::assertTrue($marker->access('delete', $administrator));
    // Canvas lists the draft itself, never its marker.
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    self::assertSame(['campaign:' . $key], \array_keys($workspace_auto_save->getAllList('campaign')));
    $workspace = Workspace::load('campaign');
    self::assertInstanceOf(Workspace::class, $workspace);
    self::assertSame(1, $this->container->get(WorkspaceNormalizer::class)->normalize($workspace, NULL)['pendingChangesCount']);

    // A second auto-save touches only the fallback row.
    $manager = $this->autoSaveManager();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($manager): void {
      $live = JavaScriptComponent::load('hero');
      self::assertInstanceOf(JavaScriptComponent::class, $live);
      $draft = clone $live;
      $draft->set('js', ['original' => 'console.log("draft 2")', 'compiled' => 'console.log("draft 2")']);
      $manager->saveEntity($draft);
    });
    self::assertSame($marker_ids, $this->markerIds('campaign'));
    self::assertSame(1, $this->revisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]), 'No revision churn.');
    self::assertSame(1, $this->trackedRevisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0], 'campaign'));

    // Doctor compares the fallback store with the markers: one each.
    $doctor = $this->container->get(Doctor::class);
    $check = static fn (): array => $doctor->runSystemCheck(HealthCheck::AutoSaveDraftMarkers);
    $result = $check();
    self::assertSame('healthy', $result['status']);
    self::assertSame(1, $result['total']);
    self::assertSame([], $result['problems']);
    // A marker whose draft is gone.
    $store = $this->container->get(AutoSaveFallbackStore::class);
    $row = $store->getDraft('campaign', $key);
    self::assertNotNull($row);
    $store->deleteTarget('campaign', $key);
    $result = $check();
    self::assertSame('risk', $result['status']);
    self::assertSame(['campaign:' . $key], $result['details']['orphaned']);
    self::assertSame(0, $result['total']);
    // A draft whose marker is gone.
    $store->drafts('campaign')->set($key, $row);
    $markers = $this->container->get(AutoSaveDraftMarkerManager::class);
    $markers->delete('campaign', $key);
    $result = $check();
    self::assertSame('risk', $result['status']);
    self::assertSame(['campaign:' . $key], $result['details']['missing']);
    self::assertSame([], $result['details']['orphaned']);
    // The marker table allows one marker per draft, so a second cannot exist.
    $marker_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(AutoSaveDraftMarker::ENTITY_TYPE_ID);
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', function () use ($live): void {
      $this->container->get(AutoSaveDraftMarkerManager::class)->ensure('campaign', $live, 1);
    });
    self::assertCount(1, $this->markerIds('campaign'), 'ensure() does not create a second marker.');
    try {
      $marker_storage->create([
        'draft_workspace' => 'campaign',
        'target_key' => $key,
        'target_entity_type_id' => 'js_component',
        'target_entity_id' => 'hero',
        'status' => FALSE,
      ])->save();
      self::fail('A second marker for one draft must be refused.');
    }
    catch (EntityStorageException) {
    }
    self::assertCount(1, $this->markerIds('campaign'));
    self::assertSame([], $check()['details']['missing']);
  }

  /**
   * A rejected content draft has a placeholder revision, so no marker.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::claimEntityForWorkspace()
   */
  public function testRejectedContentDraftGetsNoMarker(): void {
    $entity = EntityTest::create(['name' => 'live']);
    $entity->save();
    $draft = clone $entity;
    $draft->set('name', 'unstorable draft');
    $this->autoSaveManager()->saveEntity($draft);
    $row = $this->container->get(AutoSaveFallbackStore::class)->getDraft(AutoSaveWorkspace::ID, AutoSaveFallbackStore::targetKey($entity));
    self::assertNotNull($row);
    self::assertArrayHasKey(AutoSaveFallbackStore::STORAGE_ERROR_KEY, $row);
    self::assertSame([], $this->markerIds(AutoSaveWorkspace::ID));
  }

  /**
   * Discarding a config draft deletes its marker.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::deleteEntity()
   */
  public function testDiscardingConfigDraftDeletesItsMarker(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $key = $this->stageValidConfigDraft('campaign');
    $marker_ids = $this->markerIds('campaign');
    self::assertCount(1, $marker_ids);
    $manager = $this->autoSaveManager();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($manager): void {
      $live = JavaScriptComponent::load('hero');
      self::assertInstanceOf(JavaScriptComponent::class, $live);
      $manager->delete($live);
    });
    self::assertNull($this->container->get(AutoSaveFallbackStore::class)->getDraft('campaign', $key));
    self::assertSame([], $this->markerIds('campaign'));
    self::assertSame(0, $this->trackedRevisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0], 'campaign'));
    self::assertSame(0, $this->revisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]));
  }

  /**
   * A publish promotes the marker, then post-publish cleanup deletes it.
   *
   * A workspace with config drafts publishes only through
   * CanvasWorkspacePublisher's transaction; a bare core publish is refused.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::onPostPublish()
   */
  public function testCorePublishDeletesMarkers(): void {
    $this->stageValidConfigDraft();
    $marker_ids = $this->markerIds(AutoSaveWorkspace::ID);
    self::assertCount(1, $marker_ids);
    $workspace = Workspace::load(AutoSaveWorkspace::ID);
    self::assertNotNull($workspace);
    $this->publishInTransaction($workspace);
    $live = JavaScriptComponent::load('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    self::assertSame('console.log("draft")', $live->get('js')['original']);
    self::assertSame([], $this->markerIds(AutoSaveWorkspace::ID));
    self::assertSame(0, $this->revisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]));
    self::assertSame(0, $this->trackedRevisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]));
  }

  /**
   * Deleting a workspace deletes its markers with its fallback rows.
   *
   * @see \Drupal\canvas\Hook\WorkspaceAutoSaveRevisionHooks::workspaceDelete()
   */
  public function testDeletingWorkspaceDeletesMarkers(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $this->stageValidConfigDraft('campaign');
    $marker_ids = $this->markerIds('campaign');
    self::assertCount(1, $marker_ids);
    // Core purges a deleted workspace's revisions in batches, the first one at
    // once; an empty batch defers it all, as for a workspace with more
    // revisions than a batch, so Canvas must delete the marker itself.
    $this->setSetting('entity_update_batch_size', 0);
    // Another workspace is active during the delete, as it can be in the UI.
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('other', static function (): void {
      Workspace::load('campaign')?->delete();
    });
    self::assertSame([], $this->markerIds('campaign'));
    self::assertSame(0, $this->revisionCount(AutoSaveDraftMarker::ENTITY_TYPE_ID, $marker_ids[0]));
    self::assertSame([], $this->container->get(AutoSaveFallbackStore::class)->getAllDrafts('campaign'));
  }

}
