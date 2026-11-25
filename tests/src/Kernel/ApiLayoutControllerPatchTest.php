<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\AutoSave\Workspace\AutoSaveWorkspace;
use Drupal\canvas\Controller\ErrorCodesEnum;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\EventSubscriber\ApiExceptionSubscriber;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\canvas\Plugin\DataType\ComputedUrlWithQueryString;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\ImageItemOverride;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\Storage\ComponentTreeLoader;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Routing\RouteMatch;
use Drupal\Core\Routing\RouteProviderInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\file\FileInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\media\Entity\Media;
use Drupal\media\MediaInterface;
use Drupal\node\Entity\Node;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Routing\Route;

/**
 * Tests Api Layout Controller Patch.
 *
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::patch
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('#slow')]
final class ApiLayoutControllerPatchTest extends ApiLayoutControllerTestBase {

  use CanvasFieldTrait;
  use AutoSaveRequestTestTrait;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->container->get(ModuleInstallerInterface::class)->install(['system', 'block']);
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.theme')->set('default', 'stark')->save();

    (new CanvasTestSetup())->setup(TRUE);
    $this->setUpCurrentUser([], [
      'administer url aliases',
      PageRegion::ADMIN_PERMISSION,
      'edit any article content',
    ]);
  }

  /**
 * Tests entity access required.
 */
  #[DataProvider('providerEntityTypes')]
  public function testEntityAccessRequired(string $entity_type): void {
    $this->setUpCurrentUser([], [
      'administer url aliases',
    ]);

    $entity = $this->getTestEntity($entity_type);
    $admin_permission = self::getAdminPermission($entity);
    $this->expectException(AccessDeniedHttpException::class);
    $this->expectExceptionMessage("The '$admin_permission' permission is required.");

    $this->request(Request::create($this->getLayoutUrl($entity)->toString(), method: 'PATCH', content: json_encode([
      'layout' => [
        [
          'nodeType' => 'region',
          'name' => 'Content',
          'components' => [],
          'id' => 'content',
        ],
      ],
    ] + $this->getPatchContentsDefaults([$entity]), JSON_THROW_ON_ERROR)));
  }

  public function testDynamicSourceUpdate(): void {
    $contentTemplate = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($contentTemplate instanceof ContentTemplate);
    \assert($this->previewEntity instanceof Node);
    $revision_log_message = 'I always add a log message.';
    $this->previewEntity->setRevisionLogMessage($revision_log_message);
    $preview_entity_title = 'My dynamic title';
    $this->previewEntity->set('title', $preview_entity_title);
    $this->previewEntity->save();
    $this->setUpCurrentUser([], [self::getAdminPermission($contentTemplate), 'edit any article content']);

    $uuid1 = '5f71027b-d9d3-4f3d-8990-a6502c0ba676';
    $uuid2 = 'e8c95423-4f22-4210-8707-08bade75ff22';
    $components = [
      [
        // Add a component with only static property sources.
        'uuid' => $uuid1,
        'component_id' => 'sdc.canvas_test_sdc.my-hero',
        'component_version' => 'a681ae184a8f6b7f',
        'inputs' => [
          'heading' => 'hello, world!',
          'subheading' => 'this is a subheading',
          'cta1href' => ['uri' => 'https://drupal.org'],
        ],
      ],
      // Add a component with a pre-existing entity field prop source to ensure
      // it also is rendered and resolved correctly.
      [
        'uuid' => $uuid2,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => '8c01a2bdb897a810',
        'inputs' => [
          'text' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
          ],
          'element' => 'h1',
        ],
      ],
    ];
    $contentTemplate->setComponentTree($components)->save();
    // @todo Remove this in favor of using ContribStrictConfigSchemaTestTrait in https://www.drupal.org/project/canvas/issues/3531679
    self::assertCount(0, $contentTemplate->getTypedData()->validate());

    $assertResponse = function (Response $response, string $expected_heading, $expected_subheading, $expected_text) use ($uuid1, $uuid2) {
      $data = $this->decodeResponse($response);
      self::assertEquals($expected_heading, $data['model'][$uuid1]['resolved']['heading']);
      self::assertEquals($expected_subheading, $data['model'][$uuid1]['resolved']['subheading']);
      self::assertEquals('https://drupal.org', $data['model'][$uuid1]['resolved']['cta1href']);
      self::assertSame($expected_text, $data['model'][$uuid2]['resolved']['text']);
      self::assertCount(1, $this->cssSelect('[data-component-id="canvas_test_sdc:my-hero"]'));
      self::assertSame($expected_heading, (string) $this->cssSelect('[data-component-id="canvas_test_sdc:my-hero"] h1')[0]);
      self::assertSame($expected_subheading, (string) $this->cssSelect('[data-component-id="canvas_test_sdc:my-hero"] p')[0]);
      self::assertCount(1, $this->cssSelect('h1[data-component-id="canvas_test_sdc:heading"]'));
      self::assertSame($expected_text, (string) $this->cssSelect('h1[data-component-id="canvas_test_sdc:heading"]')[0]);
    };
    $url = $this->getLayoutUrl($contentTemplate)->toString();
    $response = $this->request(Request::create($url));
    $assertResponse($response, 'hello, world!', 'this is a subheading', $preview_entity_title);

    $preview_entity_title = 'New title for the article';
    \assert($this->previewEntity instanceof Node);
    $this->previewEntity->set('title', $preview_entity_title)->save();

    // PATCH the model updating 2 of the 3 properties to dynamic sources.
    $data = $this->decodeResponse($response);
    self::assertArrayHasKey('model', $data);
    self::assertIsArray($data['model']);
    $new_model = $data['model'][$uuid1];
    $new_model['source']['heading'] = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $new_model['source']['subheading'] = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝revision_log␞␟value',
    ];
    // The client should set the `resolved` value of a entity field prop sources
    // to NULL because it cannot resolve them.
    $new_model['resolved']['subheading'] = NULL;
    $new_model['resolved']['heading'] = NULL;
    $updatedHeroClientData = [
      'model' => $new_model,
      'componentType' => 'sdc.canvas_test_sdc.my-hero@a681ae184a8f6b7f',
      'componentInstanceUuid' => $uuid1,
    ] + $this->getPatchContentsDefaults([$contentTemplate]);
    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($updatedHeroClientData, JSON_THROW_ON_ERROR)));
    $assertResponse($response, $preview_entity_title, $revision_log_message, $preview_entity_title);

    // Ensure the correct values are returned from a GET request after the PATCH
    // request.
    $url = $this->getLayoutUrl($contentTemplate)->toString();
    $response = $this->request(Request::create($url));
    $assertResponse($response, $preview_entity_title, $revision_log_message, $preview_entity_title);

    // PATCH the subheading to use a different dynamic source.
    $data = $this->decodeResponse($response);
    self::assertArrayHasKey('model', $data);
    self::assertIsArray($data['model']);
    $new_model = $data['model'][$uuid1];
    $new_model['source']['subheading'] = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $new_model['resolved']['subheading'] = NULL;
    $new_model['resolved']['heading'] = NULL;
    $updatedHeroClientData = [
      'model' => $new_model,
      'componentType' => 'sdc.canvas_test_sdc.my-hero@a681ae184a8f6b7f',
      'componentInstanceUuid' => $uuid1,
    ] + $this->getPatchContentsDefaults([$contentTemplate]);
    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($updatedHeroClientData, JSON_THROW_ON_ERROR)));
    $assertResponse($response, $preview_entity_title, $preview_entity_title, $preview_entity_title);
  }

  /**
   * Tests invalid.
   *
   * @param class-string<\Throwable> $exception
   */
  #[DataProvider('providerInvalid')]
  public function testInvalid(string $message, string $exception, array $content): void {
    $this->expectException($exception);
    $this->expectExceptionMessage($message);
    if (isset($content['autoSaves'])) {
      unset($content['autoSaves']);
      $content += $this->getClientAutoSaves([Node::load(1)]);
    }
    $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1', method: 'PATCH', server: [
      'CONTENT_TYPE' => 'application/json',
      'HTTP_X_NO_OPENAPI_VALIDATION' => 'turned off because we want to validate the prod response here',
    ], content: \json_encode($content, JSON_FORCE_OBJECT | JSON_THROW_ON_ERROR)));
  }

  public static function providerInvalid(): iterable {
    yield 'no component instance uuid' => [
      'Missing componentInstanceUuid',
      BadRequestHttpException::class,
      [],
    ];
    yield 'no component type' => [
      'Missing componentType',
      BadRequestHttpException::class,
      [
        'componentInstanceUuid' => 'e8c95423-4f22-4210-8707-08bade75ff22',
      ],
    ];
    yield 'no model' => [
      'Missing model',
      BadRequestHttpException::class,
      [
        'componentInstanceUuid' => 'e8c95423-4f22-4210-8707-08bade75ff22',
        'componentType' => 'sdc.canvas_test_sdc.image@fb40be57bd7e0973',
      ],
    ];
    yield 'No such component in model' => [
      'No such component in model: e8c95423-4f22-4210-8707-08bade75ff22',
      NotFoundHttpException::class,
      [
        'componentInstanceUuid' => 'e8c95423-4f22-4210-8707-08bade75ff22',
        'componentType' => 'sdc.canvas_test_sdc.image@fb40be57bd7e0973',
        'model' => [],
        'autoSaves' => [],
        'clientInstanceId' => 'sample-client-id',
      ],
    ];
    yield 'No such component' => [
      'No such component: garry_sensible_jeans',
      NotFoundHttpException::class,
      [
        'componentInstanceUuid' => CanvasTestSetup::UUID_STATIC_IMAGE,
        'componentType' => 'garry_sensible_jeans@jean_shorts',
        'model' => [],
        'autoSaves' => [],
        'clientInstanceId' => 'sample-client-id',
      ],
    ];
    yield 'No version provided' => [
      'Missing version for component sdc.canvas_test_sdc.image',
      NotFoundHttpException::class,
      [
        'componentInstanceUuid' => CanvasTestSetup::UUID_STATIC_IMAGE,
        'componentType' => 'sdc.canvas_test_sdc.image',
        'model' => [],
        'autoSaves' => [],
        'clientInstanceId' => 'sample-client-id',
      ],
    ];
    yield 'Invalid version provided' => [
      'No such version hamster for component sdc.canvas_test_sdc.image',
      NotFoundHttpException::class,
      [
        'componentInstanceUuid' => CanvasTestSetup::UUID_STATIC_IMAGE,
        'componentType' => 'sdc.canvas_test_sdc.image@hamster',
        'model' => [],
        'autoSaves' => [],
        'clientInstanceId' => 'sample-client-id',
      ],
    ];
  }

  /**
   * Tests PATCH against the single "content" region.
   */
  #[DataProvider('providerValid')]
  public function test(string $entity_type, bool $withAutoSave): void {
    $entity = $this->getTestEntity($entity_type);
    $url = $this->getLayoutUrl($entity)->toString();
    $this->setUpCurrentUser([], [
      'administer url aliases',
      self::getAdminPermission($entity),
    ]);
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);

    // Setup additional nesting of components.
    $tree_loader = $this->container->get(ComponentTreeLoader::class);
    \assert($tree_loader instanceof ComponentTreeLoader);
    $tree = $tree_loader->load($entity);
    $static_image = $tree->getComponentTreeItemByUuid(CanvasTestSetup::UUID_STATIC_IMAGE);
    \assert($static_image instanceof ComponentTreeItem);
    $static_image->set('parent_uuid', CanvasTestSetup::UUID_ALL_SLOTS_EMPTY);
    $static_image->set('slot', 'content');
    // We need to make sure the delta order reflects that parents come before
    // children otherwise this will happen on POST and create an auto-save entry.
    $image_delta = $tree->getComponentTreeDeltaByUuid(CanvasTestSetup::UUID_STATIC_IMAGE);
    $parent_delta = $tree->getComponentTreeDeltaByUuid(CanvasTestSetup::UUID_ALL_SLOTS_EMPTY);
    \assert($image_delta !== NULL);
    \assert($parent_delta !== NULL);
    $values = $tree->getValue();
    $values = [
      ...\array_slice($values, 0, $image_delta),
      ...\array_slice($values, $image_delta + 1, $parent_delta - $image_delta),
      ...\array_slice($values, $image_delta, 1),
      ...\array_slice($values, $parent_delta + 1),
    ];
    if ($entity instanceof FieldableEntityInterface) {
      $tree->setValue($values);
    }
    else {
      $entity->setComponentTree($values);
    }

    $entity->save();

    // Load the test data from the layout controller.
    $response = $this->parentRequest(Request::create($url));
    $this->assertResponseAutoSaves($response, [$entity]);
    $content = $response->getContent();
    self::assertIsString($content);
    $data = $this->decodeResponse($response);
    if ($entity instanceof Node) {
      // Check that the client only receives field data they have access to.
      // @see ApiLayoutController::filterFormValues()
      $expected_entity_form_fields = [
        'changed',
        'field_hero[0][target_id]',
        'field_hero[0][alt]',
        'field_hero[0][width]',
        'field_hero[0][height]',
        'field_hero[0][fids][0]',
        'field_hero[0][display]',
        'field_hero[0][description]',
        'field_hero[0][upload]',
        'media_image_field[media_library_selection]',
        'path[0][alias]',
        'path[0][source]',
        'path[0][langcode]',
        'title[0][value]',
        'langcode[0][value]',
        'revision',
      ];
      if (version_compare(\Drupal::VERSION, '11.4', '>=')) {
        // Drupal 11.4 dropped the langcode element from the path (alias) widget.
        $expected_entity_form_fields = \array_values(\array_diff($expected_entity_form_fields, ['path[0][langcode]']));
      }
      $this->assertSame($expected_entity_form_fields, \array_keys($data['entity_form_fields']));
    }

    $model = $data['model'];

    if ($withAutoSave) {
      // Perform a POST first to trigger the auto-save manager being called.
      // This will not result in an auto-save entry because the content is the
      // same as the saved version.
      $response = $this->request(Request::create($url, method: 'POST', content: $this->filterLayoutForPost($content)));
      $this->assertResponseAutoSaves($response, [$entity]);
      self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
      self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());
    }

    // Update the image.
    $media = \Drupal::entityTypeManager()->getStorage('media')->loadByProperties(['name' => 'Hero image']);
    self::assertCount(1, $media);
    $media = reset($media);
    \assert($media instanceof MediaInterface);

    // Make sure the current value isn't the same media ID.
    self::assertNotEmpty($model[CanvasTestSetup::UUID_STATIC_IMAGE]['resolved']['image']);
    self::assertNotEquals($media->id(), $model[CanvasTestSetup::UUID_STATIC_IMAGE]['resolved']['image']);

    // Now patch the layout.
    $new_model = $model[CanvasTestSetup::UUID_STATIC_IMAGE];
    // Reference a new media entity.
    $new_model['source']['image']['value'] = $media->id();
    $updateImageClientData = [
      'model' => $new_model,
      'componentType' => 'sdc.canvas_test_sdc.image@fb40be57bd7e0973',
      'componentInstanceUuid' => CanvasTestSetup::UUID_STATIC_IMAGE,
    ] + $this->getPatchContentsDefaults([$entity]);
    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($updateImageClientData, JSON_THROW_ON_ERROR)));

    // The new model should contain the updated value.
    $data = self::decodeResponse($response);
    $this->assertResponseAutoSaves($response, [$entity]);
    // The updated preview should reference the new image.
    $file = $media->get('field_media_image')->entity;
    \assert($file instanceof FileInterface);
    $fileUri = $file->getFileUri();
    \assert(\is_string($fileUri));
    $image = $media->get('field_media_image')->get(0);
    \assert($image instanceof ImageItemOverride);
    $image_url = $image->get('src_with_alternate_widths');
    self::assertInstanceOf(ComputedUrlWithQueryString::class, $image_url);
    self::assertEquals($image_url->getValue()->getGeneratedUrl(), $data['model'][CanvasTestSetup::UUID_STATIC_IMAGE]['resolved']['image']['src']);
    // The computed `src` field property is just an alias for
    // `src_with_alternate_widths`.
    $src = $image->get('src');
    self::assertInstanceOf(ComputedUrlWithQueryString::class, $src);
    self::assertEquals($src->getValue()->getGeneratedUrl(), $data['model'][CanvasTestSetup::UUID_STATIC_IMAGE]['resolved']['image']['src']);

    self::assertFalse($autoSave->getAutoSaveEntity($entity)->isEmpty());

    // Check that the content region is structured correctly.
    $content = $this->getRegion('content');
    self::assertNotNull($content);
    $contentElements = $this->getComponentInstances($content);
    self::assertCount(8, $contentElements);

    // There should be two images originating from media items.
    $images = (new Crawler($data['html']))->filter('img')->extract(['src']);
    self::assertEquals([
      // @see \Drupal\Tests\canvas\TestSite\CanvasTestSetup::UUID_STATIC_IMAGE
      Media::load(3)?->field_media_image->src_with_alternate_widths->getGeneratedUrl(),
      // @see \Drupal\Tests\canvas\TestSite\CanvasTestSetup::UUID_STATIC_IMAGE2
      // @see \Drupal\Tests\canvas\TestSite\CanvasTestSetup::UUID_MEDIA_IMAGE4
      Media::load(4)?->field_media_image->src_with_alternate_widths->getGeneratedUrl(),
    ], $images);

    unset($updateImageClientData['clientInstanceId']);
    $updateImageClientData += $this->getPatchContentsDefaults([$entity]);
    $this->assertRequestAutoSaveConflict(Request::create($url, method: 'PATCH', content: \json_encode($updateImageClientData, JSON_THROW_ON_ERROR)));
  }

  public static function providerValid(): iterable {
    foreach (['node', ContentTemplate::ENTITY_TYPE_ID] as $entity_type) {
      yield "$entity_type: fresh state" => [$entity_type, FALSE];
      yield "$entity_type: existing auto-save" => [$entity_type, TRUE];
    }
  }

  /**
   * A PATCH on a page variant accepts entity field prop sources.
   *
   * Page variant trees have no host entity, but a pasted component may carry
   * an entity field prop source; input conversion falls back to an empty
   * stand-in entity instead of failing with a 500.
   *
   * @see \Drupal\canvas\Entity\PageVariant::createEmptyTargetEntity()
   */
  public function testPageVariantEntityFieldPropSource(): void {
    $variant = $this->getTestEntity(PageVariant::ENTITY_TYPE_ID);
    \assert($variant instanceof PageVariant);
    // Place a heading component next to the "Page content" marker.
    $heading_uuid = '99cca6bb-4b98-42a2-97fe-e7dbc7268c26';
    $values = $variant->getComponentTree()->getValue();
    $values[] = [
      'uuid' => $heading_uuid,
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'component_version' => '8c01a2bdb897a810',
      'inputs' => [
        'text' => 'hello, world!',
        'element' => 'h1',
      ],
    ];
    $variant->setComponentTree($values)->save();

    $this->setUpCurrentUser([], [self::getAdminPermission($variant)]);
    $url = $this->getLayoutUrl($variant)->toString();
    $response = $this->request(Request::create($url));
    $data = $this->decodeResponse($response);

    // Point the heading's text at an entity field, as a paste from a page
    // brings along.
    $new_model = $data['model'][$heading_uuid];
    $new_model['source']['text'] = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:canvas_page␝title␞␟value',
    ];
    $new_model['resolved']['text'] = NULL;
    $patch = [
      'model' => $new_model,
      'componentType' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'componentInstanceUuid' => $heading_uuid,
    ] + $this->getPatchContentsDefaults([$variant]);
    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch, JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // The entity field prop source is stored in the auto-saved tree.
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $autoSaved = $autoSave->getAutoSaveEntity($variant)->entity;
    self::assertInstanceOf(PageVariant::class, $autoSaved);
    $item = $autoSaved->getComponentTree()->getComponentTreeItemByUuid($heading_uuid);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    $inputs = $item->getInputs();
    self::assertIsArray($inputs);
    self::assertSame(PropSource::EntityField->value, $inputs['text']['sourceType'] ?? NULL);
    self::assertSame('ℹ︎␜entity:canvas_page␝title␞␟value', $inputs['text']['expression'] ?? NULL);
  }

  /**
   * Tests PATCH with component evolution cleaning up orphaned children.
   *
   * When a component has slots removed from its definition and a published
   * page has children in those slots, a PATCH request should clean up orphaned
   * children before saving the auto-save data.
   *
   * This test creates a component with 2 slots and tests:
   * 1. Removing one slot (2 slots → 1 slot) - one child should be removed
   * 2. Removing the remaining slot (1 slot → 0 slots) - remaining child removed
   *
   * This reproduces the scenario where:
   * 1. Page is published with component version A (has slots) + children in slots
   * 2. Component definition is updated - slot is removed (creates version B)
   * 3. User opens Canvas, auto-update of instances occur, and user makes a prop edit, triggering PATCH
   * 4. Orphaned slot children have to be cleaned up
   * 5. Publishing succeeds
   */
  public function testPatchCleansUpOrphanedChildrenOnComponentEvolution(): void {
    $this->setUpCurrentUser([], [
      'edit any article content',
      JavaScriptComponent::ADMIN_PERMISSION,
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);

    // Create a JS component with TWO slots: 'description' and 'sidebar'.
    $code_component = JavaScriptComponent::create([
      'machineName' => 'test-patch-slot-removal',
      'name' => 'Test Patch Slot Removal',
      'status' => TRUE,
      'props' => [
        'title' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Example title'],
        ],
      ],
      'slots' => [
        'description' => [
          'title' => 'Description',
          'examples' => ['<p>Example description</p>'],
        ],
        'sidebar' => [
          'title' => 'Sidebar',
          'examples' => ['<p>Example sidebar</p>'],
        ],
      ],
      'js' => [
        'original' => 'console.log("Test")',
        'compiled' => 'console.log("Test")',
      ],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
      'dataDependencies' => [],
    ]);
    self::assertCount(0, $code_component->getTypedData()->validate());
    self::assertSame(SAVED_NEW, $code_component->save());

    // Get the version from the Component entity.
    $component = Component::load('js.test-patch-slot-removal');
    \assert($component instanceof Component);
    $version_with_two_slots = $component->getActiveVersion();

    // Create a published node with the component and children in BOTH slots.
    $parent_uuid = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890';
    $child_in_description_uuid = 'f0e1d2c3-b4a5-4789-8fed-cba987654321';
    $child_in_sidebar_uuid = 'c3d4e5f6-a7b8-4901-bcde-f23456789012';
    $node = Node::create([
      'type' => 'article',
      'title' => 'Test Node with Component',
      'status' => TRUE,
      'field_canvas_demo' => [
        [
          'uuid' => $parent_uuid,
          'component_id' => 'js.test-patch-slot-removal',
          'component_version' => $version_with_two_slots,
          'inputs' => [
            'title' => 'Parent component title',
          ],
        ],
        [
          'uuid' => $child_in_description_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => 'Child in description slot',
          ],
          'parent_uuid' => $parent_uuid,
          'slot' => 'description',
        ],
        [
          'uuid' => $child_in_sidebar_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => 'Child in sidebar slot',
          ],
          'parent_uuid' => $parent_uuid,
          'slot' => 'sidebar',
        ],
      ],
    ]);
    self::assertCount(0, $node->getTypedData()->validate());
    $node->save();

    // Verify node is published with 3 components (parent + 2 children).
    self::assertTrue($node->isPublished());
    $tree = $node->get('field_canvas_demo')->getValue();
    self::assertCount(3, $tree, 'Published node should have parent and two children');

    $url = $this->getLayoutUrl($node)->toString();
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);

    // Remove the 'description' slot, keeping 'sidebar'.
    $code_component->set('slots', [
      'sidebar' => [
        'title' => 'Sidebar',
        'examples' => ['<p>Example sidebar</p>'],
      ],
    ]);
    self::assertCount(0, $code_component->getTypedData()->validate());
    self::assertSame(SAVED_UPDATED, $code_component->save());

    // Reload to get the new version.
    $component = Component::load('js.test-patch-slot-removal');
    \assert($component instanceof Component);
    $version_with_one_slot = $component->getActiveVersion();
    self::assertNotSame($version_with_two_slots, $version_with_one_slot);

    // Verify no auto-save exists before GET.
    self::assertTrue($autoSave->getAutoSaveEntity($node)->isEmpty(), 'No auto-save should exist before GET');

    // GET to retrieve the model structure.
    // This should create an auto-save because the tree was modified (orphaned
    // child in description slot removed).
    $response = $this->request(Request::create($url));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $data = self::decodeResponse($response);

    // Verify auto-save was created during GET (due to component evolution).
    self::assertFalse($autoSave->getAutoSaveEntity($node)->isEmpty(), 'Auto-save should be created during GET when tree is modified');
    self::assertArrayHasKey('autoSaves', $data, 'Response should include autoSaves data');
    $nodeAutoSaveKey = AutoSaveManager::getAutoSaveKey($node);
    self::assertArrayHasKey($nodeAutoSaveKey, $data['autoSaves'], 'autoSaves should include the node');

    // Verify the auto-save created during GET has the orphan removed.
    $autoSavedNodeFromGet = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($autoSavedNodeFromGet instanceof Node);
    $getAutoSaveTree = $autoSavedNodeFromGet->get('field_canvas_demo')->getValue();
    self::assertCount(2, $getAutoSaveTree, 'Auto-save from GET should have parent + sidebar child (description child removed)');
    $getUuids = array_column($getAutoSaveTree, 'uuid');
    self::assertContains($parent_uuid, $getUuids);
    self::assertContains($child_in_sidebar_uuid, $getUuids);
    self::assertNotContains($child_in_description_uuid, $getUuids, 'Child in description slot should be removed by GET');

    // PATCH with the new version.
    self::assertArrayHasKey($parent_uuid, $data['model']);
    $new_model = $data['model'][$parent_uuid];
    $new_model['source']['title']['value'] = 'Title after removing description slot';
    $new_model['resolved']['title'] = 'Title after removing description slot';

    // Use the autoSaves from the GET response since an auto-save now exists.
    $patchData = [
      'model' => $new_model,
      'componentType' => "js.test-patch-slot-removal@{$version_with_one_slot}",
      'componentInstanceUuid' => $parent_uuid,
      'autoSaves' => $data['autoSaves'],
      'clientInstanceId' => 'test-client-id',
    ];

    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patchData, JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Verify auto-save still has 2 components (parent + sidebar child).
    // The description child should remain removed.
    self::assertFalse($autoSave->getAutoSaveEntity($node)->isEmpty());
    $autoSavedNode = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($autoSavedNode instanceof Node);
    $autoSaveTree = $autoSavedNode->get('field_canvas_demo')->getValue();
    self::assertCount(2, $autoSaveTree, 'Auto-save should have parent + sidebar child after removing description slot');
    $uuids = array_column($autoSaveTree, 'uuid');
    self::assertContains($parent_uuid, $uuids);
    self::assertContains($child_in_sidebar_uuid, $uuids);
    self::assertNotContains($child_in_description_uuid, $uuids, 'Child in description slot should be removed');

    // Publish and verify.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), \sprintf(
      'Phase 1 publish failed. Response: %s',
      $response->getContent()
    ));
    self::assertNotNull($node->id());
    $updatedNode = $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage('node')
      ->loadUnchanged($node->id());
    \assert($updatedNode instanceof Node);
    $finalTree = $updatedNode->get('field_canvas_demo')->getValue();
    self::assertCount(2, $finalTree, 'Published node should have parent + sidebar child');
    self::assertCount(0, $updatedNode->getTypedData()->validate());

    // Remove all remaining slots.
    $code_component->set('slots', []);
    self::assertCount(0, $code_component->getTypedData()->validate());
    self::assertSame(SAVED_UPDATED, $code_component->save());

    // Reload to get the new version.
    $component = Component::load('js.test-patch-slot-removal');
    \assert($component instanceof Component);
    $version_with_no_slots = $component->getActiveVersion();
    self::assertNotSame($version_with_one_slot, $version_with_no_slots);

    // GET to retrieve the model structure.
    // This should update the auto-save because the tree was modified again
    // (orphaned child in sidebar slot removed).
    $response = $this->request(Request::create($url));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $data = self::decodeResponse($response);

    // Verify auto-save was updated during GET (due to component evolution).
    self::assertFalse($autoSave->getAutoSaveEntity($node)->isEmpty(), 'Auto-save should exist after GET');
    $autoSavedNodeFromGet2 = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($autoSavedNodeFromGet2 instanceof Node);
    $get2AutoSaveTree = $autoSavedNodeFromGet2->get('field_canvas_demo')->getValue();
    self::assertCount(1, $get2AutoSaveTree, 'Auto-save from GET should have only parent (sidebar child removed)');
    self::assertSame($parent_uuid, $get2AutoSaveTree[0]['uuid']);

    // PATCH with the new version.
    self::assertArrayHasKey($parent_uuid, $data['model']);
    $new_model = $data['model'][$parent_uuid];
    $new_model['source']['title']['value'] = 'Title after removing all slots';
    $new_model['resolved']['title'] = 'Title after removing all slots';

    // Use the autoSaves from the GET response since an auto-save exists.
    $patchData = [
      'model' => $new_model,
      'componentType' => "js.test-patch-slot-removal@{$version_with_no_slots}",
      'componentInstanceUuid' => $parent_uuid,
      'autoSaves' => $data['autoSaves'],
      'clientInstanceId' => 'test-client-id-phase2',
    ];

    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patchData, JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // Verify auto-save still has only 1 component (parent only).
    // The sidebar child should remain removed.
    self::assertFalse($autoSave->getAutoSaveEntity($node)->isEmpty());
    $autoSavedNode = $autoSave->getAutoSaveEntity($node)->entity;
    \assert($autoSavedNode instanceof Node);
    $autoSaveTree = $autoSavedNode->get('field_canvas_demo')->getValue();
    self::assertCount(1, $autoSaveTree, 'Auto-save should only have parent after removing all slots');
    self::assertSame($parent_uuid, $autoSaveTree[0]['uuid']);
    self::assertSame('js.test-patch-slot-removal', $autoSaveTree[0]['component_id']);

    // Publish and verify.
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode(), \sprintf(
      'Phase 2 publish failed. Response: %s',
      $response->getContent()
    ));
    self::assertNotNull($node->id());
    $updatedNode = $this->container->get(EntityTypeManagerInterface::class)
      ->getStorage('node')
      ->loadUnchanged($node->id());
    \assert($updatedNode instanceof Node);
    $finalTree = $updatedNode->get('field_canvas_demo')->getValue();
    self::assertCount(1, $finalTree, 'Published node should only have parent after all slots removed');
    self::assertSame($parent_uuid, $finalTree[0]['uuid']);
    self::assertCount(0, $updatedNode->getTypedData()->validate());
  }

  /**
   * A Live content template edited inside a workspace stages as a fallback row.
   *
   * Config has no workspace-aware storage, so each auto-save is a fallback
   * row in the workspace's collection. Live is untouched, only the Canvas
   * preview reads the draft, the starting point stays stable across
   * auto-saves, and discarding removes the row.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::retainFallbackDraft()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::loadUnchangedBase()
   */
  public function testWorkspaceStagedContentTemplate(): void {
    $this->setUpCurrentUser([], [
      'administer url aliases',
      ContentTemplate::ADMIN_PERMISSION,
      'edit any article content',
      // Writing into a named workspace needs `update` access to it.
      // @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
      'edit any workspace',
    ]);
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    $template_id = 'node.article.teaser';
    $heading_uuid = '99cca6bb-4b98-42a2-97fe-e7dbc7268c26';
    // No active workspace: a Live save.
    ContentTemplate::create([
      'id' => $template_id,
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'teaser',
      'status' => TRUE,
      'component_tree' => [
        [
          'uuid' => $heading_uuid,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => '8c01a2bdb897a810',
          'inputs' => [
            'text' => 'hello, world!',
            'element' => 'h1',
          ],
        ],
      ],
    ])->save();
    Workspace::create(['id' => 'stage', 'label' => 'Stage'])->save();
    $live_heading = static function () use ($storage, $template_id): ?string {
      $live = $storage->loadUnchanged($template_id);
      \assert($live instanceof ContentTemplate);
      return $live->getComponentTree()->first()?->getInputs()['text'] ?? NULL;
    };

    $this->previewEntity = Node::load(1);
    $workspace_manager->executeInWorkspace('stage', function () use ($template_id, $heading_uuid, $live_heading, $workspace_manager): void {
      $template = ContentTemplate::load($template_id);
      \assert($template instanceof ContentTemplate);
      $key = AutoSaveManager::getAutoSaveKey($template);
      $url = $this->getLayoutUrl($template)->toString();
      $autoSave = $this->container->get(AutoSaveManager::class);
      \assert($autoSave instanceof AutoSaveManager);
      $fallback_store = $this->container->get(AutoSaveFallbackStore::class);
      $fallback_key = AutoSaveFallbackStore::targetKey($template);

      $response = $this->parentRequest(Request::create($url));
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      $this->assertResponseAutoSaves($response, [$template]);
      $data = self::decodeResponse($response);
      $starting_point = $data['autoSaves'][$key]['autoSaveStartingPoint'];
      self::assertNotEmpty($starting_point);
      self::assertTrue($autoSave->getAutoSaveEntity($template)->isEmpty());
      $patch = function (string $text) use ($data, $heading_uuid, $template): array {
        $model = $data['model'][$heading_uuid];
        $model['resolved']['text'] = $text;
        return [
          'model' => $model,
          'componentType' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
          'componentInstanceUuid' => $heading_uuid,
        ] + $this->getPatchContentsDefaults([$template]);
      };

      // The draft is a fallback row in the workspace; Live is untouched.
      $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch('Staged heading'), JSON_THROW_ON_ERROR)));
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      self::assertSame($starting_point, self::decodeResponse($response)['autoSaves'][$key]['autoSaveStartingPoint']);
      self::assertNotNull($fallback_store->getDraft('stage', $fallback_key));
      self::assertNull($fallback_store->getDraft(AutoSaveWorkspace::ID, $fallback_key));
      self::assertSame('hello, world!', $live_heading());
      $draft = $autoSave->getAutoSaveEntity($template)->entity;
      self::assertInstanceOf(ContentTemplate::class, $draft);
      self::assertSame('Staged heading', $draft->getComponentTree()->first()?->getInputs()['text'] ?? NULL);
      self::assertSame($starting_point, $autoSave->getClientAutoSaveData($template)['autoSaveStartingPoint']);
      self::assertArrayHasKey($key, $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

      // Only the Canvas preview reads the draft: the teaser renders the Live
      // template on any route, inside and outside the workspace.
      $node = Node::load(1);
      \assert($node instanceof Node);
      $render_teaser = function () use ($node): string {
        $build = $this->container->get(EntityTypeManagerInterface::class)->getViewBuilder('node')->view($node, 'teaser');
        return (string) $this->container->get('renderer')->renderInIsolation($build);
      };
      self::assertStringContainsString('hello, world!', $render_teaser());
      self::assertStringNotContainsString('Staged heading', $render_teaser());
      self::assertStringNotContainsString('Staged heading', $workspace_manager->executeOutsideWorkspace($render_teaser));

      // Another auto-save keeps the starting point.
      $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch('Staged heading again'), JSON_THROW_ON_ERROR)));
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      self::assertSame($starting_point, self::decodeResponse($response)['autoSaves'][$key]['autoSaveStartingPoint']);
      $draft = $autoSave->getAutoSaveEntity($template)->entity;
      self::assertInstanceOf(ContentTemplate::class, $draft);
      self::assertSame('Staged heading again', $draft->getComponentTree()->first()?->getInputs()['text'] ?? NULL);

      // Back to the Live values means no pending change.
      $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch('hello, world!'), JSON_THROW_ON_ERROR)));
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      self::assertTrue($autoSave->getAutoSaveEntity($template)->isEmpty());
      self::assertArrayNotHasKey($key, $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));

      // Discarding removes the row and leaves Live alone.
      $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch('Staged again'), JSON_THROW_ON_ERROR)));
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      self::assertFalse($autoSave->getAutoSaveEntity($template)->isEmpty());
      $autoSave->delete($template);
      self::assertTrue($autoSave->getAutoSaveEntity($template)->isEmpty());
      self::assertNull($fallback_store->getDraft('stage', $fallback_key));
      self::assertSame('hello, world!', $live_heading());
      self::assertArrayNotHasKey($key, $autoSave->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE));
    });
  }

  /**
   * A layout PATCH in another workspace gets the 409 lock error body.
   *
   * The JSON error carries EntityLockedInAnotherWorkspace and the owning
   * workspace, the owner keeps its draft, and the refused workspace is left
   * with no partial draft. A staged config translation shares the parent's
   * lock, so a workspace holding only the translation draft also refuses the
   * parent's PATCH.
   *
   * @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber::onException()
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::getFallbackDraftOwningWorkspaceId()
   */
  public function testWorkspaceStagedContentTemplateLockedInAnotherWorkspace(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['language']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    // Adding the first language only invalidates the container; rebuild so the
    // config manager knows the `language.fr` collection.
    $this->container->get('kernel')->rebuildContainer();
    $this->setUpCurrentUser([], [
      'administer url aliases',
      ContentTemplate::ADMIN_PERMISSION,
      'edit any article content',
      // Writing into a named workspace needs `update` access to it.
      // @see \Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber
      'edit any workspace',
    ]);
    $workspace_manager = $this->container->get(WorkspaceManagerInterface::class);
    \assert($workspace_manager instanceof WorkspaceManagerInterface);
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $fallback_store = $this->container->get(AutoSaveFallbackStore::class);
    \assert($fallback_store instanceof AutoSaveFallbackStore);
    $template_id = 'node.article.teaser';
    $heading_uuid = '99cca6bb-4b98-42a2-97fe-e7dbc7268c26';
    // No active workspace: a Live save.
    ContentTemplate::create([
      'id' => $template_id,
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'teaser',
      'status' => TRUE,
      'component_tree' => [
        [
          'uuid' => $heading_uuid,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => '8c01a2bdb897a810',
          'inputs' => [
            'text' => 'hello, world!',
            'element' => 'h1',
          ],
        ],
      ],
    ])->save();
    Workspace::create(['id' => 'stage', 'label' => 'Stage'])->save();
    Workspace::create(['id' => 'other', 'label' => 'Other'])->save();
    $this->previewEntity = Node::load(1);
    $template = ContentTemplate::load($template_id);
    \assert($template instanceof ContentTemplate);
    $url = $this->getLayoutUrl($template)->toString();
    $fallback_key = AutoSaveFallbackStore::targetKey($template);
    $override_key = 'staged_language_config_override:fr.' . $template->getConfigDependencyName();

    // The session carries the active workspace between requests, as it does
    // for the UI. Attaching it to each request lets the negotiator read it.
    // @see \Drupal\workspaces\Negotiator\SessionWorkspaceNegotiator
    $session = $this->container->get('session');
    $patch_request = function (string $workspace_id, string $text) use ($url, $session, $workspace_manager, $heading_uuid, $template): Response {
      // Activate the workspace as the canvas.api.workspaces.activate route
      // does, then stay in it for the requests.
      // @see \Drupal\canvas\Controller\ApiWorkspaceController::activate()
      $workspace = Workspace::load($workspace_id);
      self::assertInstanceOf(Workspace::class, $workspace);
      $workspace_manager->setActiveWorkspace($workspace);
      $request = Request::create($url);
      $request->setSession($session);
      $response = $this->parentRequest($request);
      self::assertSame(Response::HTTP_OK, $response->getStatusCode());
      $data = self::decodeResponse($response);
      $model = $data['model'][$heading_uuid];
      $model['resolved']['text'] = $text;
      $request = Request::create($url, method: 'PATCH', content: \json_encode([
        'model' => $model,
        'componentType' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
        'componentInstanceUuid' => $heading_uuid,
      ] + $this->getPatchContentsDefaults([$template]), JSON_THROW_ON_ERROR));
      $request->setSession($session);
      $request->headers->set(WorkspaceRequestSubscriber::HEADER, $workspace_id);
      $request->headers->set('Content-Type', 'application/json');
      // The request helper passes catch: FALSE to the HTTP kernel, so the
      // exception surfaces here and ApiExceptionSubscriber never runs. Call
      // the subscriber directly to assert the response body it builds. Its
      // route gate reads the current route match, which is reset with the
      // request stack, so give it a route match for this route.
      try {
        return $this->parentRequest($request);
      }
      catch (WorkspaceEntityLockedException $e) {
        $route = $this->container->get(RouteProviderInterface::class)->getRouteByName('canvas.api.layout.patch.content_template');
        \assert($route instanceof Route);
        $route_match = new RouteMatch('canvas.api.layout.patch.content_template', $route, [], []);
        $subscriber = new ApiExceptionSubscriber(
          $route_match,
          $this->container->get(ConfigFactoryInterface::class),
          $this->container->get(AccountProxyInterface::class),
        );
        $event = new ExceptionEvent($this->container->get(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST, $e);
        $subscriber->onException($event);
        self::assertTrue($event->hasResponse());
        return $event->getResponse();
      }
      finally {
        $workspace_manager->switchToLive();
      }
    };

    // Stage a draft in `stage` through the API.
    $response = $patch_request('stage', 'Staged heading');
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertNotNull($fallback_store->getDraft('stage', $fallback_key));

    // The same PATCH in `other` is refused with the lock error body; `stage`
    // keeps its draft and `other` has none.
    $response = $patch_request('other', 'Other heading');
    self::assertSame(Response::HTTP_CONFLICT, $response->getStatusCode());
    $errors = self::decodeResponse($response)['errors'];
    self::assertSame(ErrorCodesEnum::EntityLockedInAnotherWorkspace->value, $errors[0]['code']);
    self::assertSame(['id' => 'stage', 'label' => 'Stage'], $errors[0]['meta']['workspace']);
    self::assertNotNull($fallback_store->getDraft('stage', $fallback_key));
    self::assertSame([], $fallback_store->getAllDrafts('other'));

    // Turn it around: `stage` discards the parent draft and stages only the
    // fr translation. A parent PATCH from `other` must still be refused, with
    // no partial parent draft landing.
    $workspace_manager->executeInWorkspace('stage', function () use ($autoSave, $template): void {
      $autoSave->delete($template);
      $override = $template->getTranslation('fr');
      $override->setData('component_tree', $template->get('component_tree'));
      $autoSave->saveEntity($override);
    });
    self::assertNull($fallback_store->getDraft('stage', $fallback_key));
    self::assertNotNull($fallback_store->getDraft('stage', $override_key));

    $response = $patch_request('other', 'Other heading');
    self::assertSame(Response::HTTP_CONFLICT, $response->getStatusCode());
    $errors = self::decodeResponse($response)['errors'];
    self::assertSame(ErrorCodesEnum::EntityLockedInAnotherWorkspace->value, $errors[0]['code']);
    self::assertSame(['id' => 'stage', 'label' => 'Stage'], $errors[0]['meta']['workspace']);
    self::assertSame([], $fallback_store->getAllDrafts('other'), 'The refused PATCH left no partial draft.');
    self::assertNotNull($fallback_store->getDraft('stage', $override_key), 'The owner keeps its translation draft.');
  }

}
