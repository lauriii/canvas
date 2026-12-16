<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Editor\RefusalCode;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Exception\RefusalException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\SampleEntityGenerator;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\Core\Url;
use Drupal\file\FileInterface;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\link\LinkItemInterface;
use Drupal\link\LinkTitleVisibility;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

/**
 * Tests Api Layout Controller Get.
 *
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::get
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('#slow')]
class ApiLayoutControllerGetTest extends ApiLayoutControllerTestBase {

  private const string PUBLISHED_PAGE_TITLE = 'Published version';
  private const string AUTO_SAVE_PAGE_TITLE = 'Auto-save version';
  private const string LAYOUT_GET_WITH_QUERY_ARGUMENT_URI_PATTERN = '%s?%s=%s';

  use ConstraintViolationsTestTrait;
  use OpenApiSpecTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    // Allows format=uri to be stored using URI field type.
    'canvas_test_storable_prop_shape_alter',
    'sdc_test',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->container->get(ModuleInstallerInterface::class)->install(['system']);
    (new CanvasTestSetup())->setup(TRUE);
    $this->setUpCurrentUser([], ['edit any article content']);
  }

  /**
 * Tests empty.
 */
  #[DataProvider('providerEntityTypes')]
  public function testEmpty(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $url = $this->getLayoutUrl($entity);
    $response = $this->request(Request::create($url->toString()));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());
    $this->assertResponseAutoSaves($response, [$entity]);
  }

  /**
   * @see \Drupal\canvas\Entity\ContentTemplate
   */
  public function testRenderDynamic(): void {
    $contentTemplate = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($contentTemplate instanceof ContentTemplate);

    $top_level_component_uuid = '5f71027b-d9d3-4f3d-8990-a6502c0ba676';
    $nested_component_uuid = '8caf6e23-8fb4-4524-bdb6-f57a2a6e7859';
    // Add a heading populated by an entity field prop source using the `title`
    // field.
    $components = [
      [
        'uuid' => $top_level_component_uuid,
        'component_id' => 'sdc.canvas_test_sdc.props-slots',
        'component_version' => '0e79e884426a53ae',
        'inputs' => [
          'heading' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
          ],
        ],
      ],
      [
        'uuid' => $nested_component_uuid,
        'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
        'component_version' => 'd34b93534777207a',
        'inputs' => [
          'heading' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
          ],
        ],
        'slot' => 'the_body',
        'parent_uuid' => $top_level_component_uuid,
      ],
    ];
    $contentTemplate->setComponentTree($components)->save();
    // @todo Remove this in favor of using ContribStrictConfigSchemaTestTrait in https://www.drupal.org/project/canvas/issues/3531679
    self::assertCount(0, $contentTemplate->getTypedData()->validate(), (string) $contentTemplate->getTypedData()->validate());
    $get_layout_api_request = Request::create($this->getLayoutUrl($contentTemplate)->toString());
    $this->setUpCurrentUser([], [self::getAdminPermission($contentTemplate)]);

    // Local helper to check these are in sync/contain the expected title:
    // - entity label
    // - `model` in API response
    // - `html` in API.
    $title_matches_resolved_and_html = function (string $expected_title, JsonResponse $response) use ($top_level_component_uuid, $nested_component_uuid) {
      // Current preview entity label MUST match the expected title.
      self::assertSame($expected_title, $this->previewEntity?->label());
      // The `model` of the layout API response MUST contain the expected title.
      self::assertSame($expected_title, static::decodeResponse($response)['model'][$top_level_component_uuid]['resolved']['heading']);
      self::assertSame($expected_title, static::decodeResponse($response)['model'][$nested_component_uuid]['resolved']['heading']);
      // The `html` of the layout API response MUST render the expected title in
      // the both the top-level and nested component.
      self::assertCount(1, $this->cssSelect('[data-component-id="canvas_test_sdc:props-slots"]'));
      // Make sure we match only the h1 that is direct the child of the component
      // so don't match the one in the nested component.
      self::assertSame($expected_title, (string) $this->cssSelect('[data-component-id="canvas_test_sdc:props-slots"] > h1')[0]);
      self::assertCount(1, $this->cssSelect('[data-component-id="canvas_test_sdc:props-slots"] [data-component-id="canvas_test_sdc:props-no-slots"]'));
      self::assertSame($expected_title, (string) $this->cssSelect('[data-component-id="canvas_test_sdc:props-slots"] [data-component-id="canvas_test_sdc:props-no-slots"] > h1')[0]);
    };

    // Assert the original resolved entity field prop source + resulting HTML.
    $response = $this->request($get_layout_api_request);
    self::assertInstanceOf(JsonResponse::class, $response);
    $title_matches_resolved_and_html('Canvas Needs This For The Time Being', $response);

    // Updating the title of the preview entity must propagate throughout.
    \assert($this->previewEntity instanceof Node);
    $this->previewEntity->set('title', 'New title for preview')->save();
    $response = $this->request($get_layout_api_request);
    self::assertInstanceOf(JsonResponse::class, $response);
    $title_matches_resolved_and_html('New title for preview', $response);
  }

  /**
   * Tests the layout exposes only the single "content" region.
   */
  #[DataProvider('providerEntityTypes')]
  public function test(string $entity_type): void {
    // The client-side representation contains only the "content" region; page
    // variants render the surrounding chrome and are edited separately.
    $entity = $this->getTestEntity($entity_type);
    $admin_permission = self::getAdminPermission($entity);
    $this->setUpCurrentUser([], [$admin_permission, ComponentStyles::USE_PERMISSION, ComponentStyles::CUSTOM_PERMISSION]);

    $this->assertRegions(1, $entity);
    /** @var \Drupal\canvas\AutoSave\AutoSaveManager $autoSave */
    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());

    $url = $this->getLayoutUrl($entity);

    $original_entity = $entity::load($entity->id());
    \assert($original_entity instanceof $entity);
    // Update the title.
    if ($original_entity instanceof Node) {
      $new_title = $this->getRandomGenerator()->sentences(10);
      $original_entity->setTitle($new_title);
      // Note we use a string here.
      $original_entity->set('status', '1');
      $autoSave->saveEntity($original_entity);
    }

    $response = $this->request(Request::create($url->toString()));
    $this->assertResponseAutoSaves($response, [$original_entity]);

    // Extract HTML from JSON response for title assertion.
    $expected_title = match(TRUE) {
      ContentTemplate::ENTITY_TYPE_ID === $entity_type && $this->previewEntity instanceof ContentEntityInterface => $this->previewEntity->label(),
      default => $original_entity->label(),
    };
    $this->assertTitle($expected_title . " | Drupal");

    $json = static::decodeResponse($response);
    self::assertArrayHasKey('layout', $json);
    self::assertCount(1, $json['layout']);
    self::assertSame(CanvasPageVariant::MAIN_CONTENT_REGION, $json['layout'][0]['id']);
    self::assertArrayHasKey('model', $json);
    if ($original_entity instanceof Node) {
      \assert(isset($new_title));
      self::assertEquals($new_title, $json['entity_form_fields']['title[0][value]']);
    }
    elseif ($original_entity instanceof PageVariant) {
      // Config entities have no entity form, but the generic layout endpoint
      // keeps the response shape uniform.
      self::assertSame([], $json['entity_form_fields']);
    }
    else {
      self::assertArrayNotHasKey('entity_form_fields', $json);
    }

    // Test that saving the exact values as the stored/live node, no auto-saves
    // remain.
    $original_entity = $entity::load($entity->id());
    \assert($original_entity instanceof $entity);
    $autoSave->saveEntity($original_entity);
    $response = $this->request(Request::create($url->toString()));
    $this->assertResponseAutoSaves($response, [$original_entity]);
  }

  protected function assertRegions(int $count, EntityInterface $entity): NodeInterface {
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $url = $this->getLayoutUrl($entity);
    $response = $this->request(Request::create($url->toString()));
    $json = static::decodeResponse($response);
    $this->assertArrayHasKey('layout', $json);
    $this->assertCount($count, $json['layout']);
    self::assertArrayHasKey('html', $json);
    self::assertArrayHasKey('translations', $json);
    self::assertArrayHasKey('available', $json['translations']);
    self::assertIsArray($json['translations']['available']);
    $content = $this->getRegion('content');
    $this->assertNotNull($content);

    // The layout serves only the single "content" region.
    $region = $json['layout'][0];
    $this->assertArrayHasKey('nodeType', $region);
    $this->assertSame('region', $region['nodeType']);
    $this->assertArrayHasKey('id', $region);
    $this->assertSame(CanvasPageVariant::MAIN_CONTENT_REGION, $region['id']);
    $this->assertArrayHasKey('name', $region);
    $this->assertSame('Content', $region['name']);
    $this->assertArrayHasKey('components', $region);

    // The user may change the region's structure and all styles.
    $this->assertDataCompliesWithApiSpecification($json['capabilities'], 'LayoutCapabilities');
    self::assertSame([CanvasPageVariant::MAIN_CONTENT_REGION => ['structure' => TRUE]], $json['capabilities']['regions']);
    self::assertSame(['use' => TRUE, 'custom' => TRUE], $json['capabilities']['style']);
    // The bundle is not translatable, so it may link to patterns.
    self::assertSame(['link' => TRUE], $json['capabilities']['patterns']);

    // A page variant is seeded with only the "Page content" marker; the rest
    // of this method asserts the CanvasTestSetup node tree.
    if ($entity instanceof PageVariant) {
      self::assertCount(1, $region['components']);
      self::assertSame('component', $region['components'][0]['nodeType']);
      self::assertStringStartsWith(Marker::PAGE_CONTENT_COMPONENT_ID . '@', $region['components'][0]['type']);
      // The marker may not be removed, duplicated or copied.
      self::assertSame([
        $region['components'][0]['uuid'] => ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => FALSE],
      ], $json['capabilities']['nodes']);
      return $node;
    }

    // Every component instance may be removed, duplicated and copied.
    self::assertSame(\array_fill_keys([
      CanvasTestSetup::UUID_TWO_COLUMN_UUID,
      CanvasTestSetup::UUID_STATIC_IMAGE,
      CanvasTestSetup::UUID_STATIC_CARD1,
      CanvasTestSetup::UUID_CODE_COMPONENT,
      CanvasTestSetup::UUID_ALL_SLOTS_EMPTY,
      CanvasTestSetup::UUID_STATIC_CARD2,
      CanvasTestSetup::UUID_STATIC_CARD3,
      CanvasTestSetup::UUID_STATIC_IMAGE2,
    ], ['remove' => TRUE, 'duplicate' => TRUE, 'copy' => TRUE]), $json['capabilities']['nodes']);

    $this->assertSame([
      [
        'uuid' => CanvasTestSetup::UUID_TWO_COLUMN_UUID,
        'nodeType' => 'component',
        'type' => 'sdc.canvas_test_sdc.two_column@f90c1f6cfb2fc04a',
        'name' => NULL,
        'slots' => [
          [
            'id' => CanvasTestSetup::UUID_TWO_COLUMN_UUID . '/column_one',
            'name' => 'column_one',
            'nodeType' => 'slot',
            'components' => [
              [
                'uuid' => CanvasTestSetup::UUID_STATIC_IMAGE,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.image@fb40be57bd7e0973',
                'name' => NULL,
                'slots' => [],
              ],
              [
                'uuid' => CanvasTestSetup::UUID_STATIC_CARD1,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.my-hero@a681ae184a8f6b7f',
                'name' => NULL,
                'slots' => [],
              ],
              [
                'uuid' => CanvasTestSetup::UUID_CODE_COMPONENT,
                'nodeType' => 'component',
                'type' => 'js.test-code-component@36a8cee6a86c3d8d',
                'name' => NULL,
                'slots' => [],
              ],
              [
                'uuid' => CanvasTestSetup::UUID_ALL_SLOTS_EMPTY,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.one_column@80cc82f44d0a94f2',
                'name' => NULL,
                'slots' => [
                  [
                    'id' => CanvasTestSetup::UUID_ALL_SLOTS_EMPTY . '/content',
                    'name' => 'content',
                    'nodeType' => 'slot',
                    'components' => [],
                  ],
                ],
              ],
            ],
          ],
          [
            'id' => CanvasTestSetup::UUID_TWO_COLUMN_UUID . '/column_two',
            'name' => 'column_two',
            'nodeType' => 'slot',
            'components' => [
              [
                'uuid' => CanvasTestSetup::UUID_STATIC_CARD2,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.my-hero@a681ae184a8f6b7f',
                'name' => NULL,
                'slots' => [],
              ],
              [
                'uuid' => CanvasTestSetup::UUID_STATIC_CARD3,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.my-hero@a681ae184a8f6b7f',
                'name' => NULL,
                'slots' => [],
              ],
              [
                'uuid' => CanvasTestSetup::UUID_STATIC_IMAGE2,
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.image@fb40be57bd7e0973',
                'name' => 'Magnificent image!',
                'slots' => [],
              ],
            ],
          ],
        ],
      ],
    ], $region['components']);

    self::assertIsArray($json);
    if ($entity instanceof NodeInterface) {
      $this->assertArrayHasKey('entity_form_fields', $json);
      $this->assertSame($node->label(), $json['entity_form_fields']['title[0][value]']);
    }

    self::assertEquals([
      'resolved' => [
        'heading' => 'Canvas Needs This For The Time Being',
        'cta1href' => 'https://drupal.org',
      ],
      'source' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
        'cta1href' => [
          'sourceType' => 'static:field_item:link',
          'value' => [
            'uri' => 'https://drupal.org',
            'options' => [],
          ],
          'expression' => 'ℹ︎link␟url',
          'sourceTypeSettings' => [
            'instance' => [
              'title' => LinkTitleVisibility::Disabled->value,
              'link_type' => LinkItemInterface::LINK_GENERIC,
            ],
          ],
        ],
      ],
    ], $json['model'][CanvasTestSetup::UUID_STATIC_CARD2]);
    return $node;
  }

  public function testStatusFlags(): void {
    $this->setUpCurrentUser(permissions: [Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);

    $request = Request::create('/canvas/api/v0/content/canvas_page', 'POST', [], [], [], ['CONTENT_TYPE' => 'application/json'], json_encode(['clientInstanceId' => 'test-123'], JSON_THROW_ON_ERROR));
    $content = $this->parentRequest($request)->getContent();

    self::assertIsString($content);
    $entity_id = (int) json_decode($content, TRUE)['entity_id'];
    $entity = Page::load($entity_id);
    self::assertInstanceOf(Page::class, $entity);
    $this->assertStatusFlags($entity, TRUE, FALSE, FALSE);

    $entity->set('title', 'Here we go')->save();
    $this->assertStatusFlags($entity, FALSE, FALSE, FALSE);

    $entity->setPublished()->save();
    $this->assertStatusFlags($entity, FALSE, TRUE, FALSE);

    $contentTemplate = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($contentTemplate instanceof ContentTemplate);
    self::assertFalse($contentTemplate->status());
    $this->setUpCurrentUser([], [self::getAdminPermission($contentTemplate)]);
    $this->assertStatusFlags($contentTemplate, TRUE, NULL, NULL);

    $contentTemplate->setStatus(TRUE)->save();
    $this->assertStatusFlags($contentTemplate, FALSE, NULL, NULL);
  }

  /**
   * Tests the page variant that renders a content entity.
   */
  public function testPageVariant(): void {
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $url = $this->getLayoutUrl($node)->toString();

    // Core block layout renders the page: no variant.
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertNull($json['resolvedPageVariant']);
    self::assertNull($json['pageVariant']);

    // The site default variant renders the page. This user may edit the node,
    // but not the variant: only the variant's ID is sent.
    $variant = $this->getTestEntity(PageVariant::ENTITY_TYPE_ID);
    $this->config('canvas.settings')->set(PageVariant::DEFAULT_SETTING, $variant->id())->save();
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame('test_variant', $json['resolvedPageVariant']);
    self::assertSame(['id' => 'test_variant'], $json['pageVariant']);

    // A user who may also edit the variant gets its label and editor link.
    $this->setUpCurrentUser([], ['edit any article content', PageVariant::ADMIN_PERMISSION]);
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([
      'id' => 'test_variant',
      'label' => 'Test variant',
      'links' => [
        CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/editor/page_variant/test_variant',
      ],
    ], $json['pageVariant']);
  }

  /**
   * Tests the regions for the exposed slots of a template's page variant.
   *
   * @see \Drupal\canvas\Entity\ContentTemplate::getVariantSlotFillsFor()
   */
  public function testVariantSlotRegions(): void {
    $template = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($template instanceof ContentTemplate);
    $this->setUpCurrentUser([], [self::getAdminPermission($template)]);
    $host_uuid = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
    $variant = PageVariant::create([
      'id' => 'with_slots',
      'label' => 'With slots',
      'component_tree' => [
        [
          'uuid' => $host_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => '0e79e884426a53ae',
          'inputs' => ['heading' => 'Variant host'],
        ],
        [
          'uuid' => 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => Component::load(Marker::PAGE_CONTENT_COMPONENT_ID)?->getActiveVersion(),
          'parent_uuid' => $host_uuid,
          'slot' => 'the_body',
          'inputs' => [],
        ],
      ],
      'exposed_slots' => [
        'hero' => [
          'component_uuid' => $host_uuid,
          'slot_name' => 'the_footer',
          'label' => 'Hero band',
        ],
      ],
    ]);
    $variant->save();
    $fill_uuid = 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f';
    $template->set('variant_slot_fills', [
      'hero' => [
        [
          'uuid' => $fill_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
          'component_version' => 'd34b93534777207a',
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
          ],
        ],
      ],
    ]);
    $template->save();
    $url = $this->getLayoutUrl($template)->toString();

    // Without an explicitly selected variant, the template fills no slots, and
    // its kept fill is reported.
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([CanvasPageVariant::MAIN_CONTENT_REGION], \array_column($json['layout'], 'id'));
    self::assertSame([], $json['variantSlots']);
    self::assertSame(['hero'], $json['unmatchedVariantSlotFills']);
    self::assertArrayNotHasKey($fill_uuid, $json['model']);

    // With the variant selected explicitly, each of its exposed slots is a
    // region holding the template's fill, which binds the preview entity's
    // fields. The preview renders the fill in the variant's slot.
    $template->set('page_variant', 'with_slots')->save();
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([CanvasPageVariant::MAIN_CONTENT_REGION, 'variant-slot-hero'], \array_column($json['layout'], 'id'));
    self::assertSame('Hero band', $json['layout'][1]['name']);
    self::assertSame([$fill_uuid], \array_column($json['layout'][1]['components'], 'uuid'));
    self::assertSame($this->previewEntity?->label(), $json['model'][$fill_uuid]['resolved']['heading']);
    self::assertSame([
      'variant-slot-hero' => [
        'slot' => 'hero',
        'label' => 'Hero band',
        'slotName' => 'the_footer',
        'componentUuid' => $host_uuid,
      ],
    ], $json['variantSlots']);
    self::assertSame([], $json['unmatchedVariantSlotFills']);
    self::assertMatchesRegularExpression(
      \sprintf('/<!-- canvas-start-%s -->.*%s.*<!-- canvas-end-%s -->/s', $fill_uuid, \preg_quote((string) $this->previewEntity?->label(), '/'), $fill_uuid),
      (string) $json['html'],
    );

    // A PATCH of a component instance in a fill updates that fill in the
    // template's draft.
    $title_expression = 'ℹ︎␜entity:node:article␝title␞␟value';
    $revision_log_expression = 'ℹ︎␜entity:node:article␝revision_log␞␟value';
    $fill_model = $json['model'][$fill_uuid];
    $fill_model['source']['heading']['expression'] = $revision_log_expression;
    $fill_model['resolved']['heading'] = NULL;
    $this->request(Request::create($url, method: 'PATCH', content: \json_encode([
      'model' => $fill_model,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
      'componentInstanceUuid' => $fill_uuid,
      'clientInstanceId' => $this->randomString(100),
    ] + $this->getClientAutoSaves([$template]), JSON_THROW_ON_ERROR)));
    $fill_heading_expression = function () use ($template): ?string {
      $draft = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($template)->entity;
      self::assertInstanceOf(ContentTemplate::class, $draft);
      $fill = $draft->getVariantSlotFills()['hero'] ?? NULL;
      return $fill?->getValue()[0]['inputs']['heading']['expression'];
    };
    self::assertSame($revision_log_expression, $fill_heading_expression());

    // The layout POST accepts the region back: emptying it drops the fill in
    // the template's draft, so the slot renders its default content.
    $body = \json_decode($this->filterLayoutForPost(\json_encode($json, JSON_THROW_ON_ERROR)), TRUE);
    $fill_components = $body['layout'][1]['components'];
    $body['layout'][1]['components'] = [];
    $body = $this->getClientAutoSaves([$template]) + $body;
    $this->request(Request::create($url, method: 'POST', content: \json_encode($body, JSON_THROW_ON_ERROR)));
    self::assertNull($fill_heading_expression());
    self::assertSame(['hero'], \array_keys(ContentTemplate::load($template->id())?->getVariantSlotFills() ?? []));

    // Putting a component instance in the region fills the slot again, with
    // the instance as the POST models it.
    $body['layout'][1]['components'] = $fill_components;
    $body = $this->getClientAutoSaves([$template]) + $body;
    $this->request(Request::create($url, method: 'POST', content: \json_encode($body, JSON_THROW_ON_ERROR)));
    self::assertSame($title_expression, $fill_heading_expression());
    $draft = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($template)->entity;
    self::assertInstanceOf(ContentTemplate::class, $draft);

    // A region for a slot that the variant does not expose is refused.
    $body = $this->getClientAutoSaves([$draft]) + $body;
    $body['layout'][1]['id'] = 'variant-slot-gone';
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($body, JSON_THROW_ON_ERROR)));
      self::fail('Expected the layout carrying an unknown region to be rejected.');
    }
    catch (RefusalException $exception) {
      self::assertSame(RefusalCode::RegionsNoLongerEditable, $exception->getRefusalCode());
    }
  }

  /**
   * Tests hasUnsavedStatusChange flag for unpublish/publish operations.
   */
  public function testHasUnsavedStatusChange(): void {
    $this->setUpCurrentUser(permissions: [Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);
    $autoSaveManager = $this->container->get(AutoSaveManager::class);
    \assert($autoSaveManager instanceof AutoSaveManager);

    // Published page unpublished via auto-save.
    $published_page = Page::create([
      'title' => 'Published Page',
      'status' => TRUE,
    ]);
    $published_page->save();
    $this->assertStatusFlags($published_page, FALSE, TRUE, FALSE);

    // Unpublish the published page via auto-save.
    $published_page->setUnpublished();
    $autoSaveManager->saveEntity($published_page);
    // isNew=FALSE (not a draft), isPublished=FALSE (auto-saved unpublished),
    // hasUnsavedStatusChange=TRUE (auto-save has different status than original).
    $this->assertStatusFlags($published_page, FALSE, FALSE, TRUE);

    // Reverting unpublish operation.
    $published_page->setPublished();
    $autoSaveManager->saveEntity($published_page);
    // hasUnsavedStatusChange should be FALSE when auto-save matches original.
    $this->assertStatusFlags($published_page, FALSE, TRUE, FALSE);

    // Unpublished page (published then unpublished).
    $unpublished_page = Page::create([
      'title' => 'Unpublished Page',
      'status' => TRUE,
    ]);
    $unpublished_page->save();
    $unpublished_page->setNewRevision(TRUE);
    $unpublished_page->setUnpublished();
    $unpublished_page->save();
    // Unpublished page without auto-save should not have unsaved status change.
    $this->assertStatusFlags($unpublished_page, FALSE, FALSE, FALSE);

    // Publishing unpublished page via auto-save.
    $unpublished_page->setPublished();
    $autoSaveManager->saveEntity($unpublished_page);
    // isNew=FALSE (not a draft, was published before),
    // isPublished=TRUE (auto-saved published),
    // hasUnsavedStatusChange=TRUE (auto-save has different status than original).
    $this->assertStatusFlags($unpublished_page, FALSE, TRUE, TRUE);

    // Non-status field changes don't trigger hasUnsavedStatusChange.
    $test_page = Page::create([
      'title' => 'Test Page',
      'status' => TRUE,
    ]);
    $test_page->save();
    $this->assertStatusFlags($test_page, FALSE, TRUE, FALSE);

    // Change only the title via auto-save (no status change).
    $test_page->set('title', 'Updated Title');
    $autoSaveManager->saveEntity($test_page);
    // hasUnsavedStatusChange should still be FALSE.
    $this->assertStatusFlags($test_page, FALSE, TRUE, FALSE);

    // Clearing auto-save resets hasUnsavedStatusChange.
    $test_page->setUnpublished();
    $autoSaveManager->saveEntity($test_page);
    $this->assertStatusFlags($test_page, FALSE, FALSE, TRUE);

    $autoSaveManager->delete($test_page);
    $this->assertStatusFlags($test_page, FALSE, TRUE, FALSE);

    // Draft page with auto-saved published status.
    $draft_page = Page::create([
      'title' => self::NEW_PAGE_TITLE,
      'status' => FALSE,
    ]);
    $draft_page->save();
    $this->assertStatusFlags($draft_page, TRUE, FALSE, FALSE);

    // Set published status in auto-save for draft.
    $draft_page->setPublished();
    $autoSaveManager->saveEntity($draft_page);
    // isNew=TRUE (still a draft, never truly published),
    // isPublished=TRUE (auto-saved published),
    // hasUnsavedStatusChange=TRUE (auto-save has different status than original).
    $this->assertStatusFlags($draft_page, TRUE, TRUE, TRUE);
  }

  /**
   * Tests the `autoSaved` query argument in layout GET for Page entities.
   */
  #[TestWith([FALSE, self::PUBLISHED_PAGE_TITLE])]
  #[TestWith([TRUE, self::AUTO_SAVE_PAGE_TITLE])]
  public function testGetWithAutoSavedQueryArgument(
    bool $auto_saved,
    string $expected_title,
  ): void {
    // The `autoSaved` query argument and `updated` response property are gated
    // behind the `canvas_dev_cd` module.
    // @todo Remove in https://git.drupalcode.org/project/canvas/-/work_items/3591732
    $this->enableModules(['canvas_dev_cd']);

    $this->setUpCurrentUser(permissions: [Page::CREATE_PERMISSION, Page::EDIT_PERMISSION]);
    $autoSaveManager = $this->container->get(AutoSaveManager::class);
    \assert($autoSaveManager instanceof AutoSaveManager);

    $page = Page::create([
      'title' => self::PUBLISHED_PAGE_TITLE,
      'status' => TRUE,
      'components' => [],
    ]);
    $page->save();

    // Create an auto-save item that diverges from the published entity.
    $page->set('title', self::AUTO_SAVE_PAGE_TITLE);
    $page->setUnpublished();
    $autoSaveManager->saveEntity($page);
    $auto_save_entity = $autoSaveManager->getAutoSaveEntity($page);

    $url = $this->getLayoutUrl($page);
    $response = $this->request(Request::create(\sprintf(self::LAYOUT_GET_WITH_QUERY_ARGUMENT_URI_PATTERN, $url->toString(), ApiLayoutController::AUTO_SAVED_QUERY_KEY, ($auto_saved ? '1' : '0'))));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $decodedResponse = static::decodeResponse($response);

    self::assertStringContainsString($expected_title, $decodedResponse['html']);
    self::assertSame($expected_title, $decodedResponse['entity_form_fields']['title[0][value]']);
    self::assertSame(!$auto_saved, $decodedResponse['isPublished']);
    self::assertSame($auto_saved, $decodedResponse['hasUnsavedStatusChange']);
    self::assertSame($auto_saved ? $auto_save_entity->updated : $page->getChangedTime(), $decodedResponse['updated']);
  }

  private function assertStatusFlags(EntityInterface $entity, bool $isNew, ?bool $isPublished, ?bool $hasUnsavedStatusChange = NULL): void {
    $content = $this->parentRequest(Request::create($this->getLayoutUrl($entity)->toString()))->getContent();
    self::assertIsString($content);
    $json = json_decode($content, TRUE);
    self::assertSame($isNew, $json['isNew']);
    self::assertSame($isPublished, $json['isPublished'] ?? NULL);
    if ($hasUnsavedStatusChange !== NULL) {
      self::assertSame($hasUnsavedStatusChange, $json['hasUnsavedStatusChange'] ?? FALSE);
    }
  }

  /**
   * Tests that auto-save entries with inaccessible fields do not cause errors.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::buildPreviewRenderable
   */
  public function testInaccessibleFieldsInAutoSave(): void {
    // Create a node to work with.
    $node = Node::create([
      'type' => 'article',
      'title' => 'Test Node',
    ]);
    $node->save();

    // Set up the current user without access to path field.
    $authenticated_role = $this->createRole(['edit any article content']);
    $limited_user = $this->createUser([], NULL, FALSE, ['roles' => [$authenticated_role]]);
    \assert($limited_user instanceof User);
    $this->setCurrentUser($limited_user);

    // Create an auto-save entry with a value for a field that the user doesn't have access to.
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);

    $node->set('path', ['alias' => '/test-path']);
    $autoSave->saveEntity($node);

    $url = Url::fromRoute('canvas.api.layout.get', [
      'entity' => $node->id(),
      'entity_type' => 'node',
    ]);

    // This should not throw an exception even though the auto-save data
    // contains a value for path field that the user doesn't have access to.
    $response = $this->request(Request::create($url->toString()));

    // Verify that the response is successful.
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // Check that the response contains the correct title.
    $json = static::decodeResponse($response);
    self::assertArrayHasKey('entity_form_fields', $json);
    self::assertEquals('Test Node', $json['entity_form_fields']['title[0][value]']);
    $entity_form_fields = $json['entity_form_fields'];
    // Expand form values from their respective element name, e.g.
    // ['title[0][value]' => 'Node title'] becomes
    // ['title' => ['value' => 'Node title']].
    // @see \Drupal\canvas\Controller\ApiLayoutController::getEntityData
    \parse_str(\http_build_query($entity_form_fields), $entity_form_fields);
    self::assertArrayNotHasKey('path', $entity_form_fields);
  }

  public function testFieldException(): void {
    $page_type = NodeType::create([
      'type' => 'page',
      'name' => 'Page',
    ]);
    $page_type->save();
    $node = Node::create([
      'type' => 'page',
      'title' => 'Test',
    ]);
    $node->save();
    /** @var \Drupal\canvas\Controller\ApiLayoutController $controller */
    $controller = \Drupal::classResolver(ApiLayoutController::class);
    $this->expectException(\LogicException::class);
    // @todo Fix in https://drupal.org/i/3498525 for testing a bundle where a
    //   canvas field is not present.
    // @see \Drupal\canvas\Storage\ComponentTreeLoader::getCanvasFieldName
    $this->expectExceptionMessage('For now Canvas only works if the entity is a canvas_page! Other entity types and bundles must use content templates for now, see https://drupal.org/i/3498525');
    $request = Request::create('/api/canvas/content/canvas_page/' . $node->id());
    $controller->get(request: $request, entity: $node);
  }

  /**
   * Data provider for testFieldAccess.
   *
   * @return array[]
   *   Test data with permissions and expected results.
   */
  public static function fieldAccessProvider(): array {
    return [
      'no_permissions' => [
        'permissions' => ['access content'],
        'exception_message' => "The 'edit canvas_page' permission is required.",
      ],
      'entity_edit_only' => [
        'permissions' => [Page::EDIT_PERMISSION],
        'exception_message' => 'You do not have permission to edit this field.',
      ],
      'field_edit_only' => [
        // @see \canvas_test_field_access_entity_field_access()
        'permissions' => ['edit canvas page components'],
        'exception_message' => "The 'edit canvas_page' permission is required.",
      ],
      'both_permissions' => [
        'permissions' => [Page::EDIT_PERMISSION, 'edit canvas page components'],
        'exception_message' => NULL,
      ],
    ];
  }

  /**
   * Tests field access for the Drupal Canvas API layout.
   */
  #[DataProvider('fieldAccessProvider')]
  public function testFieldAccess(array $permissions, ?string $exception_message): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_field_access']);
    $this->setUpCurrentUser([], $permissions);

    // Test field access using URL/request approach rather than directly calling controller
    // to ensure proper route resolution and access checking.
    $page = Page::create([
      'title' => 'Test page',
      'description' => 'This is a test page.',
      'components' => [
        [
          'uuid' => CanvasTestSetup::UUID_COMPONENT_SDC,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'inputs' => [
            'heading' => 'Welcome to the site!',
          ],
        ],
      ],
    ]);
    self::assertSame([], self::violationsToArray($page->validate()));
    $page->save();

    $url = Url::fromRoute('canvas.api.layout.get', [
      'entity' => $page->id(),
      'entity_type' => Page::ENTITY_TYPE_ID,
    ]);

    if ($exception_message !== NULL) {
      $this->expectException(AccessDeniedHttpException::class);
      $this->expectExceptionMessage($exception_message);
      $this->parentRequest(Request::create($url->toString()));
    }
    else {
      $response = $this->parentRequest(Request::create($url->toString()));
      $this->assertSame(Response::HTTP_OK, $response->getStatusCode());
    }
  }

  /**
   * Tests preview entity validation.
   *
   * @legacy-covers \Drupal\canvas\Routing\ContentTemplatePreviewEntityConverter
   */
  public function testPreviewEntityValidation(): void {
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION]);
    $node = Node::create([
      'type' => 'article',
      'title' => $this->randomMachineName(),
    ]);
    self::assertCount(0, $node->validate());
    $node->save();
    NodeType::create([
      'type' => 'page',
      'name' => 'Page',
    ])->save();
    $ineligible_preview_node = Node::create([
      'type' => 'page',
      'title' => $this->randomMachineName(),
    ]);
    self::assertCount(0, $ineligible_preview_node->validate());
    $ineligible_preview_node->save();
    $contentTemplate = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);

    // Existing node ID, but of invalid bundle.
    $bad_preview_url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $contentTemplate->id(),
      'preview_entity' => $ineligible_preview_node->id(),
    ]);
    try {
      $this->request(Request::create($bad_preview_url->toString()));
      $this->fail('Expected exception not thrown');
    }
    catch (ParamNotConvertedException $e) {
      self::assertSame('The "preview_entity" parameter was not converted because the `node` content entity with ID 5 is of the bundle `page`, should be `article`.', $e->getMessage());
    }

    // Non-existing node ID.
    $bad_preview_url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $contentTemplate->id(),
      'preview_entity' => 42,
    ]);
    try {
      $this->request(Request::create($bad_preview_url->toString()));
      $this->fail('Expected exception not thrown');
    }
    catch (ParamNotConvertedException $e) {
      self::assertSame('The "preview_entity" parameter was not converted because a `node` content entity with ID 42 does not exist.', $e->getMessage());
    }

    $url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $contentTemplate->id(),
      'entity_type' => ContentTemplate::ENTITY_TYPE_ID,
      'preview_entity' => $node->id(),
    ]);

    // Ensure that the user must have 'view' access to the preview entity.
    $node->setUnpublished()->save();
    try {
      $this->request(Request::create($url->toString()));
      $this->fail('Expected exception not thrown');
    }
    catch (CacheableAccessDeniedHttpException) {
    }

    $node->setPublished()->save();
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('node')->resetCache();
    $response = $this->request(Request::create($url->toString()));
    $this->assertEquals(200, $response->getStatusCode(), 'Response status code is 200 OK');
  }

  /**
   * Tests previewing a content template with the unsaved sample entity.
   *
   * @legacy-covers \Drupal\canvas\Routing\ContentTemplatePreviewEntityConverter
   * @legacy-covers \Drupal\canvas\Access\PreviewEntityViewAccessCheck
   * @legacy-covers \Drupal\canvas\SampleEntityGenerator
   * @legacy-covers \Drupal\canvas\PropSource\HostEntityUrlPropSource::evaluate
   */
  public function testSamplePreviewEntity(): void {
    $template = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($template instanceof ContentTemplate);
    $hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($hero instanceof Component);
    $hero_uuid = '0f3c9e52-8e0c-4a77-9d2a-4c1e8a35b8f1';
    $template->setComponentTree([
      [
        'uuid' => $hero_uuid,
        'component_id' => $hero->id(),
        'component_version' => $hero->getActiveVersion(),
        'inputs' => [
          'heading' => [
            'sourceType' => PropSource::EntityField->value,
            'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
          ],
          // The sample entity is unsaved, so it has no URL of its own.
          'cta1href' => [
            'sourceType' => PropSource::HostEntityUrl->value,
          ],
        ],
      ],
    ])->save();
    $url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $template->id(),
      'preview_entity' => SampleEntityGenerator::PREVIEW_ENTITY_ID,
    ])->toString();

    // This user may not view content: previewing with the sample entity
    // requires the permission to administer content templates instead.
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION]);
    $json = static::decodeResponse($this->request(Request::create($url)));
    $sample = $this->container->get(SampleEntityGenerator::class)->get('node', 'article');
    self::assertTrue($sample->isNew());
    // Field values of an unpublished entity would be hidden from this user.
    self::assertInstanceOf(NodeInterface::class, $sample);
    self::assertTrue($sample->isPublished());
    $sample_title = $sample->label();
    self::assertIsString($sample_title);
    self::assertNotSame('', $sample_title);
    $resolved = $json['model'][$hero_uuid]['resolved'];
    self::assertSame($sample_title, $resolved['heading']);
    // An unsaved host links to the front page.
    $front_url = Url::fromRoute('<front>')->setAbsolute()->toString();
    self::assertSame($front_url, $resolved['cta1href']);
    self::assertCount(1, $this->cssSelect(\sprintf('[data-component-id="canvas_test_sdc:my-hero"] a[href="%s"]', $front_url)));

    // The sample entity is generated once: the next preview shows the same
    // values.
    $json = static::decodeResponse($this->request(Request::create($url)));
    self::assertSame($sample_title, $json['model'][$hero_uuid]['resolved']['heading']);

    // The image field's sample value is a temporary file, which cron deletes.
    // A sample entity that references a deleted entity is regenerated.
    $sample_image = $sample->get('field_hero')->entity;
    self::assertInstanceOf(FileInterface::class, $sample_image);
    self::assertTrue($sample_image->isTemporary());
    $sample_image->delete();
    $regenerated_sample = $this->container->get(SampleEntityGenerator::class)->get('node', 'article');
    self::assertNotSame($sample->uuid(), $regenerated_sample->uuid());
    $regenerated_image = $regenerated_sample->get('field_hero')->entity;
    self::assertInstanceOf(FileInterface::class, $regenerated_image);
    self::assertNotSame($sample_image->id(), $regenerated_image->id());
    // The regenerated sample entity is kept.
    self::assertSame($regenerated_sample->uuid(), $this->container->get(SampleEntityGenerator::class)->get('node', 'article')->uuid());
  }

  /**
   * Data provider for testConfigTranslationAccessDenied.
   */
  public static function providerConfigTranslationAccessDenied(): array {
    return [
      'no_permissions' => [[]],
      'translate_config_only' => [['translate configuration']],
    ];
  }

  /**
   * Tests layout API denies access without ContentTemplate::ADMIN_PERMISSION.
   */
  #[DataProvider('providerConfigTranslationAccessDenied')]
  public function testConfigTranslationAccessDenied(array $permissions): void {
    $this->container->get(ModuleInstallerInterface::class)->install([
      'config_translation',
    ]);
    $template = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    $this->setUpCurrentUser([], $permissions);
    $this->expectException(AccessDeniedHttpException::class);
    $this->parentRequest(Request::create($this->getLayoutUrl($template)->toString()));
  }

  /**
   * Tests config translation handling for ContentTemplate in the layout API.
   *
   * Covers:
   * - Available translations includes languages that have a config language
   *   override on the ContentTemplate.
   * - The generated delete-form link points to
   *   canvas.api.config.translation.delete (not the content-translation route).
   * - No delete link is emitted for preview-entity content translations;
   *   those belong to the article node, not to the template.
   * - The delete link is gated on the 'translate configuration' permission
   *   that protects the delete route.
   * - The entire block is skipped when config_translation is not installed,
   *    so config-override languages disappear from available entirely.
   */
  public function testConfigTranslationAvailabilityLinksAndPermissions(): void {
    $this->container->get(ModuleInstallerInterface::class)->install([
      'language',
      'config_translation',
      'content_translation',
    ]);

    ConfigurableLanguage::createFromLangcode('fr')->save();
    ConfigurableLanguage::createFromLangcode('es')->save();

    // Add a Spanish content translation to the preview entity. This must
    // NOT surface in translations.available for a ContentTemplate – the
    // language selector only reflects the template's own config overrides.
    $node = Node::load(1);
    \assert($node instanceof Node);
    $node->addTranslation('es', ['title' => 'Title in Spanish', 'status' => 1]);
    $node->save();

    // Add a French config language override to the ContentTemplate.
    $template = $this->getTestEntity(ContentTemplate::ENTITY_TYPE_ID);
    \assert($template instanceof ContentTemplate);
    $languageManager = $this->container->get(LanguageManagerInterface::class);
    \assert($languageManager instanceof ConfigurableLanguageManagerInterface);
    $override = $languageManager->getLanguageConfigOverride('fr', $template->getConfigDependencyName());
    $override->setData(['component_tree' => []])->save();

    $url = $this->getLayoutUrl($template);

    // ContentTemplate::ADMIN_PERMISSION is required to access the endpoint.
    // Neither no permissions nor 'translate configuration' alone is sufficient.
    // @see testConfigTranslationAccessDenied()
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION, 'translate configuration']);

    $json = static::decodeResponse($this->request(Request::create($url->toString())));

    self::assertContains('fr', $json['translations']['available'],
      'French config override is listed as available.');

    self::assertNotContains('es', $json['translations']['available'],
      'Preview-entity content translation for Spanish is not listed for a ContentTemplate.');

    self::assertArrayHasKey('fr', $json['translations']['links'],
      'Delete link is emitted for the French config override.');
    $deleteLink = $json['translations']['links']['fr'][CanvasUriDefinitions::LINK_REL_DELETE];
    $expectedDeleteLink = Url::fromRoute('canvas.api.config.translation.delete', [
      'canvas_config_entity_type_id' => 'content_template',
      'config_entity' => $template->id(),
    ], ['language' => $languageManager->getLanguage('fr')])->toString();
    self::assertSame($expectedDeleteLink, $deleteLink,
      'Delete link points to canvas.api.config.translation.delete for the French override.');

    self::assertArrayNotHasKey('es', $json['translations']['links'],
      'No delete link is emitted for preview-entity content translations.');

    // Without 'translate configuration', the language is still listed in
    // available (so the selector shows it) but no delete link is emitted.
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION]);
    $json = static::decodeResponse($this->request(Request::create($url->toString())));
    self::assertContains('fr', $json['translations']['available'],
      'French is still available without translate configuration.');
    self::assertArrayNotHasKey('fr', $json['translations']['links'],
      'No delete link without translate configuration permission.');

    // Granting the permission brings the delete link back.
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION, 'translate configuration']);
    $json = static::decodeResponse($this->request(Request::create($url->toString())));
    self::assertArrayHasKey('fr', $json['translations']['links'],
      'Delete link is present again once translate configuration is granted.');

    // When config_translation is uninstalled the detection block is skipped
    // entirely, so French must also disappear from available.
    $this->container->get(ModuleInstallerInterface::class)->uninstall(['config_translation']);
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION]);
    $json = static::decodeResponse($this->request(Request::create($url->toString())));
    self::assertNotContains('fr', $json['translations']['available'],
      'French is absent from available when config_translation is uninstalled.');
    self::assertArrayNotHasKey('fr', $json['translations']['links'],
      'Delete link is absent when config_translation is not installed.');
  }

  /**
   * Page variant previews apply translation overrides; editing stays on base.
   *
   * The languages involved are unremarkable: the site default is English and
   * so is the variant -- only a translation override exists. Requesting the
   * layout at the language's negotiated URL (which is what the editor's
   * `?canvas_preview_langcode` preview flow redirects to) must render the
   * preview with the override applied, exactly what the front end serves for
   * that language. The client model must NOT follow the language: Canvas
   * operates on base config, so editing always edits the original.
   *
   * @see https://www.drupal.org/i/3592001
   */
  public function testPageVariantPreviewAppliesTranslationOverrides(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'config_translation']);
    ConfigurableLanguage::createFromLangcode('hu')->save();
    // Allow requests to target `hu` via a URL prefix -- the shape the editor's
    // language preview flow produces (`?canvas_preview_langcode` redirects
    // through the site's configured negotiation). The container must be
    // rebuilt so the URL language negotiator picks up the prefixes.
    // @see \Drupal\Tests\canvas\Kernel\ApiAutoSaveControllerTranslationTest::testEditingNonDefaultTranslationDoesNotConvergeDraft()
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'hu' => 'hu'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->container->get(RouteBuilderInterface::class)->rebuild();

    $entity = $this->getTestEntity(PageVariant::ENTITY_TYPE_ID);
    \assert($entity instanceof PageVariant);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);

    // Give the variant a component with a static text prop.
    $uuid = \Drupal::service('uuid')->generate();
    $tree = \array_values($entity->get('component_tree') ?? []);
    $tree[] = [
      'uuid' => $uuid,
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'component_version' => 'd34b93534777207a',
      'inputs' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'value' => 'Original heading',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
    $entity->set('component_tree', $tree);
    $entity->save();

    // Translate the heading via a config override, targeting the component
    // instance by its UUID sequence key -- the shape config_translation
    // writes.
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $language_manager->getLanguageConfigOverride('hu', $entity->getConfigDependencyName())
      ->set('component_tree', [
        $uuid => [
          'inputs' => [
            'heading' => ['value' => 'Hungarian heading'],
          ],
        ],
      ])
      ->save();

    $url = $this->getLayoutUrl($entity)->toString();

    // Base language: preview and model both carry the original.
    $response = $this->request(Request::create($url));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $json = static::decodeResponse($response);
    self::assertStringContainsString('Original heading', $json['html']);
    self::assertStringNotContainsString('Hungarian heading', $json['html']);
    self::assertSame('Original heading', $json['model'][$uuid]['resolved']['heading']);

    // Preview language: the preview shows the translation...
    $response = $this->request(Request::create('/hu' . $url));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $json = static::decodeResponse($response);
    self::assertStringContainsString('Hungarian heading', $json['html']);
    self::assertStringNotContainsString('Original heading', $json['html']);
    // ...while the model still carries the original, because editing always
    // edits the original.
    self::assertSame('Original heading', $json['model'][$uuid]['resolved']['heading']);
  }

}
