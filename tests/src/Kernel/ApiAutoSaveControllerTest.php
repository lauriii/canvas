<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\canvas\Controller\ConflictResolutionOutcomeEnum;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\StagedConfigUpdate;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Plugin\Validation\Constraint\AutoSaveEntityConflictConstraint;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\Workspace\WorkspaceConflictException;
use Drupal\canvas\Workspace\WorkspaceEntityLockedException;
use Drupal\Core\Access\CsrfRequestHeaderAccessCheck;
use Drupal\Core\Access\CsrfTokenGenerator;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\RevisionableStorageInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Session\SessionConfigurationInterface;
use Drupal\Core\State\StateInterface;
use Drupal\Core\Url;
use Drupal\image\ImageStyleInterface;
use Drupal\KernelTests\KernelTestBase;
use Drupal\node\Entity\Node;
use Drupal\node\NodeInterface;
use Drupal\Tests\block\Traits\BlockCreationTrait;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Kernel\Traits\VfsPublicStreamUrlTrait;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveManagerTestTrait;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\content_moderation\Traits\ContentModerationTestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use Drupal\user\UserInterface;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManager;
use Drupal\workspaces\WorkspaceManagerInterface;
use Drupal\workspaces\WorkspaceTrackerInterface;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/**
 * Tests Drupal\canvas\Controller\ApiAutoSaveController.
 *
 * @todo Refactor this to start using CanvasKernelTestBase and stop using CanvasTestSetup in https://www.drupal.org/project/canvas/issues/3531679
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiAutoSaveController::class)]
#[Group('canvas')]
#[Group('#slow')]
final class ApiAutoSaveControllerTest extends KernelTestBase {

  use AutoSaveManagerTestTrait;
  use AutoSaveRequestTestTrait;
  use ContentModerationTestTrait;
  use ConstraintViolationsTestTrait;
  use UserCreationTrait;
  use OpenApiSpecTrait;
  use BlockCreationTrait;
  use RequestTrait;
  use CanvasFieldCreationTrait;
  use CanvasFieldTrait;
  use VfsPublicStreamUrlTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'path_alias',
    'path',
    'test_user_config',
    'canvas_force_publish_error',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    // @todo Refactor this away in https://www.drupal.org/project/canvas/issues/3531679
    (new CanvasTestSetup())->setup();
  }

  public function testApiAutoSaveControllerGet(): void {
    $this->installConfig(['test_user_config']);
    $permissions = [
      Page::EDIT_PERMISSION,
      // We need access to page regions even for seeing there are changes.
      PageRegion::ADMIN_PERMISSION,
    ];
    $anonAccountContent = Node::create([
      'type' => 'article',
      'title' => 'Anon, empty',
    ]);
    $anonAccountContent->save();
    \assert($anonAccountContent instanceof NodeInterface);
    // Change content, not the label: revision bookkeeping fields are excluded
    // from the hash.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
    $anonAccountContent->setSticky(TRUE);
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $autoSave->saveEntity($anonAccountContent);

    [$account1, $avatarUrl] = $this->setUserWithPictureField($permissions);
    self::assertInstanceOf(AccountInterface::class, $account1);
    self::assertInstanceOf(UserInterface::class, $account1);

    $account2 = $this->createUser($permissions);
    self::assertInstanceOf(AccountInterface::class, $account2);
    $this->setCurrentUser($account1);

    // Update the page title.
    $new_title = $this->getRandomGenerator()->sentences(10);
    $account1content = Node::load(1);
    \assert($account1content instanceof NodeInterface);
    $account1content->setTitle($new_title);
    $autoSave->saveEntity($account1content);
    // Save a draft of the page region.
    $region = PageRegion::createFromBlockLayout('stark')['stark.highlighted']->enable();
    $region->save();
    $regionData = [
      'layout' => [
        [
          "nodeType" => "component",
          "slots" => [],
          "type" => "block.page_title_block@" . Component::load('block.page_title_block')?->getActiveVersion(),
          "uuid" => "c3f3c22c-c22e-4bb6-ad16-635f069148e4",
        ],
      ],
      'model' => [
        "c3f3c22c-c22e-4bb6-ad16-635f069148e4" => [
          "label" => "Page title",
          "label_display" => "0",
          "provider" => "core",
        ],
      ],
    ];
    $region = $region->forAutoSaveData($regionData, validate: TRUE);
    $autoSave->saveEntity($region);
    // Empty data.
    $account2content = Node::load(2);
    \assert($account2content instanceof NodeInterface);
    // Change content, not the label: revision bookkeeping fields are excluded
    // from the hash.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
    $account2content->setSticky(TRUE);
    $this->setCurrentUser($account2);
    $autoSave->saveEntity($account2content);
    $code_component = JavaScriptComponent::create(
      [
        'machineName' => 'test_code',
        'name' => 'Test',
        'status' => TRUE,
        'props' => [
          'text' => [
            'type' => 'string',
            'title' => 'Title',
            'examples' => ['Press', 'Submit now'],
          ],
        ],
        'slots' => [
          'test_slot' => [
            'title' => 'test',
            'description' => 'Title',
            'examples' => [
              'Test 1',
              'Test 2',
            ],
          ],
        ],
        'js' => [
          'original' => 'console.log("Test")',
          'compiled' => 'console.log("Test")',
        ],
        'css' => [
          'original' => '.test { display: none; }',
          'compiled' => '.test{display:none;}',
        ],
        'dataDependencies' => [],
      ]
    );
    $this->assertSame(SAVED_NEW, $code_component->save());
    $code_component->set('props', $code_component->get('props') + ['yeah' => 'this is not valid, but not validated either']);
    $autoSave->saveEntity($code_component);
    $library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    \assert($library instanceof AssetLibrary);
    $library->set('css', $library->get('css') + ['yeah' => 'this is not validated either']);
    $autoSave->saveEntity($library);

    $staged_set_homepage = StagedConfigUpdate::create([
      'id' => 'canvas_set_homepage',
      'label' => 'Update the front page',
      'target' => 'system.site',
      'actions' => [
        [
          'name' => 'simpleConfigUpdate',
          'input' => ['page.front' => '/home'],
        ],
      ],
    ]);
    $staged_set_homepage->save();

    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    self::assertContains(AutoSaveManager::CACHE_TAG, $response->getCacheableMetadata()->getCacheTags());
    self::assertCount(0, \array_diff($account1->getCacheTags(), $response->getCacheableMetadata()->getCacheTags()));
    self::assertCount(0, \array_diff($account1->getCacheContexts(), $response->getCacheableMetadata()->getCacheContexts()));
    self::assertContains('config:user.settings', $response->getCacheableMetadata()->getCacheTags());
    $response_body = \json_decode((string) $response->getContent(), TRUE);
    $this->assertArrayHasKey('data', $response_body);
    $content = $response_body['data'];
    // Keys are workspace-prefixed; with no active workspace that's Main.
    $prefix = AutoSaveWorkspace::ID . ':';
    $anonContentIdentifier = $prefix . \sprintf('node:%d:en', $anonAccountContent->id());
    self::assertEquals([
      $prefix . 'asset_library:global',
      $prefix . 'js_component:test_code',
      $prefix . 'node:1:en',
      $prefix . 'node:2:en',
      $anonContentIdentifier,
      $prefix . 'page_region:stark.highlighted',
      $prefix . 'staged_config_update:canvas_set_homepage',
    ], \array_keys($content));
    // We don't assert the exact value of these because of clock-drift during
    // the test, asserting their presence is enough.
    \assert(\is_array($content[$prefix . 'node:1:en']));
    \assert(\is_array($content[$prefix . 'node:2:en']));
    \assert(\is_array($content[$prefix . 'page_region:stark.highlighted']));
    \assert(\is_array($content[$anonContentIdentifier]));
    \assert(\is_array($content[$prefix . 'js_component:test_code']));
    \assert(\is_array($content[$prefix . 'staged_config_update:canvas_set_homepage']));
    \assert(\is_array($content[$prefix . 'asset_library:global']));
    self::assertArrayHasKey('updated', $content[$prefix . 'node:1:en']);
    self::assertArrayHasKey('updated', $content[$prefix . 'node:2:en']);
    self::assertArrayHasKey('updated', $content[$anonContentIdentifier]);
    self::assertArrayHasKey('updated', $content[$prefix . 'page_region:stark.highlighted']);
    self::assertArrayHasKey('updated', $content[$prefix . 'js_component:test_code']);
    self::assertArrayHasKey('updated', $content[$prefix . 'staged_config_update:canvas_set_homepage']);
    self::assertArrayHasKey('updated', $content[$prefix . 'asset_library:global']);
    $imageStyle = \Drupal::entityTypeManager()->getStorage('image_style')->load(ApiAutoSaveController::AVATAR_IMAGE_STYLE);
    self::assertInstanceOf(ImageStyleInterface::class, $imageStyle);
    // Smoke test this is of the expected format.
    self::assertStringContainsString(\sprintf('/styles/%s/public/image-2.jpg', ApiAutoSaveController::AVATAR_IMAGE_STYLE), $avatarUrl);
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $account1content->getEntityTypeId(),
      'entity_id' => $account1content->id(),
      'owner' => [
        'id' => $account1->id(),
        'name' => $account1->getDisplayName(),
        'avatar' => $avatarUrl,
        'uri' => $account1->toUrl()->toString(),
      ],
      'label' => $new_title,
    ], \array_diff_key($content[$prefix . 'node:1:en'], \array_flip(['updated', 'data_hash'])));
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $account2content->getEntityTypeId(),
      'entity_id' => $account2content->id(),
      'owner' => [
        'id' => $account2->id(),
        'name' => $account2->getDisplayName(),
        'avatar' => NULL,
        'uri' => $account2->toUrl()->toString(),
      ],
      'label' => $account2content->label(),
    ], \array_diff_key($content[$prefix . 'node:2:en'], \array_flip(['updated', 'data_hash'])));
    $anonAccount = User::load(0);
    self::assertInstanceOf(AccountInterface::class, $anonAccount);
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $anonAccountContent->getEntityTypeId(),
      'entity_id' => $anonAccountContent->id(),
      // This should not leak the anonymous user implementation details -
      // AutoSaveTempSTore uses a random hash that is stored in the session as
      // the owner ID for anonymous users.
      // @see \Drupal\canvas\AutoSave\AutoSaveTempStoreFactory::get
      'owner' => [
        'id' => 0,
        'name' => $anonAccount->getDisplayName(),
        'avatar' => NULL,
        'uri' => $anonAccount->toUrl()->toString(),
      ],
      'label' => $anonAccountContent->label(),
    ], \array_diff_key($content[$anonContentIdentifier], \array_flip(['updated', 'data_hash'])));
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $region->getEntityTypeId(),
      'entity_id' => $region->id(),
      'owner' => [
        'id' => $account1->id(),
        'name' => $account1->getDisplayName(),
        'avatar' => $avatarUrl,
        'uri' => $account1->toUrl()->toString(),
      ],
      'label' => 'Highlighted region',
    ], \array_diff_key($content[$prefix . 'page_region:stark.highlighted'], \array_flip(['updated', 'data_hash'])));
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $code_component->getEntityTypeId(),
      'entity_id' => $code_component->id(),
      'owner' => [
        'id' => $account2->id(),
        'name' => $account2->getDisplayName(),
        'avatar' => NULL,
        'uri' => $account2->toUrl()->toString(),
      ],
      'label' => $code_component->label(),
    ], \array_diff_key($content[$prefix . 'js_component:test_code'], \array_flip(['updated', 'data_hash'])));
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $staged_set_homepage->getEntityTypeId(),
      'entity_id' => $staged_set_homepage->id(),
      'owner' => [
        'id' => $account2->id(),
        'name' => $account2->getDisplayName(),
        'avatar' => NULL,
        'uri' => $account2->toUrl()->toString(),
      ],
      'label' => $staged_set_homepage->label(),
    ], \array_diff_key($content[$prefix . 'staged_config_update:canvas_set_homepage'], \array_flip(['updated', 'data_hash'])));
    self::assertEquals([
      'langcode' => 'en',
      'entity_type' => $library->getEntityTypeId(),
      'entity_id' => $library->id(),
      'owner' => [
        'id' => $account2->id(),
        'name' => $account2->getDisplayName(),
        'avatar' => NULL,
        'uri' => $account2->toUrl()->toString(),
      ],
      'label' => $library->label(),
    ], \array_diff_key($content[$prefix . 'asset_library:global'], \array_flip(['updated', 'data_hash'])));
    $this->assertDataCompliesWithApiSpecification($content, 'AutoSaveCollection');
  }

  public function testApiAutoSaveControllerGetConflictDetection(): void {
    // @todo Remove the use of 'canvas_dev_cd' flag in https://git.drupalcode.org/project/canvas/-/work_items/3591732
    $this->enableModules(['canvas_dev_cd']);
    $this->installConfig(['test_user_config']);
    $permissions = [
      Page::EDIT_PERMISSION,
      // We need access to page regions even for seeing there are changes.
      PageRegion::ADMIN_PERMISSION,
    ];

    $account = $this->createUser($permissions);
    self::assertInstanceOf(AccountInterface::class, $account);
    $this->setCurrentUser($account);

    $page = Page::create([
      'title' => self::NEW_PAGE_TITLE,
      'status' => FALSE,
      'owner' => $account->id(),
    ]);
    self::assertSame([], self::violationsToArray($page->validate()));
    $page->save();
    $page2 = Page::create([
      'title' => self::NEW_PAGE_TITLE,
      'status' => FALSE,
      'owner' => $account->id(),
    ]);
    self::assertSame([], self::violationsToArray($page2->validate()));
    $page2->save();

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $auto_save */
    $auto_save = $this->container->get(AutoSaveManager::class);
    $page->set('title', 'Test title, please ignore');
    $auto_save->saveEntity($page);

    // Validate that the endpoint response works as expected without conflict detected.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    self::assertContains(AutoSaveManager::CACHE_TAG, $response->getCacheableMetadata()->getCacheTags());
    self::assertCount(0, \array_diff($account->getCacheTags(), $response->getCacheableMetadata()->getCacheTags()));
    self::assertCount(0, \array_diff($account->getCacheContexts(), $response->getCacheableMetadata()->getCacheContexts()));
    self::assertContains('config:user.settings', $response->getCacheableMetadata()->getCacheTags());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(1, $response_content['data']);
    $this->assertDataCompliesWithApiSpecification($response_content['data'], 'AutoSaveCollection');
    $pageContentIdentifier = AutoSaveManager::getAutoSaveKey($page);

    // Validate that conflict changes are not leaking into the endpoint response.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertArrayNotHasKey('errors', $response_content);
    self::assertArrayNotHasKey('conflict', $response_content['data'][$pageContentIdentifier], 'The "conflict" property should only be added for Page entities with detected resolvable conflicts.');
    self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY, $response_content['data'][$pageContentIdentifier], \sprintf('The "%s" property should be stripped before returning the response.', AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY));

    // Create a conflict - entity that has auto-save entry is updated outside of the Canvas UI.
    $page->set('title', 'Conflicting title change, first time');
    $page->setNewRevision();
    $page->save();

    // Make auto-save/pending call, conflict should be detected.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    self::assertContains(AutoSaveManager::CACHE_TAG, $response->getCacheableMetadata()->getCacheTags());
    self::assertCount(0, \array_diff($account->getCacheTags(), $response->getCacheableMetadata()->getCacheTags()));
    self::assertCount(0, \array_diff($account->getCacheContexts(), $response->getCacheableMetadata()->getCacheContexts()));
    self::assertContains('config:user.settings', $response->getCacheableMetadata()->getCacheTags());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(1, $response_content['data']);
    $this->assertDataCompliesWithApiSpecification($response_content['data'], 'AutoSaveCollection');
    $this->assertArrayHasKey('errors', $response_content);
    self::assertCount(1, $response_content['errors']);
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][0], 'Error');
    self::assertSame(ErrorCodesEnum::ItemEntityUpdatedExternally->value, $response_content['errors'][0]['code']);
    self::assertSame(ErrorCodesEnum::ItemEntityUpdatedExternally->getMessage(), $response_content['errors'][0]['detail']);
    self::assertSame(['pointer' => $pageContentIdentifier], $response_content['errors'][0]['source']);

    // Validate conflict property is added to the entity with conflict.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertArrayNotHasKey(AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY, $response_content['data'][$pageContentIdentifier], \sprintf('The "%s" property should be stripped before returning the response.', AutoSaveManager::AUTO_SAVE_STORED_ENTITY_HASH_KEY));
    self::assertArrayNotHasKey('conflict', $response_content['data'][$pageContentIdentifier], 'The property "conflict" should be unset from the auto-save entry in the top-level "data" property of the response body.');
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta'], \sprintf('The "%s" property should be added to all `errors` items that are a result of conflict detection.', AutoSaveManager::AUTO_SAVE_CONFLICT_KEY));
    self::assertEquals($page->getLoadedRevisionId(), $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]);
    $page_first_conflict = $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY];

    // Repeated requests to auto-save/pending should result in HTTP 409 until
    // all the conflicts in the response are resolved.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);
    $this->assertArrayHasKey('data', $response_content);
    $this->assertArrayHasKey('errors', $response_content);
    self::assertCount(1, $response_content['errors']);
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][0], 'Error');
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta']);
    self::assertEquals($response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY], $page_first_conflict);

    // Resolve the conflict.
    $auto_save->resolveConflict($page, $page_first_conflict);

    // Create a second conflict for the same entity.
    // This will result in a new conflict ID.
    $page->set('title', 'Conflicting title change, second time');
    $page->setNewRevision();
    $page->save();

    // The response will still detect conflict and return HTTP 409 response.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    // Only the latest active conflict is detected, there cannot be 2 conflict
    // errors per same auto-save entity entry.
    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(1, $response_content['data']);
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    $this->assertArrayHasKey('errors', $response_content);

    // Validate conflict property is added to the relevant error.
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta']);
    self::assertCount(1, $response_content['errors']);
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][0], 'Error');

    // Validate it's a conflict based on latest $page revision.
    self::assertEquals($page->getLoadedRevisionId(), $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]);

    // Validate it's a new conflict with a new conflict id.
    self::assertNotEquals($response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY], $page_first_conflict);
    $page_second_conflict = $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY];

    // Save the second page entity in the auto-save.
    $page2->set('title', 'Page without a conflict in sight.');
    $auto_save->saveEntity($page2);

    // One auto-save entry with active conflict is enough to receive HTTP 409
    // response.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    // Validate there are two auto-save entries and one error.
    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(2, $response_content['data']);
    $this->assertArrayHasKey('errors', $response_content);
    self::assertCount(1, $response_content['errors']);
    $page2ContentIdentifier = AutoSaveManager::getAutoSaveKey($page2);

    // New page 2 entry without conflict.
    self::assertArrayHasKey($page2ContentIdentifier, $response_content['data']);
    self::assertNotEquals($response_content['errors'][0]['meta']['api_auto_save_key'], $page2ContentIdentifier);

    // Pre-existing page 1 entry with conflict.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertEquals($response_content['errors'][0]['meta']['api_auto_save_key'], $pageContentIdentifier);
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta']);
    self::assertEquals($response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY], $page_second_conflict);

    // Create a conflict for the second entry.
    $page2->set('title', 'Secondary entry conflict detected, please ignore.');
    $page2->setNewRevision();
    $page2->save();

    // Two entries with active conflicts - HTTP 409 response.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    // Validate there are two auto-save entries and two errors.
    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(2, $response_content['data']);
    $this->assertArrayHasKey('errors', $response_content);
    self::assertCount(2, $response_content['errors']);

    // Validate both errors match openapi spec.
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][0], 'Error');
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][1], 'Error');

    // Validate page 1 has error due to conflict.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertEquals($response_content['errors'][0]['meta']['api_auto_save_key'], $pageContentIdentifier);
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta']);
    self::assertEquals($page_second_conflict, $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]);

    // Validate page 2 has error due to conflict.
    self::assertArrayHasKey($page2ContentIdentifier, $response_content['data']);
    self::assertEquals($response_content['errors'][1]['meta']['api_auto_save_key'], $page2ContentIdentifier);
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][1]['meta']);
    self::assertEquals($page2->getLoadedRevisionId(), $response_content['errors'][1]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]);

    // Resolve conflict for Page 1.
    $auto_save->resolveConflict($page, $page_second_conflict);

    // One entry out of two with has active conflict - HTTP 409 response.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_CONFLICT, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    // Validate there are two entries and one conflict.
    $this->assertArrayHasKey('data', $response_content);
    $this->assertArrayHasKey('errors', $response_content);
    self::assertCount(2, $response_content['data']);
    self::assertCount(1, $response_content['errors']);

    // Validate that the page 1 entry has resolved conflict.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertArrayHasKey(AutoSaveManager::AUTO_SAVE_CONFLICT_KEY, $response_content['errors'][0]['meta']);
    self::assertNotEquals($response_content['errors'][0]['meta']['api_auto_save_key'], $pageContentIdentifier);
    self::assertEquals($page2->getLoadedRevisionId(), $response_content['errors'][0]['meta'][AutoSaveManager::AUTO_SAVE_CONFLICT_KEY]);

    // Validate that the page 2 entry still has active conflict.
    self::assertEquals($response_content['errors'][0]['meta']['api_auto_save_key'], $page2ContentIdentifier);

    // Resolve conflict for Page 2.
    $page2_conflict_id = $auto_save->getUnresolvedConflictForEntity($page2);
    \assert(!\is_null($page2_conflict_id));
    $auto_save->resolveConflict($page2, $page2_conflict_id);

    // Validate endpoint response returns 200 when all conflicts are resolved.
    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $response_content = \json_decode((string) $response->getContent(), TRUE);

    // Validate there are two auto-save entries.
    $this->assertArrayHasKey('data', $response_content);
    self::assertCount(2, $response_content['data']);
    $this->assertDataCompliesWithApiSpecification($response_content['data'], 'AutoSaveCollection');

    // Validate there are no errors.
    $this->assertArrayNotHasKey('errors', $response_content);

    // Validate that the both entries still have auto-save entries.
    self::assertArrayHasKey($pageContentIdentifier, $response_content['data']);
    self::assertArrayHasKey($page2ContentIdentifier, $response_content['data']);
  }

  public function testGetOmitsNotAccessibleEntities(): void {
    $permissions = [
      'create article content',
      Page::EDIT_PERMISSION,
    ];
    $article = Node::create([
      'type' => 'article',
      'title' => 'Anon, empty',
    ]);
    $article->save();
    \assert($article instanceof NodeInterface);
    // Change content, not the label: revision bookkeeping fields are excluded
    // from the hash.
    // @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
    $article->setSticky(TRUE);
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $autoSave->saveEntity($article);

    $page = Page::load(2);
    \assert($page instanceof Page);
    // Trigger a new hash.
    $page->set('title', 'New title');
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $autoSave->saveEntity($page);

    $code_component = JavaScriptComponent::create(
      [
        'machineName' => 'test_code',
        'name' => 'Test',
        'status' => TRUE,
        'props' => [
          'text' => [
            'type' => 'string',
            'title' => 'Title',
            'examples' => ['Press', 'Submit now'],
          ],
        ],
        'slots' => [
          'test_slot' => [
            'title' => 'test',
            'description' => 'Title',
            'examples' => [
              'Test 1',
              'Test 2',
            ],
          ],
        ],
        'js' => [
          'original' => 'console.log("Test")',
          'compiled' => 'console.log("Test")',
        ],
        'css' => [
          'original' => '.test { display: none; }',
          'compiled' => '.test{display:none;}',
        ],
        'dataDependencies' => [],
      ]
    );
    $this->assertSame(SAVED_NEW, $code_component->save());
    $code_component->set('props', $code_component->get('props') + ['yeah' => 'this is not valid, but not validated either']);
    $autoSave->saveEntity($code_component);

    // Save a draft of the page region.
    $region = PageRegion::createFromBlockLayout('stark')['stark.highlighted']->enable();
    $region->save();
    $regionData = [
      'layout' => [
        [
          "nodeType" => "component",
          "slots" => [],
          "type" => "block.page_title_block@" . Component::load('block.page_title_block')?->getActiveVersion(),
          "uuid" => "c3f3c22c-c22e-4bb6-ad16-635f069148e4",
        ],
      ],
      'model' => [
        "c3f3c22c-c22e-4bb6-ad16-635f069148e4" => [
          "label" => "Page title",
          "label_display" => "0",
          "provider" => "core",
        ],
      ],
    ];
    $region = $region->forAutoSaveData($regionData, validate: TRUE);
    $autoSave->saveEntity($region);

    $staged_set_homepage = StagedConfigUpdate::create([
      'id' => 'canvas_set_homepage',
      'label' => 'Update the front page',
      'target' => 'system.site',
      'actions' => [
        [
          'name' => 'simpleConfigUpdate',
          'input' => ['page.front' => '/home'],
        ],
      ],
    ]);
    $staged_set_homepage->save();

    $user = $this->createUser($permissions);
    \assert($user instanceof AccountInterface);
    $this->setCurrentUser($user);

    $request = Request::create(Url::fromRoute('canvas.api.auto-save.get')->toString());
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame([
      'canvas_page:2',
      'config:canvas.js_component.test_code',
      'node:4',
      'config:canvas.page_region.stark.highlighted',
      'config:system.site',
      'user:0',
      'config:user.settings',
      AutoSaveManager::CACHE_TAG,
      'http_response',
    ], $response->getCacheableMetadata()->getCacheTags());
    // The pending list varies by active workspace.
    self::assertSame(['workspace', 'user.permissions'], $response->getCacheableMetadata()->getCacheContexts());
    $response_body = \json_decode((string) $response->getContent(), TRUE);
    $this->assertArrayHasKey('data', $response_body);
    $content = $response_body['data'];
    $prefix = AutoSaveWorkspace::ID . ':';
    $anonContentIdentifier = $prefix . \sprintf('node:%d:en', $article->id());
    // Assert we get the keys of auto-save data that we can view (even if maybe
    // we aren't allowed to update).
    // We can view code components, contents and staged config updates
    // but not the page region entity.
    self::assertEquals([
      $prefix . 'canvas_page:2:en',
      $prefix . 'js_component:test_code',
      $anonContentIdentifier,
      $prefix . 'staged_config_update:canvas_set_homepage',
    ], \array_keys($content));
  }

  public static function providerCases(): iterable {
    yield 'unauthorized' => [FALSE, "The 'publish auto-saves' permission is required."];
    yield 'authorized' => [TRUE, NULL];
  }

  /**
   * Tests post.
   *
   * @legacy-covers ::post
   */
  #[DataProvider('providerCases')]
  public function testPost(bool $authorized, ?string $expected_403_message): void {
    $this->setUpImages();
    $this->assertSiteHomepage('/user/login');
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_validation']);
    $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
    $code_component_storage = $entity_type_manager->getStorage(JavaScriptComponent::ENTITY_TYPE_ID);
    $library_storage = $entity_type_manager->getStorage(AssetLibrary::ENTITY_TYPE_ID);
    $page_storage = $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID);
    $content_template_storage = $entity_type_manager->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = \Drupal::service(AutoSaveManager::class);
    $permissions = [
      PageRegion::ADMIN_PERMISSION,
      // @todo 'bypass node access' is a very powerful permission and could have
      //   side effects. Determine a way to give the user just the access they
      //   need in https://drupal.org/i/3535354.
      'bypass node access',
      Page::EDIT_PERMISSION,
      ContentTemplate::ADMIN_PERMISSION,
    ];
    if ($authorized) {
      $permissions[] = AutoSaveManager::PUBLISH_PERMISSION;
    }
    // Publish promotes staged revisions as-is, so attribution stays with
    // whoever staged the draft.
    $stager = $this->setUpCurrentUser(permissions: $permissions);
    if ($expected_403_message) {
      $this->expectException(AccessDeniedHttpException::class);
      $this->expectExceptionMessage($expected_403_message);
    }
    $this->assertNoAutoSaveData();

    $template_tree = [
      // A static marker so we can easily tell if we're rendering with Canvas.
      [
        'uuid' => 'e1f6fbca-e331-4506-9dba-5734194c1e59',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'component_version' => 'd34b93534777207a',
        'inputs' => [
          'heading' => 'Canvas is large and in charge!',
        ],
      ],
      // The node body, which needs to be using a entity field prop source
      // because all content templates require at least one entity field prop
      // source.
      [
        'uuid' => '6cf8297a-fc60-4019-be81-c336fd828c39',
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'component_version' => 'd34b93534777207a',
        'inputs' => [
          'heading' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
          ],
        ],
      ],
    ];
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => $template_tree,
      'status' => TRUE,
    ]);
    self::assertCount(0, $template->getTypedData()->validate());
    $template->save();
    $this->assertTrue($template->status());

    // Make an update so the auto-save manager will save the entity.
    $template_tree['0']['inputs']['heading'] = 'This is an updated text value';
    $template->setComponentTree($template_tree);
    self::assertCount(0, $template->getTypedData()->validate());
    $autoSave->saveEntity($template);
    self:self::assertInstanceOf(ContentTemplate::class, $autoSave->getAutoSaveEntity($template)->entity);

    $node1 = Node::create([
      'type' => 'article',
      'title' => self::NEW_NODE_TITLE,
      'status' => FALSE,
      'field_hero' => [
        'target_id' => $this->referencedImage->id(),
        'alt' => 'A man and a women high five each other in a creepy fashion after finding a use for an old toothbrush',
      ],
    ]);
    self::assertSame([], self::violationsToArray($node1->validate()));
    $node1_original_title = (string) $node1->getTitle();
    self::assertSame(SAVED_NEW, $node1->save());
    // The 'status' field is expected as `0` and not FALSE because the boolean
    // base field will return an integer value.
    $this->assertNodeValues($node1, [], [], ['title' => $node1_original_title, 'status' => '0']);

    $node2 = Node::create([
      'type' => 'article',
      'title' => 'Are leg-warmers due for a comeback? These young designers are betting on it',
    ]);
    self::assertSame(SAVED_NEW, $node2->save());
    $node2_original_title = (string) $node2->getTitle();
    // The 'status' field is expected as `1` and not TRUE because the boolean
    // base field will return an integer value.
    $this->assertNodeValues($node2, [], [], ['title' => $node2_original_title, 'status' => '1']);

    $code_component = JavaScriptComponent::create([
      'machineName' => 'test-component',
      'name' => 'Original JavaScriptComponent name',
      'status' => TRUE,
      'props' => [
        'text' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Press', 'Submit now'],
        ],
      ],
      'js' => [
        'original' => 'console.log("Test")',
        'compiled' => 'console.log("Test")',
      ],
      'css' => [
        'original' => '.test { display: none; }',
        'compiled' => '.test{display:none;}',
      ],
      'dataDependencies' => [],
    ]);
    $this->assertSame(SAVED_NEW, $code_component->save());

    $library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    \assert($library instanceof AssetLibrary);
    $originalGlobalLibraryName = $library->label();

    $validClientJson = $this->getValidClientJson($node1, FALSE);
    $page = Page::create([
      'title' => self::NEW_PAGE_TITLE,
      'status' => FALSE,
      'components' => [],
    ]);
    self::assertSame([], self::violationsToArray($page->validate()));
    $this->assertSame(SAVED_NEW, $page->save());
    $this->assertFalse($page->isPublished());
    // Trigger a new hash for auto-save.
    $page->set('title', 'The updated title.');
    $autoSave->saveEntity($page);

    $staged_set_homepage = StagedConfigUpdate::create([
      'id' => 'canvas_set_homepage',
      'label' => 'Update the front page',
      'target' => 'system.site',
      'actions' => [
        [
          'name' => 'simpleConfigUpdate',
          'input' => ['page.front' => '/home'],
        ],
      ],
    ]);
    $staged_set_homepage->save();

    unset($validClientJson['autoSaves']);
    $validClientJson += $this->getClientAutoSaves([$node1]);
    // Auto-save node 1.
    $response = $this->request(Request::create(Url::fromRoute('canvas.api.layout.post', [
      'entity_type' => 'node',
      'entity' => $node1->id(),
    ])->toString(), method: 'POST', server: [
      'CONTENT_TYPE' => 'application/json',
    ], content: (string) json_encode($validClientJson)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Auto-save node 2 with only the heading and an invalid prop.
    $node2->set('field_canvas_demo', [
      [
        'uuid' => self::TEST_HEADING_UUID,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => '8c01a2bdb897a810',
        'inputs' => [
          'style' => 'flared',
          'element' => 'h3',
          'text' => '',
        ],
      ],
      [
        'uuid' => 'af42c3b3-6d62-4ea8-ad07-670c7b9ccf75',
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => '8c01a2bdb897a810',
        'inputs' => [
          // Missing input for required `element` prop.
          'text' => 'Crumbling castle',
        ],
      ],
    ]);
    $node2->set('path', '/llama');
    $autoSave->saveEntity($node2);

    $code_component->set('name', 'New name');
    $code_component->set('props', [
      'mixed_up_prop' => [
        'type' => 'unknown',
        'title' => 'Title',
        'enum' => [
          'Press',
          'Click',
          'Submit',
        ],
        'examples' => ['Press', 'Submit now'],
      ],
    ]);
    $autoSave->saveEntity($code_component);

    $library->set('label', 'New label');
    $css = $library->get('css');
    $css['original'] = NULL;
    $library->set('css', $css);
    $autoSave->saveEntity($library);

    // The grouped per-item violation the publish emits for missing update
    // access.
    $access_error = static fn (EntityInterface $entity): array => [
      'detail' => \sprintf('You do not have permission to update %s.', (string) $entity->label()),
      'source' => [
        'pointer' => AutoSaveManager::getAutoSaveKey($entity),
      ],
      'meta' => [
        'entity_type' => $entity->getEntityTypeId(),
        'entity_id' => $entity->id(),
        'label' => $entity->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => AutoSaveManager::getAutoSaveKey($entity),
      ],
    ];
    // Node 2's draft has invalid component inputs, so every publish attempt
    // reports them until fixed. Empty string props are unset before publish so
    // 'required' applies.
    // @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList::unsetEmptyProps()
    $node2_errors = [
      [
        'detail' => 'The property text is required.',
        'source' => [
          'pointer' => 'model.' . self::TEST_HEADING_UUID . '.text',
        ],
        'meta' => [
          'entity_type' => 'node',
          'entity_id' => $node2->id(),
          // The label should not be updated if model validation failed.
          'label' => $node2_original_title,
          ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($node2),
        ],
      ],
      [
        'detail' => 'Does not have a value in the enumeration ["primary","secondary"]. The provided value is: "flared".',
        'source' => [
          'pointer' => 'model.' . self::TEST_HEADING_UUID . '.style',
        ],
        'meta' => [
          'entity_type' => 'node',
          'entity_id' => $node2->id(),
          // The label should not be updated if model validation failed.
          'label' => $node2_original_title,
          ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($node2),
        ],
      ],
      [
        'detail' => 'The property element is required.',
        'source' => [
          'pointer' => 'model.af42c3b3-6d62-4ea8-ad07-670c7b9ccf75.element',
        ],
        'meta' => [
          'entity_type' => 'node',
          'entity_id' => $node2->id(),
          // The label should not be updated if model validation failed.
          'label' => $node2_original_title,
          ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($node2),
        ],
      ],
    ];

    // Publish validates and access-checks everything pending; any failure
    // blocks it all. Missing update access on the code component, library
    // assets and staged config update, plus node 2's invalid draft, are
    // reported together, ordered by auto-save key.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertEquals([
      'errors' => [
        $access_error($library),
        $access_error($code_component),
        ...$node2_errors,
        $access_error($staged_set_homepage),
      ],
    ], self::decodeResponse($response));
    $this->assertSiteHomepage('/user/login');

    // Grant the missing update access.
    $this->setUpCurrentUser(permissions: [
      ...$permissions,
      AssetLibrary::ADMIN_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      'administer site configuration',
    ]);

    $response = $this->makePublishAllRequest();
    $json = json_decode((string) $response->getContent(), TRUE);
    self::assertEquals(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    $errors[] = [
      'detail' => 'This value should not be null.',
      'source' => [
        'pointer' => 'css.original',
      ],
      'meta' => [
        'entity_type' => AssetLibrary::ENTITY_TYPE_ID,
        'entity_id' => $library->id(),
        // The label should not be updated if model validation failed.
        'label' => $library->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($library),
      ],
    ];
    $errors[] = [
      'detail' => "In component canvas:test-component:\nUnable to find class/interface \"unknown\" specified in the prop \"mixed_up_prop\" for the component \"canvas:test-component\".",
      'source' => [
        'pointer' => '',
      ],
      'meta' => [
        'entity_type' => JavaScriptComponent::ENTITY_TYPE_ID,
        'entity_id' => $code_component->id(),
        // The label should not be updated if model validation failed.
        'label' => $code_component->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($code_component),
      ],
    ];
    $errors[] = [
      'detail' => "'enum' is an unknown key because props.mixed_up_prop.type is unknown (see config schema type canvas.json_schema.prop.*||canvas.json_schema.prop_shape.*).",
      'source' => [
        'pointer' => 'props.mixed_up_prop',
      ],
      'meta' => [
        'entity_type' => JavaScriptComponent::ENTITY_TYPE_ID,
        'entity_id' => $code_component->id(),
        // The label should not be updated if model validation failed.
        'label' => $code_component->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($code_component),
      ],
    ];
    $errors[] = [
      'detail' => 'The value you selected is not a valid choice.',
      'source' => [
        'pointer' => 'props.mixed_up_prop.type',
      ],
      'meta' => [
        'entity_type' => JavaScriptComponent::ENTITY_TYPE_ID,
        'entity_id' => $code_component->id(),
        // The label should not be updated if model validation failed.
        'label' => $code_component->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($code_component),
      ],
    ];
    $errors = [...$errors, ...$node2_errors];

    self::assertEquals($errors, $json['errors']);
    // Ensure none of the entities are updated if one is invalid.
    $this->assertNodeValues($node1, [], [], ['title' => $node1_original_title, 'status' => '0']);
    $this->assertNodeValues($node2, [], [], ['title' => $node2_original_title, 'status' => '1']);
    $this->assertNotNull($code_component->id());
    $this->assertEquals('Original JavaScriptComponent name', $code_component_storage->loadUnchanged($code_component->id())?->label());
    $this->assertNotNull($library->id());
    $this->assertEquals($originalGlobalLibraryName, $library_storage->loadUnchanged($library->id())?->label());
    $this->assertNotNull($page->id());
    $this->assertSame(self::NEW_PAGE_TITLE, $page_storage->loadUnchanged($page->id())?->label());
    $saved_template = $content_template_storage->loadUnchanged($template->id());
    \assert($saved_template instanceof ContentTemplate);
    $this->assertTrue($saved_template->status());
    $this->assertSiteHomepage('/user/login');

    // Fix the errors.
    $validClientJson['model'][self::TEST_HEADING_UUID]['resolved']['style'] = 'primary';
    $validClientJson['model']['af42c3b3-6d62-4ea8-ad07-670c7b9ccf75']['resolved']['element'] = 'h3';
    // Auto-save node 2 with only the heading.
    unset($validClientJson['model'][self::TEST_IMAGE_UUID]);
    unset($validClientJson['layout'][0]['components'][1]);
    unset($validClientJson['autoSaves']);
    $validClientJson += $this->getClientAutoSaves([$node2]);
    $response = $this->request(Request::create(Url::fromRoute('canvas.api.layout.post', [
      'entity_type' => 'node',
      'entity' => $node2->id(),
    ])->toString(), method: 'POST', server: [
      'CONTENT_TYPE' => 'application/json',
    ], content: (string) json_encode($validClientJson)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $code_component->set('name', 'New new JavaScriptComponent name');
    $code_component->set('props', [
      'text' => [
        'type' => 'string',
        'title' => 'Title',
        'examples' => ['Press', 'Submit now'],
      ],
    ]);
    $autoSave->saveEntity($code_component);
    $library->set('label', 'New new AssetLibrary label');
    $css['original'] = '';
    $library->set('css', $css);
    $autoSave->saveEntity($library);

    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $node1_auto_save_key = AutoSaveManager::getAutoSaveKey($node1);
    self::assertArrayHasKey($node1_auto_save_key, $auto_save_data);
    self::assertArrayHasKey(AutoSaveManager::getAutoSaveKey($template), $auto_save_data);
    $auto_save_count = \count($auto_save_data);

    // With every draft valid, one publish promotes everything pending.
    $response = $this->makePublishAllRequest();
    $json = json_decode((string) $response->getContent(), TRUE);
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    self::assertEquals(['message' => \sprintf('Successfully published %d items.', $auto_save_count)], $json);

    // Staged revisions go live verbatim. Node 1's draft is unpublished (the
    // form left the checkbox unchecked), so it stays unpublished; drafts no
    // longer auto-publish.
    $this->assertNodeValues(
      $node1,
      [
        'sdc.canvas_test_sdc.heading',
        'sdc.canvas_test_sdc.image',
        'block.system_branding_block',
      ],
      $this->getValidConvertedInputs(FALSE),
      [
        'title' => 'The updated title.',
        'status' => '0',
      ]
    );
    $this->assertSiteHomepage('/home');

    $this->assertNodeValues(
      $node2,
      [
        'sdc.canvas_test_sdc.heading',
        'block.system_branding_block',
      ],
      \array_intersect_key($this->getValidConvertedInputs(), \array_flip([self::TEST_HEADING_UUID, self::TEST_BLOCK])),
      [
        'title' => 'The updated title.',
        'status' => '1',
      ]
    );

    // Cache tag invalidations require event subscribers to reach instantiated
    // services. But this kernel test instantiated storages disconnected from
    // the container. So: re-retrieve the storages completely anew.
    $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
    $code_component_storage = $entity_type_manager->getStorage(JavaScriptComponent::ENTITY_TYPE_ID);
    $library_storage = $entity_type_manager->getStorage(AssetLibrary::ENTITY_TYPE_ID);
    $page_storage = $entity_type_manager->getStorage(Page::ENTITY_TYPE_ID);
    $content_template_storage = $entity_type_manager->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    // Same for the auto-save manager: a stale workspace manager would turn
    // staged saves into Live saves.
    $autoSave = $this->container->get(AutoSaveManager::class);

    $this->assertNotNull($page->id());
    $page = $page_storage->loadUnchanged($page->id());
    \assert($page instanceof Page);
    // Created unpublished, never changed: the staged status goes live as-is.
    $this->assertFalse($page->isPublished());
    $this->assertSame('The updated title.', $page->label());
    // The published revision is the staged one, still attributed to whoever
    // staged it.
    $this->assertSame($page->getRevisionUserId(), $stager->id());

    // The `path` field is computed (aliases are persisted as `path_alias`
    // entities), but the auto-saved alias must still be published.
    $node2_reloaded = $entity_type_manager->getStorage('node')->loadUnchanged((string) $node2->id());
    \assert($node2_reloaded instanceof Node);
    $this->assertSame('/llama', $node2_reloaded->get('path')->first()?->getValue()['alias']);

    $this->assertNotNull($template->id());
    $template = $content_template_storage->loadUnchanged($template->id());
    \assert($template instanceof ContentTemplate);
    $this->assertTrue($template->status());

    $this->assertNotNull($code_component->id());
    $this->assertSame('New new JavaScriptComponent name', $code_component_storage->loadUnchanged($code_component->id())?->label());
    $this->assertNotNull($library->id());
    $this->assertSame('New new AssetLibrary label', $library_storage->loadUnchanged($library->id())?->label());

    // Ensure that after the nodes have been published their auto-save data is
    // removed.
    $this->assertNoAutoSaveData();

    // Now save both nodes with the same titles and expect to fail. To avoid
    // affecting other tests the validator will only be applied to if the title
    // contains the string 'unique!'.
    // @see \Drupal\canvas_test_validation\Plugin\Validation\Constraint\UniqueTitleConstraintValidator
    $node1->set('title', 'I am not unique!');
    $autoSave->saveEntity($node1);
    $node2->set('title', 'I am not unique!');
    // Remove the invalid prop set above.
    $node2->set('field_canvas_demo', []);
    $autoSave->saveEntity($node2);
    $response = $this->makePublishAllRequest();
    $decoded = self::decodeResponse($response);
    // Validation runs inside the workspace, so each draft sees the other's
    // staged title and both report the collision up front.
    $this->assertSame(
      [
        'errors' => [
          [
            'detail' => 'A content item with Title <em class="placeholder">I am not unique!</em> already exists.',
            'source' => [
              'pointer' => 'title',
            ],
            'meta' => [
              'entity_type' => 'node',
              'entity_id' => $node1->id(),
              'label' => 'I am not unique!',
              ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($node1),
            ],
          ],
          [
            'detail' => 'A content item with Title <em class="placeholder">I am not unique!</em> already exists.',
            'source' => [
              'pointer' => 'title',
            ],
            'meta' => [
              'entity_type' => 'node',
              'entity_id' => $node2->id(),
              'label' => 'I am not unique!',
              ApiAutoSaveController::AUTO_SAVE_KEY => $autoSave->getAutoSaveKey($node2),
            ],
          ],
        ],
      ],
      $decoded,
    );

    // All should be good now.
    $autoSave->saveEntity($node1->set('title', 'I am unique!'));
    $autoSave->saveEntity($node2->set('title', 'I am different!'));
    $response = $this->makePublishAllRequest();
    $this->assertSame(['message' => 'Successfully published 2 items.'], self::decodeResponse($response));

    // A draft storage refuses lands in the fallback store with the rejection
    // recorded. Publish refuses it per item; nothing goes live and both drafts
    // stay pending.
    $autoSave->saveEntity($node1->set('title', 'cause exception'), 'client-a');
    $autoSave->saveEntity($node2->set('title', 'this will be fine'));
    $workspace_auto_save = $this->container->get(WorkspaceAutoSave::class);
    self::assertSame('Forced exception for testing purposes.', $workspace_auto_save->getRejectedDraftError($node1));
    self::assertNull($workspace_auto_save->getRejectedDraftError($node2));
    // The rejected draft still claims the node: one placeholder revision is
    // tracked, the pending list shows the fallback row, and core's workspace
    // lock blocks saves outside the workspace.
    $tracker = $this->container->get(WorkspaceTrackerInterface::class);
    $tracked_node1 = static fn (): int => \count($tracker->getTrackedEntities(AutoSaveWorkspace::ID, 'node', [(string) $node1->id()])['node'] ?? []);
    self::assertSame(1, $tracked_node1());
    $node1_keys = \array_filter(\array_keys($autoSave->getAllAutoSaveList(FALSE, FALSE)), static fn (string $key): bool => \str_starts_with($key, AutoSaveWorkspace::ID . ':node:' . $node1->id() . ':'));
    self::assertSame([AutoSaveManager::getAutoSaveKey($node1)], \array_values($node1_keys));
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $live_violations = $this->container->get(WorkspaceManagerInterface::class)->executeOutsideWorkspace(static function () use ($node_storage, $node1): array {
      $live = $node_storage->loadUnchanged((string) $node1->id());
      self::assertInstanceOf(NodeInterface::class, $live);
      return \array_map(static fn ($violation): string => (string) $violation->getMessage(), \iterator_to_array($live->validate()));
    });
    self::assertNotEmpty(\array_filter($live_violations, static fn (string $message): bool => \str_contains($message, 'being edited in')), \implode("\n", $live_violations));
    $response = $this->makePublishAllRequest();
    $decoded = self::decodeResponse($response);
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertCount(1, $decoded['errors']);
    self::assertStringContainsString('Forced exception for testing purposes.', $decoded['errors'][0]['detail']);
    self::assertStringContainsString('Edit it again to retry, or discard it.', $decoded['errors'][0]['detail']);
    self::assertSame(AutoSaveManager::getAutoSaveKey($node1), $decoded['errors'][0]['source']['pointer']);
    self::assertFalse($autoSave->getAutoSaveEntity($node1)->isEmpty());
    self::assertFalse($autoSave->getAutoSaveEntity($node2)->isEmpty());
    self::assertSame('I am unique!', $node_storage->loadUnchanged((string) $node1->id())?->label());
    self::assertSame('I am different!', $node_storage->loadUnchanged((string) $node2->id())?->label());

    // Once storage accepts it again, the same payload from the same client is
    // not a no-op retry: it replaces the placeholder, clears the rejection,
    // and publishes.
    $this->container->get(StateInterface::class)->set('canvas_force_publish_error.throw', FALSE);
    $autoSave->saveEntity($node1->set('title', 'cause exception'), 'client-a');
    self::assertNull($workspace_auto_save->getRejectedDraftError($node1));
    self::assertSame(1, $tracked_node1());
    self::assertSame('I am unique!', $node_storage->loadUnchanged((string) $node1->id())?->label());
    $response = $this->makePublishAllRequest();
    $this->assertSame(['message' => 'Successfully published 2 items.'], self::decodeResponse($response));
    self::assertTrue($autoSave->getAutoSaveEntity($node1)->isEmpty());
    $live_node1 = $node_storage->loadUnchanged((string) $node1->id());
    $live_node2 = $node_storage->loadUnchanged((string) $node2->id());
    self::assertInstanceOf(NodeInterface::class, $live_node1);
    self::assertInstanceOf(NodeInterface::class, $live_node2);
    self::assertSame('cause exception', $live_node1->label());
    self::assertSame('this will be fine', $live_node2->label());
    $this->container->get(StateInterface::class)->delete('canvas_force_publish_error.throw');
  }

  /**
   * Tests delete.
   *
   * @legacy-covers ::delete
   */
  public function testDelete(): void {
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    self::assertCount(0, $auto_save_data);

    $node = Node::create([
      'type' => 'article',
      'title' => 'Test Article for Delete',
    ]);
    $node->save();

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    // Update something so the auto-save entry generates a different hash.
    $node->setTitle('Updated Title');
    $autoSave->saveEntity($node);

    $global = AssetLibrary::load('global');
    \assert($global instanceof AssetLibrary);
    $global->set('label', $this->randomMachineName());
    $autoSave->saveEntity($global);

    // Verify auto-save data exists.
    // Set up a user that can access the Canvas UI, and has 'view label' access to
    // both entities.
    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
    ]);
    $auto_save_data = $this->getAutoSaveStatesFromServer();
    self::assertCount(2, $auto_save_data);
    self::assertArrayHasKey(\sprintf('%s:node:%d:en', AutoSaveWorkspace::ID, $node->id()), $auto_save_data);
    self::assertArrayHasKey(\sprintf('%s:%s:global', AutoSaveWorkspace::ID, AssetLibrary::ENTITY_TYPE_ID), $auto_save_data);

    $account = $this->createUser([]);
    \assert($account instanceof AccountInterface);
    $this->setCurrentUser($account);
    $url = Url::fromRoute('canvas.api.auto-save.delete', [
      'entity_type' => 'node',
      'entity' => $node->id(),
    ]);
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);

    // Authenticated but unauthorized: 403 due to missing permission.
    try {
      $this->request($request);
      $this->fail('Expected access denied exception');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame(
        "The 'publish auto-saves' permission is required.",
        $e->getMessage()
      );
    }

    // With permission but no CSRF header.
    // 'access content' grants 'view label' on the node, which
    // getPublishableAutoSaves() requires; 'edit any article content' grants the
    // update access discarding requires. AssetLibrary::ADMIN_PERMISSION grants
    // both on the global asset library.
    $account = $this->createUser([AutoSaveManager::PUBLISH_PERMISSION, 'access content', 'edit any article content', AssetLibrary::ADMIN_PERMISSION]);
    \assert($account instanceof AccountInterface);
    $this->setCurrentUser($account);
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    try {
      $this->request($request);
      $this->fail('Expected access denied exception');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame(
        "X-CSRF-Token request header is missing",
        $e->getMessage()
      );
    }

    // Nonsense CSRF header.
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', 'let me in');
    try {
      $this->request($request);
      $this->fail('Expected access denied exception');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertSame(
        "X-CSRF-Token request header is invalid",
        $e->getMessage()
      );
    }

    // Valid DELETE request.
    $token_generator = $this->container->get(CsrfTokenGenerator::class);
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', $token_generator->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    $response = $this->request($request);
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    self::assertSame(
      ['message' => 'Auto-save data deleted successfully.'],
      json_decode((string) $response->getContent(), TRUE)
    );

    $asset_library_url = Url::fromRoute('canvas.api.auto-save.delete', [
      'entity_type' => AssetLibrary::ENTITY_TYPE_ID,
      'entity' => $global->id(),
    ]);
    $request = Request::create($asset_library_url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', $token_generator->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    $response = $this->request($request);
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    self::assertSame(
      ['message' => 'Auto-save data deleted successfully.'],
      json_decode((string) $response->getContent(), TRUE)
    );

    // Verify auto-save data was deleted.
    self::assertCount(0, $this->getAutoSaveStatesFromServer());
    $autoSaveData = $autoSave->getAutoSaveEntity($node);
    self::assertTrue($autoSaveData->isEmpty());

    // Try to delete again, should get 404.
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $request->headers->set('X-CSRF-Token', $token_generator->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    $response = $this->request($request);
    self::assertSame(Response::HTTP_NOT_FOUND, $response->getStatusCode());
    self::assertSame(
      ['error' => 'No auto-save data found for this entity.'],
      json_decode((string) $response->getContent(), TRUE)
    );
  }

  /**
   * Builds a JSON request with a session cookie and a CSRF token.
   *
   * The session carries the active workspace between requests, as it does for
   * the UI.
   */
  private function sessionRequest(string $method, string $uri, ?array $body = NULL): Request {
    $request = Request::create($uri, $method, server: ['CONTENT_TYPE' => 'application/json'], content: $body === NULL ? NULL : \json_encode($body, JSON_THROW_ON_ERROR));
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', $this->container->get(CsrfTokenGenerator::class)->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    return $request;
  }

  /**
   * Clears the negotiated workspace, as the start of a new request does.
   *
   * Kernel tests share one WorkspaceManager across requests; production
   * negotiates the active workspace afresh per request.
   *
   * @param false|null $value
   *   NULL to renegotiate on next use, FALSE to act as Live meanwhile.
   */
  private function startNewRequest(?bool $value = NULL): void {
    $manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($manager instanceof WorkspaceManager);
    (fn () => $this->activeWorkspace = $value)->call($manager);
  }

  /**
   * Creates a Live article and stages a draft title in a workspace.
   */
  private function stageArticleDraft(string $workspace_id, string $draft_title): NodeInterface {
    $node = Node::create(['type' => 'article', 'title' => 'Live title']);
    $node->save();
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace($workspace_id, static function () use ($node, $draft_title, $auto_save_manager): void {
      $draft = clone $node;
      $draft->setTitle($draft_title);
      $auto_save_manager->saveEntity($draft);
    });
    return $node;
  }

  /**
   * Creates an unpublished Live article and stages a draft title for it.
   *
   * Without 'bypass node access' or 'view own unpublished content', 'view
   * label' on it is denied, while 'edit any article content' still allows
   * 'update'.
   */
  private function stageUnpublishedArticleDraft(string $workspace_id, string $draft_title): NodeInterface {
    $node = Node::create(['type' => 'article', 'title' => 'Live title', 'status' => FALSE]);
    $node->save();
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace($workspace_id, static function () use ($node, $draft_title, $auto_save_manager): void {
      $draft = clone $node;
      $draft->setTitle($draft_title);
      $auto_save_manager->saveEntity($draft);
    });
    return $node;
  }

  /**
   * The node's Live title, read outside the workspace the kernel may be on.
   */
  private function liveTitle(NodeInterface $node): string {
    $id = (string) $node->id();
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    return $this->container->get(WorkspaceManagerInterface::class)->executeOutsideWorkspace(static function () use ($storage, $id): string {
      $storage->resetCache([$id]);
      $live = $storage->loadUnchanged($id);
      \assert($live instanceof NodeInterface);
      return (string) $live->getTitle();
    });
  }

  /**
   * What the review panel holds: `GET /auto-saves/pending` as key => hash.
   *
   * @return string[]
   */
  private function reviewedChanges(): array {
    $this->startNewRequest();
    $response = $this->request($this->sessionRequest('GET', Url::fromRoute('canvas.api.auto-save.get')->toString()));
    return \array_map(static fn (array $entry): string => $entry['data_hash'], static::decodeResponse($response)['data']);
  }

  /**
   * Sends the publish request the UI sends after a review.
   */
  private function publishReviewed(string $workspace_id, array $pending_changes): Response {
    $this->startNewRequest();
    return $this->request($this->sessionRequest('POST', Url::fromRoute('canvas.api.auto-save.post')->toString(), [
      'workspace' => $workspace_id,
      'pendingChanges' => $pending_changes,
    ]));
  }

  /**
   * Publish refuses a workspace other than the one the client names.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
   */
  public function testPublishNamesTheWorkspace(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign', 'uid' => 1])->save();
    Workspace::create(['id' => 'summer', 'label' => 'Summer'])->save();
    $editor = $this->setUpCurrentUser(permissions: [
      AutoSaveManager::PUBLISH_PERMISSION,
      // Passes the Canvas UI access check the activate and pending routes need.
      JavaScriptComponent::ADMIN_PERMISSION,
      'bypass node access',
      'view any workspace',
      'edit any workspace',
    ]);
    $campaign_node = $this->stageArticleDraft('campaign', 'Campaign title');
    $summer_node = $this->stageArticleDraft('summer', 'Summer title');
    $activate = fn (string $id): Response => $this->request($this->sessionRequest('POST', Url::fromRoute('canvas.api.workspaces.activate', ['workspace' => $id])->toString(), []));

    // The reviewed workspace publishes.
    $activate('campaign');
    $reviewed = $this->reviewedChanges();
    self::assertCount(1, $reviewed);
    $response = $this->publishReviewed('campaign', $reviewed);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame('Campaign title', $this->liveTitle($campaign_node));
    self::assertNotNull(Workspace::load('campaign'), 'A published workspace is not deleted.');

    // Another tab switched the session to a different workspace.
    $campaign_node = $this->stageArticleDraft('campaign', 'Second campaign title');
    $activate('campaign');
    $reviewed = $this->reviewedChanges();
    $activate('summer');
    try {
      $this->publishReviewed('campaign', $reviewed);
      self::fail('Publishing a workspace that is no longer active must be refused.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::ActiveWorkspaceMismatch, $e->errorCode);
    }
    self::assertSame('Live title', $this->liveTitle($summer_node), 'The switched-to workspace is not published.');
    self::assertSame('Live title', $this->liveTitle($campaign_node));

    // Another user deleted the workspace this session still names.
    $activate('campaign');
    $reviewed = $this->reviewedChanges();
    $campaign = $this->container->get(EntityTypeManagerInterface::class)->getStorage('workspace')->load('campaign');
    self::assertInstanceOf(Workspace::class, $campaign);
    $campaign->delete();

    $this->startNewRequest(FALSE);
    try {
      $this->publishReviewed('campaign', $reviewed);
      self::fail('Publishing a deleted workspace must be refused.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::WorkspaceNoLongerExists, $e->errorCode);
    }

    // The editor lost view access to the workspace the session names: core
    // negotiates Live, so the session stages into Main, not what was reviewed.
    $this->startNewRequest(FALSE);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign', 'uid' => 1])->save();
    $campaign_node = $this->stageArticleDraft('campaign', 'Third campaign title');
    $main_node = $this->stageArticleDraft(AutoSaveWorkspace::ID, 'Main title');
    $activate('campaign');
    $reviewed = $this->reviewedChanges();
    $this->startNewRequest(FALSE);
    foreach ($editor->getRoles(TRUE) as $rid) {
      user_role_revoke_permissions($rid, ['view any workspace']);
    }
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('workspace')->resetCache();
    try {
      $this->publishReviewed('campaign', $reviewed);
      self::fail('Publishing a workspace the session fell out of must be refused.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::ActiveWorkspaceMismatch, $e->errorCode);
    }
    self::assertSame('Live title', $this->liveTitle($main_node), 'Main is not published in its place.');
    self::assertSame('Live title', $this->liveTitle($campaign_node));

    // The session fell back to Main, so a review of Main publishes Main. (A
    // body without `workspace` is a 400: testPublishRequiresWorkspaceAndPendingChanges.)
    $reviewed = $this->reviewedChanges();
    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame('Main title', $this->liveTitle($main_node));
  }

  /**
   * Publish refuses a pending list that changed since the review.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
   */
  public function testPublishConfirmsReviewedChanges(): void {
    $this->setUpCurrentUser(permissions: [
      AutoSaveManager::PUBLISH_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      'bypass node access',
    ]);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $key = static fn (NodeInterface $node): string => \sprintf('%s:node:%d:en', AutoSaveWorkspace::ID, $node->id());
    $assert_stale = static function (Response $response, array $expected_keys): void {
      self::assertSame(Response::HTTP_CONFLICT, $response->getStatusCode());
      $errors = static::decodeResponse($response)['errors'];
      self::assertSame($expected_keys, \array_column(\array_column($errors, 'source'), 'pointer'));
      self::assertSame(\array_fill(0, \count($expected_keys), ErrorCodesEnum::PendingChangesOutdated->value), \array_column($errors, 'code'));
    };

    // An item added after the review.
    $reviewed_node = $this->stageArticleDraft(AutoSaveWorkspace::ID, 'Reviewed title');
    $reviewed = $this->reviewedChanges();
    $added_node = $this->stageArticleDraft(AutoSaveWorkspace::ID, 'Unseen title');
    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    $assert_stale($response, [$key($added_node)]);
    self::assertSame('This change was added after the review.', static::decodeResponse($response)['errors'][0]['detail']);
    self::assertSame('Live title', $this->liveTitle($reviewed_node));
    self::assertSame('Live title', $this->liveTitle($added_node));

    // An item edited after the review.
    $reviewed = $this->reviewedChanges();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace(AutoSaveWorkspace::ID, static function () use ($added_node, $auto_save_manager): void {
      $draft = Node::load($added_node->id());
      \assert($draft instanceof NodeInterface);
      $draft->setTitle('Edited after review');
      $auto_save_manager->saveEntity($draft, 'another-client');
    });
    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    $assert_stale($response, [$key($added_node)]);
    self::assertSame('This change was edited after the review.', static::decodeResponse($response)['errors'][0]['detail']);
    self::assertSame(['entity_type' => 'node', 'entity_id' => $added_node->id(), 'label' => 'Edited after review', ApiAutoSaveController::AUTO_SAVE_KEY => $key($added_node)], static::decodeResponse($response)['errors'][0]['meta']);

    // An item discarded after the review.
    $reviewed = $this->reviewedChanges();
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace(AutoSaveWorkspace::ID, static fn () => $auto_save_manager->delete($added_node));
    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    $assert_stale($response, [$key($added_node)]);
    self::assertSame('This change was discarded or published after the review.', static::decodeResponse($response)['errors'][0]['detail']);
    self::assertArrayNotHasKey('meta', static::decodeResponse($response)['errors'][0]);
    self::assertSame('Live title', $this->liveTitle($reviewed_node));

    // The reviewed list publishes.
    $reviewed = $this->reviewedChanges();
    self::assertSame([$key($reviewed_node)], \array_keys($reviewed));
    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame('Reviewed title', $this->liveTitle($reviewed_node));
  }

  /**
   * Mutations name the workspace the client shows; a mismatch is refused.
   *
   * @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
   */
  public function testMutationsNameTheWorkspace(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $this->setUpCurrentUser(permissions: [
      AutoSaveManager::PUBLISH_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      'bypass node access',
      'view any workspace',
      'edit any workspace',
    ]);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $node = $this->stageArticleDraft('campaign', 'Campaign title');
    $has_draft = static fn (): bool => $workspace_manager->executeInWorkspace('campaign', static fn (): bool => !$auto_save_manager->getAutoSaveEntity($node)->isEmpty());
    $discard = function (?string $named_workspace) use ($node): Response {
      $this->startNewRequest();
      $request = $this->sessionRequest('DELETE', Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()])->toString());
      if ($named_workspace !== NULL) {
        $request->headers->set(WorkspaceRequestSubscriber::HEADER, $named_workspace);
      }
      return $this->request($request);
    };
    $activate_url = Url::fromRoute('canvas.api.workspaces.activate', ['workspace' => 'campaign'])->toString();
    $this->request($this->sessionRequest('POST', $activate_url, []));

    // The client still shows Main: another tab switched this session.
    try {
      $discard(AutoSaveWorkspace::ID);
      self::fail('A mutation naming a workspace other than the active one must be refused.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::ActiveWorkspaceMismatch, $e->errorCode);
    }
    // The client shows a workspace that no longer exists.
    try {
      $discard('gone');
      self::fail('A mutation naming a deleted workspace must be refused.');
    }
    catch (WorkspaceConflictException $e) {
      self::assertSame(ErrorCodesEnum::WorkspaceNoLongerExists, $e->errorCode);
    }
    self::assertTrue($has_draft(), 'Nothing was discarded.');

    // The workspace routes take the workspace from the URL, so a stale header
    // doesn't block switching.
    $this->startNewRequest();
    $request = $this->sessionRequest('POST', $activate_url, []);
    $request->headers->set(WorkspaceRequestSubscriber::HEADER, AutoSaveWorkspace::ID);
    self::assertSame(Response::HTTP_OK, $this->request($request)->getStatusCode());

    // Naming the active workspace, or none at all, proceeds.
    self::assertSame(Response::HTTP_NO_CONTENT, $discard('campaign')->getStatusCode());
    self::assertFalse($has_draft());
    $workspace_manager->executeInWorkspace('campaign', static function () use ($node, $auto_save_manager): void {
      $draft = clone $node;
      $draft->setTitle('Campaign title again');
      $auto_save_manager->saveEntity($draft);
    });
    self::assertTrue($has_draft());
    self::assertSame(Response::HTTP_NO_CONTENT, $discard(NULL)->getStatusCode());
    self::assertFalse($has_draft());
  }

  /**
   * A viewer of a named workspace works in it; entity access governs writes.
   *
   * @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
   */
  public function testNamedWorkspaceViewerUsesCanvasApi(): void {
    // Owned by uid 1, so "view any workspace" lets the viewer activate it.
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign', 'uid' => 1])->save();
    $this->setUpCurrentUser(permissions: [
      AutoSaveManager::PUBLISH_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      Page::CREATE_PERMISSION,
      Page::EDIT_PERMISSION,
      'bypass node access',
      'view any workspace',
    ]);
    $create_page = function (string $workspace_header): Response {
      $this->startNewRequest();
      $request = $this->sessionRequest('POST', Url::fromRoute('canvas.api.content.create', ['entity_type' => Page::ENTITY_TYPE_ID])->toString(), [
        'title' => 'New page',
        'status' => FALSE,
        'path' => '/new-page',
        'components' => [],
      ]);
      $request->headers->set(WorkspaceRequestSubscriber::HEADER, $workspace_header);
      return $this->request($request);
    };
    $activate = function (string $workspace_id): Response {
      $this->startNewRequest();
      return $this->request($this->sessionRequest('POST', Url::fromRoute('canvas.api.workspaces.activate', ['workspace' => $workspace_id])->toString(), []));
    };
    $page_count = fn (): int => \count($this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadMultiple());
    $initial_page_count = $page_count();

    // Main needs no workspace permission: Canvas permissions govern it.
    self::assertSame(Response::HTTP_CREATED, $create_page('live')->getStatusCode());
    self::assertSame($initial_page_count + 1, $page_count());

    // In someone else's workspace, a viewer can read, stage and discard.
    $node = $this->stageArticleDraft('campaign', 'Campaign title');
    $activate('campaign');
    $request = $this->sessionRequest('GET', Url::fromRoute('canvas.api.content.list', ['entity_type' => Page::ENTITY_TYPE_ID])->toString());
    $request->headers->set(WorkspaceRequestSubscriber::HEADER, 'campaign');
    self::assertSame(Response::HTTP_OK, $this->request($request)->getStatusCode());
    self::assertSame(Response::HTTP_CREATED, $create_page('campaign')->getStatusCode());
    self::assertSame($initial_page_count + 2, $page_count());
    self::assertNotEmpty($this->container->get(WorkspaceTrackerInterface::class)->getTrackedEntities('campaign', Page::ENTITY_TYPE_ID));
    $this->startNewRequest();
    self::assertSame(Response::HTTP_NO_CONTENT, $this->request($this->sessionRequest('DELETE', Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()])->toString()))->getStatusCode());
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    self::assertTrue($workspace_manager->executeInWorkspace('campaign', static fn (): bool => $auto_save_manager->getAutoSaveEntity($node)->isEmpty()), 'The draft is discarded.');

    // Without node access the same viewer is refused by entity access, not by
    // the workspace: the draft survives.
    $node = $this->stageArticleDraft('campaign', 'Campaign title again');
    // Roles are config, which can only be saved in Live.
    $this->startNewRequest(FALSE);
    // Note: no Page::EDIT_PERMISSION, no node Create, no bypass node access.
    $this->setUpCurrentUser(permissions: [
      AutoSaveManager::PUBLISH_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      'view any workspace',
    ]);
    $activate('campaign');
    $this->startNewRequest();
    try {
      $this->request($this->sessionRequest('DELETE', Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()])->toString()));
      self::fail('Discarding without access to the entity must be refused.');
    }
    catch (AccessDeniedHttpException $e) {
      // Entity access refusal (403), not the subscriber's workspace check.
      self::assertSame(403, $e->getStatusCode());
    }
    self::assertFalse($workspace_manager->executeInWorkspace('campaign', static fn (): bool => $auto_save_manager->getAutoSaveEntity($node)->isEmpty()), 'The draft survives.');

    // Per-user writes don't touch the workspace, so a header naming another
    // workspace doesn't block them.
    $this->startNewRequest();
    self::assertSame(Response::HTTP_NO_CONTENT, $this->request($this->sessionRequest('POST', Url::fromRoute('canvas.api.notifications.read')->toString(), ['ids' => []]))->getStatusCode());
    $this->startNewRequest();
    $request = $this->sessionRequest('POST', Url::fromRoute('canvas.api.log_error')->toString(), ['message' => 'Test', 'level' => 'error']);
    $request->headers->set(WorkspaceRequestSubscriber::HEADER, AutoSaveWorkspace::ID);
    self::assertSame(Response::HTTP_OK, $this->request($request)->getStatusCode());
  }

  /**
   * Discarding an entity another workspace owns names the owner.
   *
   * The draft lives in that workspace, so there is nothing here to discard;
   * a 409 with the owner lets the client offer the switch it offers for
   * writes, instead of a 404.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::assertNotLockedInAnotherWorkspace()
   */
  public function testDeleteLockedInAnotherWorkspace(): void {
    $node = Node::create(['type' => 'article', 'title' => 'Live title']);
    $node->save();
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $this->setUpCurrentUser(permissions: [AutoSaveManager::PUBLISH_PERMISSION, 'access content', 'view any workspace', 'edit any workspace']);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($node, $auto_save_manager): void {
      $draft = clone $node;
      $draft->setTitle('Campaign title');
      $auto_save_manager->saveEntity($draft);
    });

    // Discard from Main, where the node has no draft.
    $url = Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()]);
    $request = Request::create($url->toString(), 'DELETE', server: ['CONTENT_TYPE' => 'application/json']);
    $session_configuration = $this->container->get(SessionConfigurationInterface::class)->getOptions($request);
    $request->cookies->set($session_configuration['name'], 'ABCD');
    $request->headers->set('X-CSRF-Token', $this->container->get(CsrfTokenGenerator::class)->get(CsrfRequestHeaderAccessCheck::TOKEN_KEY));
    try {
      $this->request($request);
      self::fail('Discarding an entity locked in another workspace must be refused.');
    }
    catch (WorkspaceEntityLockedException $e) {
      self::assertSame('campaign', $e->workspaceId);
      self::assertSame('Campaign', $e->workspaceLabel);
    }
    $campaign_list = $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static fn (): array => $auto_save_manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
    self::assertArrayHasKey(\sprintf('campaign:node:%d:en', $node->id()), $campaign_list, 'The owner keeps its draft.');
  }

  /**
   * Tests that drafts whose translatable strings are unknown can be published.
   *
   * The code editor auto-saves source code with invalid translatable strings
   * without them.
   */
  public function testPublishUnknownTranslatableStrings(): void {
    $this->setUpCurrentUser(permissions: [
      JavaScriptComponent::ADMIN_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    $auto_save = $this->container->get(AutoSaveManager::class);
    $code_component = JavaScriptComponent::createFromClientSide([
      'machineName' => 'translated',
      'name' => 'Translated',
      'status' => TRUE,
      'required' => [],
      'props' => [],
      'slots' => [],
      'sourceCodeJs' => 'export default () => null;',
      'sourceCodeCss' => '',
      'compiledJs' => '',
      'compiledCss' => '',
      'importedJsComponents' => [],
      'translatableStrings' => [],
      'dataDependencies' => [],
    ]);
    $this->assertSame(SAVED_NEW, $code_component->save());

    $draft = JavaScriptComponent::create($code_component->toArray());
    $draft->updateFromClientSide([
      'sourceCodeJs' => "import { useTranslation } from 'drupal-canvas/react';\nexport default () => useTranslation().t('');",
      'compiledJs' => '',
      'importedJsComponents' => [],
    ]);
    $auto_save->saveEntity($draft);

    $auto_save_key = 'js_component:translated';
    $response = $this->makePublishAllRequest([$auto_save_key => $this->getAutoSaveStatesFromServer()[$auto_save_key]]);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    // The source code is published, with unknown strings.
    $published = JavaScriptComponent::load('translated');
    self::assertStringContainsString('useTranslation', $published?->get('js')['original']);
    self::assertNull($published?->getTranslatableStrings());
    self::assertArrayNotHasKey($auto_save_key, $this->getAutoSaveStatesFromServer());
  }

  /**
   * Tests that a draft moderation state blocks the workspace publish.
   *
   * Core content_moderation refuses to publish a workspace holding items in an
   * unpublished moderation state, so a staged draft state blocks the whole
   * publish.
   *
   * @see \Drupal\content_moderation\EventSubscriber\WorkspaceSubscriber
   */
  public function testPublishModeratedEntity(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['content_moderation']);
    $workflow = $this->createEditorialWorkflow();
    $this->addEntityTypeAndBundleToWorkflow($workflow, 'node', 'article');

    $this->setUpCurrentUser(permissions: [
      'access content',
      'view own unpublished content',
      'edit any article content',
      AutoSaveManager::PUBLISH_PERMISSION,
      'use editorial transition create_new_draft',
      'use editorial transition publish',
    ]);

    $node = Node::create([
      'type' => 'article',
      'title' => 'Moderated node',
      'moderation_state' => 'published',
    ]);
    self::assertSame(SAVED_NEW, $node->save());
    self::assertTrue($node->isPublished());

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = \Drupal::service(AutoSaveManager::class);
    $node->set('moderation_state', 'draft');
    $autoSave->saveEntity($node);

    self::assertArrayHasKey($autoSave->getAutoSaveKey($node), $this->getAutoSaveStatesFromServer());

    // The moderation gate's reason surfaces from the publish exception as a
    // client-resolvable conflict. The refusal comes from outside Canvas, so
    // the error carries no ErrorCodesEnum code, unlike the workspace and
    // pendingChanges 409s of this endpoint.
    $response = $this->makePublishAllRequest();
    self::assertSame(409, $response->getStatusCode());
    $decoded = self::decodeResponse($response);
    self::assertCount(1, $decoded['errors']);
    self::assertSame(['detail', 'source'], \array_keys($decoded['errors'][0]));
    self::assertStringContainsString('unpublished moderation state', $decoded['errors'][0]['detail']);
    self::assertSame(['pointer' => 'workspace'], $decoded['errors'][0]['source']);
    $this->assertDataCompliesWithApiSpecification($decoded['errors'][0], 'Error');

    // Nothing was published and the draft survived the refusal.
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    \assert($node_storage instanceof RevisionableStorageInterface);
    $live = $node_storage->loadUnchanged((string) $node->id());
    \assert($live instanceof Node);
    self::assertTrue($live->isPublished());
    self::assertSame('Moderated node', $live->getTitle());
    self::assertFalse($autoSave->getAutoSaveEntity($node)->isEmpty());

    // Staging a published state unblocks the publish. `moderation_state` is
    // computed, but the auto-saved value must still publish with the
    // workspace.
    $node->set('title', 'Moderated node updated');
    $node->set('moderation_state', 'published');
    $autoSave->saveEntity($node);
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    self::assertEquals(['message' => 'Successfully published 1 item.'], json_decode((string) $response->getContent(), TRUE));

    $live = $node_storage->loadUnchanged((string) $node->id());
    \assert($live instanceof Node);
    self::assertTrue($live->isPublished());
    self::assertSame('published', $live->get('moderation_state')->value);
    self::assertSame('Moderated node updated', $live->getTitle());
    self::assertTrue($autoSave->getAutoSaveEntity($node)->isEmpty());
  }

  /**
   * Staging never validates; publishing refuses invalid items, per item.
   *
   * An invalid draft is kept verbatim, publish refuses it per item before any
   * Live write, the draft survives, and fixing it lets the publish succeed.
   *
   * @see docs/adr/0022-stage-canvas-drafts-in-workspaces-the-workspace-is-the-unit-of-publish.md
   */
  public function testInvalidDraftIsStagedButRefusedAtPublish(): void {
    $this->setUpCurrentUser(permissions: [
      'bypass node access',
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $node = Node::create([
      'type' => 'article',
      'title' => 'Live title',
      'status' => TRUE,
    ]);
    self::assertSame(SAVED_NEW, $node->save());

    // A title over 255 characters fails validation. Depending on the database
    // driver it's kept as a workspace revision or a fallback row; both read
    // through the same API.
    $invalid_title = str_repeat('x', 300);
    $draft = clone $node;
    $draft->set('title', $invalid_title);
    self::assertNotCount(0, $draft->validate());
    $autoSave->saveEntity($draft);

    // Staging keeps the invalid draft verbatim.
    $staged = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($staged instanceof NodeInterface);
    self::assertSame($invalid_title, $staged->getTitle());

    // Publish refuses it per item.
    $auto_save_key = AutoSaveManager::getAutoSaveKey($node);
    self::assertArrayHasKey($auto_save_key, $this->getAutoSaveStatesFromServer());
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    // The refused publish ran inside the workspace; Live is active again.
    // @see \Drupal\canvas\Workspace\CanvasWorkspacePublisher::publish()
    self::assertFalse($this->container->get(WorkspaceManagerInterface::class)->hasActiveWorkspace());
    $json = json_decode((string) $response->getContent(), TRUE);
    self::assertCount(1, $json['errors']);
    self::assertStringContainsString('may not be longer than 255 characters', $json['errors'][0]['detail']);
    self::assertStringStartsWith('title', $json['errors'][0]['source']['pointer']);
    self::assertSame('node', $json['errors'][0]['meta']['entity_type']);
    self::assertSame($auto_save_key, $json['errors'][0]['meta'][ApiAutoSaveController::AUTO_SAVE_KEY]);

    // Nothing went live; the draft survived.
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $live = $node_storage->loadUnchanged((string) $node->id());
    \assert($live instanceof NodeInterface);
    self::assertSame('Live title', $live->getTitle());
    $staged = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($staged instanceof NodeInterface);
    self::assertSame($invalid_title, $staged->getTitle());

    // Fixing the draft lets the publish succeed.
    $fixed = $autoSave->getEntityForLayoutEditing($node);
    \assert($fixed instanceof NodeInterface);
    $fixed->set('title', 'Draft title');
    $autoSave->saveEntity($fixed);
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertEquals(['message' => 'Successfully published 1 item.'], json_decode((string) $response->getContent(), TRUE));
    $live = $node_storage->loadUnchanged((string) $node->id());
    \assert($live instanceof NodeInterface);
    self::assertSame('Draft title', $live->getTitle());
    self::assertTrue($autoSave->getAutoSaveEntity($node)->isEmpty());
  }

  /**
   * An unresolved conflict refuses the publish with a 409 naming the conflict.
   *
   * Nothing goes Live and the draft survives; keeping the draft on the
   * conflict resolution page unblocks the publish.
   *
   * @see \Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber::conflictViolation()
   * @see \Drupal\canvas\Controller\ApiControllerBase::createJsonResponseFromViolationSets()
   */
  public function testPublishIsBlockedByUnresolvedConflict(): void {
    // @todo Remove the use of 'canvas_dev_cd' flag in https://git.drupalcode.org/project/canvas/-/work_items/3591732
    $this->enableModules(['canvas_dev_cd']);
    $this->setUpCurrentUser(permissions: [
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
      // Workspace publish access maps to the edit permissions.
      'edit any workspace',
    ]);
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);

    $page = Page::create(['title' => 'Live title', 'status' => TRUE]);
    self::assertSame(SAVED_NEW, $page->save());
    $draft = clone $page;
    $draft->set('title', 'Draft title');
    $autoSave->saveEntity($draft);
    $page_id = $page->id();
    self::assertNotNull($page_id);
    $pending = $this->getAutoSaveStatesFromServer();
    self::assertCount(1, $pending);
    $auto_save_key = (string) \array_key_first($pending);

    // An external save of the Live page conflicts with the staged draft.
    $page->set('title', 'Externally edited title');
    $page->setNewRevision();
    self::assertSame(SAVED_UPDATED, $page->save());
    $conflict_id = AutoSaveManager::getConflictId($page);

    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_CONFLICT, $response->getStatusCode(), (string) $response->getContent());
    $errors = self::decodeResponse($response)['errors'];
    self::assertCount(1, $errors);
    $this->assertDataCompliesWithApiSpecification($errors[0], 'Error');
    self::assertSame(ErrorCodesEnum::ItemEntityUpdatedExternally->value, $errors[0]['code']);
    self::assertSame((new AutoSaveEntityConflictConstraint())->message, $errors[0]['detail']);
    self::assertSame(['pointer' => $auto_save_key], $errors[0]['source']);
    self::assertEquals([
      'entity_type' => Page::ENTITY_TYPE_ID,
      'entity_id' => $page_id,
      'label' => 'Draft title',
      ApiAutoSaveController::AUTO_SAVE_KEY => $auto_save_key,
      AutoSaveManager::AUTO_SAVE_CONFLICT_KEY => $conflict_id,
    ], $errors[0]['meta']);

    // The refused publish ran inside the workspace; Live is active again.
    self::assertFalse($this->container->get(WorkspaceManagerInterface::class)->hasActiveWorkspace());
    // Nothing went Live and the draft survived.
    self::assertSame('Externally edited title', $page_storage->loadUnchanged($page_id)?->label());
    self::assertArrayHasKey($auto_save_key, $this->getAutoSaveStatesFromServer());

    // Keeping the draft resolves the conflict and unblocks the publish.
    self::assertSame(ConflictResolutionOutcomeEnum::Resolved, $autoSave->resolveConflict($page, $conflict_id));
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    self::assertEquals(['message' => 'Successfully published 1 item.'], self::decodeResponse($response));
    $published = $page_storage->loadUnchanged($page_id);
    self::assertInstanceOf(Page::class, $published);
    self::assertSame('Draft title', $published->label());
    self::assertTrue($autoSave->getAutoSaveEntity($page)->isEmpty());
  }

  /**
   * Tests publishing behavior for draft, published, and unpublished pages.
   *
   * This test covers different publishing scenarios:
   * - Draft pages (never published): auto-publish when publishing changes
   * - Published pages: preserve status from autosaved entity
   * - Unpublished pages (previously published, now unpublished): preserve status
   *   from autosaved entity, allowing both unpublishing and republishing.
   *
   * @legacy-covers ::post
   */
  public function testPublishingBehaviorForDraftPublishedAndUnpublishedPages(): void {
    $this->setUpCurrentUser(permissions: [
      'bypass node access',
      Page::EDIT_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
    $node_storage = $entity_type_manager->getStorage('node');

    // Test Case 1: Published page with changes that will remain published.
    // This verifies that published pages can have changes published while
    // maintaining their published status.
    $published_node = Node::create([
      'type' => 'article',
      'title' => 'Published Article',
      'status' => TRUE,
    ]);
    self::assertSame(SAVED_NEW, $published_node->save());
    self::assertTrue($published_node->isPublished());
    $published_node_id = $published_node->id();
    self::assertNotNull($published_node_id);
    // Verify it's not a draft since it was published.
    self::assertFalse(AutoSaveManager::entityIsConsideredNew($published_node));

    // Make changes via auto-save, keeping it published.
    $published_node->set('title', 'Updated Published Article');
    $published_node->set('status', TRUE);
    $autoSave->saveEntity($published_node);

    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $published_node_key = AutoSaveManager::getAutoSaveKey($published_node);
    self::assertArrayHasKey($published_node_key, $auto_save_data);

    // Publish the changes.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Verify: Node should remain published with updated title.
    $published_node = $node_storage->loadUnchanged($published_node_id);
    \assert($published_node instanceof NodeInterface);
    self::assertTrue($published_node->isPublished());
    self::assertSame('Updated Published Article', $published_node->getTitle());

    // Test Case 2: Published page that will be unpublished.
    // This tests the ability to unpublish a published page by
    // setting status to FALSE in auto-save and then publishing.
    $to_be_unpublished_node = Node::create([
      'type' => 'article',
      'title' => 'Article To Unpublish',
      'status' => TRUE,
    ]);
    self::assertSame(SAVED_NEW, $to_be_unpublished_node->save());
    self::assertTrue($to_be_unpublished_node->isPublished());
    $to_be_unpublished_node_id = $to_be_unpublished_node->id();
    self::assertNotNull($to_be_unpublished_node_id);
    // Verify it's not a draft since it was published.
    self::assertFalse(AutoSaveManager::entityIsConsideredNew($to_be_unpublished_node));

    // Make changes via auto-save, setting status to FALSE (unpublishing).
    $to_be_unpublished_node->set('title', 'Unpublished Article');
    $to_be_unpublished_node->set('status', FALSE);
    $autoSave->saveEntity($to_be_unpublished_node);

    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $to_be_unpublished_node_key = AutoSaveManager::getAutoSaveKey($to_be_unpublished_node);
    self::assertArrayHasKey($to_be_unpublished_node_key, $auto_save_data);

    // Publish the changes.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Verify: Node should be unpublished with updated title.
    $to_be_unpublished_node = $node_storage->loadUnchanged($to_be_unpublished_node_id);
    \assert($to_be_unpublished_node instanceof NodeInterface);
    self::assertFalse($to_be_unpublished_node->isPublished());
    self::assertSame('Unpublished Article', $to_be_unpublished_node->getTitle());
    // Verify it's not a draft since it was published previously.
    self::assertFalse(AutoSaveManager::entityIsConsideredNew($to_be_unpublished_node));

    // Test Case 3: Unpublished page that will be published.
    // This tests the ability to republish an unpublished page (one that was
    // previously published but is now unpublished) by setting status to TRUE
    // in auto-save and then publishing.
    // Create a node, publish it, then unpublish it (so it's not a draft).
    $to_be_republished_node = Node::create([
      'type' => 'article',
      'title' => 'Article To Republish',
      'status' => TRUE,
    ]);
    self::assertSame(SAVED_NEW, $to_be_republished_node->save());
    self::assertTrue($to_be_republished_node->isPublished());
    $to_be_republished_node_id = $to_be_republished_node->id();
    self::assertNotNull($to_be_republished_node_id);

    // Now unpublish it by creating a new revision.
    $to_be_republished_node = $node_storage->loadUnchanged($to_be_republished_node_id);
    \assert($to_be_republished_node instanceof NodeInterface);
    $to_be_republished_node->set('status', FALSE);
    $to_be_republished_node->setNewRevision();
    $to_be_republished_node->save();

    // Reload to verify it's unpublished.
    $to_be_republished_node = $node_storage->loadUnchanged($to_be_republished_node_id);
    \assert($to_be_republished_node instanceof NodeInterface);
    self::assertFalse($to_be_republished_node->isPublished());
    // Verify it's not a draft (has been published before).
    self::assertFalse(AutoSaveManager::entityIsConsideredNew($to_be_republished_node));

    // Make changes via auto-save, setting status back to TRUE (republishing).
    $to_be_republished_node->set('title', 'Republished Article');
    $to_be_republished_node->set('status', TRUE);
    $autoSave->saveEntity($to_be_republished_node);

    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $to_be_republished_node_key = AutoSaveManager::getAutoSaveKey($to_be_republished_node);
    self::assertArrayHasKey($to_be_republished_node_key, $auto_save_data);

    // Publish the changes.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Verify: Node should be published again with updated title.
    $to_be_republished_node = $node_storage->loadUnchanged($to_be_republished_node_id);
    \assert($to_be_republished_node instanceof NodeInterface);
    self::assertTrue($to_be_republished_node->isPublished());
    self::assertSame('Republished Article', $to_be_republished_node->getTitle());

    // Test Case 4: draft pages no longer auto-publish. The staged revision
    // goes live verbatim, so an unpublished draft stays unpublished until the
    // published status is staged (what the editor's publish toggle does).
    // @see \Drupal\canvas\Controller\ApiContentAutoSaveControllers
    $draft_node = Node::create([
      'type' => 'article',
      'title' => self::NEW_NODE_TITLE,
      'status' => FALSE,
    ]);
    self::assertSame(SAVED_NEW, $draft_node->save());
    self::assertFalse($draft_node->isPublished());
    $draft_node_id = $draft_node->id();
    self::assertNotNull($draft_node_id);
    // Verify it's a draft.
    self::assertTrue(AutoSaveManager::entityIsConsideredNew($draft_node));

    // Make changes via auto-save, keeping status FALSE.
    $draft_node->set('title', 'Updated Draft Article');
    $draft_node->set('status', FALSE);
    $autoSave->saveEntity($draft_node);

    $auto_save_data = $this->getAutoSaveStatesFromServer();
    $draft_node_key = AutoSaveManager::getAutoSaveKey($draft_node);
    self::assertArrayHasKey($draft_node_key, $auto_save_data);

    // Publish the changes.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Verify: the unpublished state went live as-is.
    $draft_node = $node_storage->loadUnchanged($draft_node_id);
    \assert($draft_node instanceof NodeInterface);
    self::assertFalse($draft_node->isPublished());
    self::assertSame('Updated Draft Article', $draft_node->getTitle());

    // Stage the published status and publish again.
    $draft_node->set('status', TRUE);
    $autoSave->saveEntity($draft_node);
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $draft_node = $node_storage->loadUnchanged($draft_node_id);
    \assert($draft_node instanceof NodeInterface);
    self::assertTrue($draft_node->isPublished());
  }

  /**
   * Tests that one inaccessible item aborts the whole workspace publish.
   */
  public function testPublishAutoSaveItemsAccessCheckWithMixedAccess(): void {
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);

    $inaccessible_page_one = Page::create([
      'title' => 'Publish Access Denied Page One',
      'path' => [
        'alias' => '/publish-access-denied-page-one',
      ],
    ]);
    self::assertSame([], self::violationsToArray($inaccessible_page_one->validate()));
    self::assertSame(SAVED_NEW, $inaccessible_page_one->save());
    $inaccessible_page_one->set('title', 'Publish Access Denied Page One Modified');
    $autoSave->saveEntity($inaccessible_page_one);

    $accessible_article = Node::create([
      'type' => 'article',
      'title' => 'Publish Access Allowed Article',
    ]);
    self::assertSame([], self::violationsToArray($accessible_article->validate()));
    self::assertSame(SAVED_NEW, $accessible_article->save());
    $accessible_article->set('title', 'Publish Access Allowed Article Modified');
    $autoSave->saveEntity($accessible_article);

    $inaccessible_page_two = Page::create([
      'title' => 'Publish Access Denied Page Two',
      'path' => [
        'alias' => '/publish-access-denied-page-two',
      ],
    ]);
    self::assertSame([], self::violationsToArray($inaccessible_page_two->validate()));
    self::assertSame(SAVED_NEW, $inaccessible_page_two->save());
    $inaccessible_page_two->set('title', 'Publish Access Denied Page Two Modified');
    $autoSave->saveEntity($inaccessible_page_two);

    $auto_save_data = $autoSave->getAllAutoSaveList(FALSE, FALSE);
    self::assertCount(3, $auto_save_data, 'Only the 3 auto-saves exist that were just created are present.');

    // Without update access to the Page items, the whole publish aborts
    // with per-item violations; the accessible article isn't published either.
    $this->setUpCurrentUser(permissions: [
      'access content',
      'edit any article content',
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    // GET lists everything pending in the workspace.
    $available_to_publish = $this->getAutoSaveStatesFromServer();
    self::assertSame(\array_keys($auto_save_data), \array_keys($available_to_publish));
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    $response_content = self::decodeResponse($response);
    $this->assertDataCompliesWithApiSpecification($response_content['errors'][0], 'Error');
    $access_error = static fn (Page $page): array => [
      'detail' => \sprintf('You do not have permission to update %s.', (string) $page->label()),
      'source' => [
        'pointer' => AutoSaveManager::getAutoSaveKey($page),
      ],
      'meta' => [
        'entity_type' => Page::ENTITY_TYPE_ID,
        'entity_id' => $page->id(),
        'label' => $page->label(),
        ApiAutoSaveController::AUTO_SAVE_KEY => AutoSaveManager::getAutoSaveKey($page),
      ],
    ];
    self::assertEquals([
      'errors' => [
        $access_error($inaccessible_page_one),
        $access_error($inaccessible_page_two),
      ],
    ], $response_content);

    // Nothing went live; every draft survived.
    $page_one_id = $inaccessible_page_one->id();
    $page_two_id = $inaccessible_page_two->id();
    $article_id = $accessible_article->id();
    self::assertNotNull($page_one_id);
    self::assertNotNull($page_two_id);
    self::assertNotNull($article_id);
    $page_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    self::assertSame('Publish Access Denied Page One', $page_storage->loadUnchanged($page_one_id)?->label());
    self::assertSame('Publish Access Denied Page Two', $page_storage->loadUnchanged($page_two_id)?->label());
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    self::assertSame('Publish Access Allowed Article', $node_storage->loadUnchanged($article_id)?->label());
    self::assertSame(\array_keys($auto_save_data), \array_keys($autoSave->getAllAutoSaveList(FALSE, FALSE)));
  }

  private function assertSiteHomepage(string $path): void {
    self::assertEquals($path, $this->config('system.site')->get('page.front'));
  }

  /**
   * A publish names the workspace and lists the reviewed changes, or is a 400.
   *
   * Both body fields are required, so a body without them publishes nothing.
   * That includes the 1.x per-item shape, `key => {data_hash}`, which has
   * neither field: the workspace is the unit of publish and the body carries
   * no item selection.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
   */
  public function testPublishRequiresWorkspaceAndPendingChanges(): void {
    $this->setUpCurrentUser(permissions: [AutoSaveManager::PUBLISH_PERMISSION, 'bypass node access', 'view any workspace', 'edit any workspace']);
    $node = $this->stageArticleDraft(AutoSaveWorkspace::ID, 'Staged title');
    $key = \sprintf('%s:node:%d:en', AutoSaveWorkspace::ID, $node->id());
    $reviewed = $this->reviewedChanges();
    self::assertSame([$key], \array_keys($reviewed));

    $bodies = [
      'empty body' => [[], 'Missing workspace'],
      '1.x per-item shape' => [[$key => ['data_hash' => $reviewed[$key]]], 'Missing workspace'],
      'workspace only' => [['workspace' => AutoSaveWorkspace::ID], 'Missing pendingChanges'],
      'pendingChanges only' => [['pendingChanges' => $reviewed], 'Missing workspace'],
    ];
    foreach ($bodies as $case => [$body, $expected_message]) {
      $this->startNewRequest();
      $request = $this->sessionRequest('POST', Url::fromRoute('canvas.api.auto-save.post')->toString(), $body);
      // The OpenAPI request validator would refuse these bodies first; the
      // controller's own check is what is under test.
      $request->headers->set('X-NO-OPENAPI-VALIDATION', 'the controller check is under test');
      try {
        $this->request($request);
        self::fail(\sprintf('%s: expected a 400.', $case));
      }
      catch (BadRequestHttpException $e) {
        self::assertSame($expected_message, $e->getMessage(), $case);
      }
      self::assertSame('Live title', $this->liveTitle($node), \sprintf('%s: nothing was published.', $case));
    }

    $response = $this->publishReviewed(AutoSaveWorkspace::ID, $reviewed);
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame('Staged title', $this->liveTitle($node));
  }

  /**
   * Discarding a draft needs update access to the entity.
   *
   * The user can view the article but not edit it, so discarding its draft is
   * refused and the draft is kept.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::delete()
   */
  public function testDiscardRequiresUpdateAccess(): void {
    $this->setUpCurrentUser(permissions: [AutoSaveManager::PUBLISH_PERMISSION, 'access content', 'view any workspace', 'edit any workspace']);
    $node = $this->stageArticleDraft(AutoSaveWorkspace::ID, 'Staged title');
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    $has_draft = static fn (): bool => $workspace_manager->executeInWorkspace(AutoSaveWorkspace::ID, static fn (): bool => !$auto_save_manager->getAutoSaveEntity($node)->isEmpty());
    self::assertTrue($has_draft());

    $denied = FALSE;
    try {
      $this->startNewRequest();
      $this->request($this->sessionRequest('DELETE', Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()])->toString()));
    }
    catch (AccessDeniedHttpException) {
      $denied = TRUE;
    }

    self::assertTrue($denied, 'Discarding without update access is refused.');
    self::assertTrue($has_draft(), 'The draft is kept.');
  }

  /**
   * CONCERN: discarding an entity the user cannot see answers 404.
   *
   * The publishable list is filtered by 'view label', so a draft the user may
   * not see is reported as not found, and kept. Passes today; documents the
   * boundary next to ::testDiscardRequiresUpdateAccess().
   */
  public function testDiscardOfHiddenEntityIsNotFound(): void {
    $this->setUpCurrentUser(permissions: [AutoSaveManager::PUBLISH_PERMISSION, 'view any workspace', 'edit any workspace']);
    $node = $this->stageUnpublishedArticleDraft(AutoSaveWorkspace::ID, 'Staged title');

    $this->startNewRequest();
    $response = $this->request($this->sessionRequest('DELETE', Url::fromRoute('canvas.api.auto-save.delete', ['entity_type' => 'node', 'entity' => $node->id()])->toString()));

    self::assertSame(Response::HTTP_NOT_FOUND, $response->getStatusCode());
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    self::assertCount(1, $auto_save_manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE), 'The draft is kept.');
  }

}
