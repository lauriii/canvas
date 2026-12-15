<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Editor\RefusalCode;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Exception\RefusalException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\Storage\ComponentTreeLoader;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Cache\MemoryCache\MemoryCacheInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Url;
use Drupal\file\FileInterface;
use Drupal\metatag\Entity\MetatagDefaults;
use Drupal\node\Entity\Node;
use Drupal\node\NodeInterface;
use Drupal\path_alias\Entity\PathAlias;
use Drupal\path_alias\PathAliasInterface;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
 */
#[Group('canvas')]
#[Group('#slow')]
#[RunTestsInSeparateProcesses]
final class ApiLayoutControllerPostTest extends ApiLayoutControllerTestBase {

  use AutoSaveRequestTestTrait;
  use CanvasFieldTrait;
  use ConstraintViolationsTestTrait;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->container->get(ModuleInstallerInterface::class)->install(['system', 'block', 'user']);
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.theme')->set('default', 'stark')->save();

    // @todo Refactor this away in https://www.drupal.org/project/canvas/issues/3531679
    (new CanvasTestSetup())->setup(TRUE);
    $this->setUpCurrentUser([], [
      'administer url aliases',
      PageRegion::ADMIN_PERMISSION,
      'edit any article content',
    ]);
  }

  #[DataProvider('providerEntityTypes')]
  public function testEntityAccessRequired(string $entity_type): void {
    $this->setUpCurrentUser([], [
      'administer url aliases',
    ]);

    $entity = $this->getTestEntity($entity_type);
    $admin_permission = self::getAdminPermission($entity);
    $this->expectException(AccessDeniedHttpException::class);
    $this->expectExceptionMessage("The '$admin_permission' permission is required.");
    $this->request(Request::create($this->getLayoutUrl($entity)->toString(), method: 'POST', content: json_encode([
      'layout' => [
          [
            'nodeType' => 'region',
            'name' => 'Content',
            'components' => [],
            'id' => 'content',
          ],
      ],
    ] + $this->getPostContentsDefaults($entity), JSON_THROW_ON_ERROR)));
  }

  public function testNonEditAccessFieldsFiltered(): void {
    $this->setUpCurrentUser([], [
      'administer url aliases',
      'edit any article content',
    ]);

    // Ensure 'sticky' is currently false and the user does not have edit access to it.
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $this->assertFalse($node->isSticky());
    $this->assertTrue($node->get('sticky')->access('view'));
    $this->assertFalse($node->get('sticky')->access('edit'));
    $this->assertNotEquals('Updated title', $node->label());

    // Make a request that has an updated value for 'sticky'.
    // This request will not throw an AccessException even though the user does
    // not have 'edit' access to the 'sticky' field. While not ideal,
    // importantly the serialized entity values that are stored in the auto-save
    // will not be updated with value sent by the client. This is because we
    // programmatically submit the entity form using
    // `::setProgrammedBypassAccessCheck(FALSE)` to massage the field values
    // before comparing them to the existing saved values. This causes Form API
    // to ignore the updated value for 'sticky' because the user does not have
    // 'edit' access to it.
    $this->request(Request::create('/canvas/api/v0/layout/node/1', method: 'POST', content: json_encode([
      'layout' => [
        [
          'nodeType' => 'region',
          'name' => 'Content',
          'components' => [],
          'id' => 'content',
        ],
      ],
      'model' => [],
      'entity_form_fields' => [
        'sticky' => TRUE,
        'title[0][value]' => 'Updated title',
      ],
    ] + $this->getPostContentsDefaults($node), JSON_THROW_ON_ERROR)));
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $autoSaveEntity = $autoSave->getAutoSaveEntity($node);
    self::assertFalse($autoSaveEntity->isEmpty());
    $entityFromAutoSave = $autoSaveEntity->entity;
    self::assertInstanceOf(NodeInterface::class, $entityFromAutoSave);
    // Ensure that the change to the 'sticky' field was not changed in the
    // auto-save entity.
    self::assertFalse($entityFromAutoSave->isSticky());
    $this->assertSame('Updated title', $entityFromAutoSave->label());
  }

  #[DataProvider('providerCanvasTestSetupTreeEntityTypes')]
  public function testEmpty(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $response = $this->request(Request::create($this->getLayoutUrl($entity)->toString(), method: 'POST', content: json_encode([
      'layout' => [
        [
          'nodeType' => 'region',
          'name' => 'Content',
          'components' => [],
          'id' => 'content',
        ],
      ],
    ] + $this->getPostContentsDefaults($entity), JSON_THROW_ON_ERROR)));
    $this->assertResponseAutoSaves($response, [$entity]);

    // Check that the root level is structured correctly.
    $root = $this->getRegion('content');
    $this->assertNotNull($root);
    $this->assertEquals('<div class="canvas--region-empty-placeholder"></div>', $root);
  }

  #[DataProvider('providerCanvasTestSetupTreeEntityTypes')]
  public function testMissingSlot(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $this->request(Request::create($this->getLayoutUrl($entity)->toString(), method: 'POST', content: json_encode([
      'layout' => [
        [
          'nodeType' => 'region',
          'name' => 'Content',
          'components' => [
            [
              'nodeType' => 'component',
              'slots' => [
                [
                  'components' => [],
                  'id' => 'c4074d1f-149a-4662-aaf3-615151531cf6/content',
                  'name' => 'content',
                  'nodeType' => 'slot',
                ],
              ],
              'type' => 'sdc.canvas_test_sdc.one_column@80cc82f44d0a94f2',
              'uuid' => 'c4074d1f-149a-4662-aaf3-615151531cf6',
            ],
          ],
          'id' => 'content',
        ],
      ],
      'model' => [
        'c4074d1f-149a-4662-aaf3-615151531cf6' => [
          'resolved' => [
            'width' => 'full',
          ],
          'source' => [
            'width' => [
              'sourceType' => 'static:field_item:list_string',
              'expression' => 'ℹ︎list_string␟value',
              'sourceTypeSettings' => [
                'storage' => [
                  'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
                ],
              ],
            ],
          ],
        ],
      ],
    ] + $this->getPostContentsDefaults($entity), JSON_THROW_ON_ERROR)));

    // Check that the root level is structured correctly.
    $root = $this->getRegion('content');
    $this->assertNotNull($root);
    $slot_and_component_comments = $this->getComponentInstances($root);
    $this->assertSame(['c4074d1f-149a-4662-aaf3-615151531cf6'], $slot_and_component_comments);
  }

  #[DataProvider('providerCanvasTestSetupTreeEntityTypes')]
  public function test(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $url = $this->getLayoutUrl($entity)->toString();
    // Load the test data from the layout controller.
    $response = $this->parentRequest(Request::create($url));
    $this->assertResponseAutoSaves($response, [$entity]);
    $json = self::decodeResponse($response);
    $model = $json['model'];
    $crawler = new Crawler($json['html']);
    self::assertCount(2, $crawler->filter(\sprintf('a[href="%s"].my-hero__cta--primary', 'https://drupal.org')));
    self::assertSame('https://drupal.org', $model[CanvasTestSetup::UUID_STATIC_CARD1]['source']['cta1href']['value']['uri']);
    self::assertSame('https://drupal.org', $model[CanvasTestSetup::UUID_STATIC_CARD2]['source']['cta1href']['value']['uri']);
    $original_content = $response->getContent();
    self::assertIsString($original_content);

    // Generate preview; must not generate an auto-save entry.
    $response = $this->request(Request::create($url, method: 'POST', content: $this->filterLayoutForPost($original_content)));
    $this->assertResponseAutoSaves($response, [$entity]);
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());

    if ($entity instanceof Node) {
      // Modify the data type of an entity field in the JSON that should not
      // represent a change in the values.
      \assert(\is_string($json['entity_form_fields']['changed']));
      $json['entity_form_fields']['changed'] = (int) $json['entity_form_fields']['changed'];
      $response = $this->request(Request::create($url, method: 'POST', content: $this->filterLayoutForPost(\json_encode($json, \JSON_THROW_ON_ERROR))));
      $this->assertResponseAutoSaves($response, [$entity]);
      $autoSave = $this->container->get(AutoSaveManager::class);
      \assert($autoSave instanceof AutoSaveManager);
      $entity = Node::load(1);
      \assert($entity instanceof NodeInterface);
      self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());
    }

    // Check that each level is structured correctly.
    $contentRegion = $this->getRegion('content');
    $this->assertNotNull($contentRegion);
    $slot_and_component_comments = $this->getComponentInstances($contentRegion);
    $this->assertCount(8, $slot_and_component_comments);
    $this->assertSame(\array_keys($model), $slot_and_component_comments);

    // Add a new component to the content region.
    $uuid = '173c4899-a5f7-442a-b008-ea8c925735be';
    $json['model'][$uuid] = self::getNewHeadingComponentModel();
    $static_heading_text = $json['model'][$uuid]['resolved']['text'];
    if ($entity_type === ContentTemplate::ENTITY_TYPE_ID) {
      \assert($this->previewEntity instanceof ContentEntityInterface);
      $preview_entity_title = (string) $this->previewEntity->label();
      self::assertNotSame($static_heading_text, $preview_entity_title);
      $json['model'][$uuid]['source']['text'] = [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
      ];
      $json['model'][$uuid]['resolved']['text'] = NULL;
      $expected_heading_text = $preview_entity_title;
    }
    else {
      $expected_heading_text = $static_heading_text;
    }
    // `exposedSlots` is a read-only, client-facing representation emitted in the
    // GET response; the write path reads `exposed_slots` instead, so it cannot
    // be POSTed back verbatim. `variantSlots` and `unmatchedVariantSlotFills`
    // are computed by the server, and the editor does not send them.
    unset($json['isNew'], $json['isPublished'], $json['hasUnsavedStatusChange'], $json['html'], $json['exposedSlots'], $json['previewSlotOverrides'], $json['variantSlots'], $json['unmatchedVariantSlotFills']);
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $uuid,
      'type' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'slots' => [],
    ];
    // And update the first card model to use a URI reference.
    $json['model'][CanvasTestSetup::UUID_STATIC_CARD1]['resolved']['cta1href'] = 'entity:node/1';
    $json['model'][CanvasTestSetup::UUID_STATIC_CARD1]['source']['cta1href']['value']['uri'] = 'entity:node/1';

    $json += $this->getPostContentsDefaults($entity);
    // The first card model has been updated, the second is unchanged.
    self::assertSame('entity:node/1', $json['model'][CanvasTestSetup::UUID_STATIC_CARD1]['source']['cta1href']['value']['uri']);
    self::assertSame('https://drupal.org', $json['model'][CanvasTestSetup::UUID_STATIC_CARD2]['source']['cta1href']['value']['uri']);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));
    $crawler = new Crawler($this->getRawContent());
    $node1 = Node::load(1);
    \assert($node1 instanceof NodeInterface);
    self::assertCount(1, $crawler->filter(\sprintf('a[href="%s"].my-hero__cta--primary', 'https://drupal.org')));
    self::assertCount(1, $crawler->filter(\sprintf('a[href="%s"].my-hero__cta--primary', $node1->toUrl()->toString())));
    self::assertSame($expected_heading_text, (string) $this->cssSelect('h1[data-component-id="canvas_test_sdc:heading"]')[0]);
    $this->assertResponseAutoSaves($response, [$entity]);
    self::assertFalse($autoSave->getAutoSaveEntity($entity)->isEmpty());

    $this->assertRequestAutoSaveConflict(Request::create($url, method: 'POST', content: $this->filterLayoutForPost($original_content)));

    if ($entity_type === ContentTemplate::ENTITY_TYPE_ID) {
      // Ensure we can update the entity field prop source to a static source.
      $json['model'][$uuid] = self::getNewHeadingComponentModel();
      $json += $this->getPostContentsDefaults($entity);
      $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));
      self::assertSame($static_heading_text, (string) $this->cssSelect('h1[data-component-id="canvas_test_sdc:heading"]')[0]);
      $this->assertResponseAutoSaves($response, [$entity]);
      self::assertFalse($autoSave->getAutoSaveEntity($entity)->isEmpty());
    }

    // Now re-fetch the layout to confirm we don't update the hash if an auto-save
    // entry already exists.
    $content = $this->parentRequest(Request::create($url))->getContent();
    self::assertIsString($content);
    $json = json_decode($content, TRUE);
    $this->assertResponseAutoSaves($response, [$entity]);
    self::assertFalse($autoSave->getAutoSaveEntity($entity)->isEmpty());
    self::assertArrayHasKey($uuid, $json['model']);
  }

  /**
   * Every stored style value shape passes the OpenAPI schema and round-trips.
   *
   * Requests and responses are validated against openapi.yml whenever
   * assertions are on, so this covers part keys, custom values, and brand kit
   * color references end to end. The test component accepts none of them:
   * they are stored before the POST, which leaves them unchanged, so they are
   * kept as degraded entries whether or not a style source judges new ones.
   * That is enough to check their shape.
   */
  public function testStyleSelectionShapes(): void {
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $entity = $this->getTestEntity('node');
    $this->setUpCurrentUser([], [
      self::getAdminPermission($entity),
      ComponentStyles::USE_PERMISSION,
      ComponentStyles::CUSTOM_PERMISSION,
    ]);
    $styles = [
      'spacing' => 'large',
      'heading.text_size' => 'l',
      'gap' => '=24px',
      'background' => 'canvas-color:5b7e2a4c-1d3f-4e8a-9b2c-0f1e2d3c4b5a',
    ];
    $this->container->get(ComponentTreeLoader::class)->load($entity)->getComponentTreeItemByUuid($this->getFirstComponentUuid($entity))?->setStyles($styles);
    $entity->save();
    self::assertEquals($styles, $this->postFirstComponentStyles($entity, $styles));
  }

  /**
   * Stored styles survive the layout API's GET posted back, and other edits.
   *
   * Posting the GET back unchanged creates no auto-save entry. An unrelated
   * edit stores the same styles, compared row by row rather than by hash.
   * Style IDs 0 to n-1 decode to a PHP list, yet stay a map both ways.
   *
   * @param array<string, mixed> $selection
   *   The stored selection, with its keys sorted.
   */
  #[TestWith([['gap' => ['base' => '=8px', 'md' => '=24px'], 'heading.text_size' => 'l', 'spacing' => 'large']], 'part key and responsive value')]
  #[TestWith([['0' => 'large', '1' => ['base' => 'small', 'xl' => 'large']]], 'style IDs 0 to n-1')]
  public function testStoredStylesRoundTrip(array $selection): void {
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $entity = $this->getTestEntity('node');
    \assert($entity instanceof NodeInterface);
    $this->setUpCurrentUser([], [
      self::getAdminPermission($entity),
      ComponentStyles::USE_PERMISSION,
      ComponentStyles::CUSTOM_PERMISSION,
    ]);
    $uuid = $this->getFirstComponentUuid($entity);
    $loader = $this->container->get(ComponentTreeLoader::class);
    $loader->load($entity)->getComponentTreeItemByUuid($uuid)?->setStyles($selection);
    $entity->save();

    $url = $this->getLayoutUrl($entity)->toString();
    $get = $this->parentRequest(Request::create($url));
    $content = $get->getContent();
    self::assertIsString($content);
    self::assertSame($selection, self::decodeResponse($get)['layout'][0]['components'][0]['styles'] ?? NULL);
    // Decoding cannot tell `{"0": …}` from a list, so check the raw JSON.
    self::assertStringContainsString('"styles":' . Json::encode((object) $selection), $content);
    $response = $this->request(Request::create($url, method: 'POST', content: $this->filterLayoutForPost($content)));
    $this->assertResponseAutoSaves($response, [$entity]);
    self::assertArrayNotHasKey('stylesRestored', self::decodeResponse($response));
    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());

    [$post] = $this->postAlteredLayout($entity, static function (array &$json): void {
      $json['layout'][0]['components'][0]['name'] = 'Renamed';
    });
    self::assertArrayNotHasKey('stylesRestored', $post);
    $draft = $autoSave->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(NodeInterface::class, $draft);
    $item = $loader->load($draft)->getComponentTreeItemByUuid($uuid);
    self::assertSame('Renamed', $item?->getLabel());
    self::assertSame($selection, $item->getStyles());
  }

  /**
   * The server enforces the style permissions that make the Style tab read-only.
   *
   * The POST response reports every instance whose styles were restored, and
   * advertises the same permissions as style capabilities.
   */
  public function testStylePermissionsEnforced(): void {
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $entity = $this->getTestEntity('node');
    $this->acceptStylesOnFirstComponent($entity);
    $stored = ['size' => 'xl', 'spacing' => '=24px'];
    $this->setUpCurrentUser([], [
      self::getAdminPermission($entity),
      ComponentStyles::USE_PERMISSION,
      ComponentStyles::CUSTOM_PERMISSION,
    ]);
    self::assertEquals($stored, $this->postFirstComponentStyles($entity, $stored, $restored, $capability));
    self::assertNull($restored);
    self::assertSame(['use' => TRUE, 'custom' => TRUE], $capability);

    // Without "use component styles", nothing changes.
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    self::assertEquals($stored, $this->postFirstComponentStyles($entity, ['size' => 'xs'], $restored, $capability));
    $uuid = $this->getFirstComponentUuid($entity);
    self::assertEquals([$uuid => ['styles' => $stored, 'reason' => 'permission']], $restored);
    self::assertSame(['use' => FALSE, 'custom' => FALSE], $capability);

    // A new instance carrying styles, as a pattern insert or a duplicate sends,
    // gets none.
    $new_uuid = '5d3c1f0e-8b2a-4c6d-9e7f-1a2b3c4d5e6f';
    [$post, $get] = $this->postAlteredLayout($entity, static function (array &$json) use ($new_uuid): void {
      $json['model'][$new_uuid] = self::getNewHeadingComponentModel();
      $json['layout'][0]['components'][] = [
        'nodeType' => 'component',
        'uuid' => $new_uuid,
        'type' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
        'slots' => [],
        'styles' => ['size' => 'xl'],
      ];
    });
    self::assertSame([$new_uuid => ['styles' => [], 'reason' => 'new_instance']], $post['stylesRestored']);
    $added = \array_values(\array_filter($get['layout'][0]['components'], static fn (array $node): bool => $node['uuid'] === $new_uuid));
    self::assertCount(1, $added);
    self::assertArrayNotHasKey('styles', $added[0]);

    // Without "use custom style values", only option IDs change: an existing
    // custom value stays, and a new one is dropped.
    $this->setUpCurrentUser([], [
      self::getAdminPermission($entity),
      ComponentStyles::USE_PERMISSION,
    ]);
    $expected = ['size' => 'xs', 'spacing' => '=24px'];
    self::assertEquals(
      $expected,
      $this->postFirstComponentStyles($entity, ['size' => 'xs', 'spacing' => '=40px', 'title.spacing' => '=8px'], $restored, $capability),
    );
    self::assertEquals([$uuid => ['styles' => $expected, 'reason' => 'custom_permission']], $restored);
    self::assertSame(['use' => TRUE, 'custom' => FALSE], $capability);
  }

  /**
   * A new or changed style entry that would not render is not stored.
   *
   * The test component accepts no styles, so every entry is degraded: one
   * stored before the POST stays, and one the POST adds is removed and
   * reported.
   */
  public function testUnavailableChoicesRestored(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_style_polyfill', 'canvas_test_styles']);
    $entity = $this->getTestEntity('node');
    $this->setUpCurrentUser([], [
      self::getAdminPermission($entity),
      ComponentStyles::USE_PERMISSION,
      ComponentStyles::CUSTOM_PERMISSION,
    ]);
    $uuid = $this->getFirstComponentUuid($entity);
    $this->container->get(ComponentTreeLoader::class)->load($entity)->getComponentTreeItemByUuid($uuid)?->setStyles(['spacing' => 'large']);
    $entity->save();
    self::assertEquals(['spacing' => 'large'], $this->postFirstComponentStyles($entity, ['spacing' => 'large', 'gap' => 'loose'], $restored));
    self::assertEquals([$uuid => ['styles' => ['spacing' => 'large'], 'reason' => 'unavailable_choice']], $restored);
  }

  /**
   * Installs a style source and lets the first component accept styles.
   *
   * The component's new active version accepts `size` and `spacing`, which
   * takes custom values, at its root and `spacing` on a `title` part. Write
   * time judgment then keeps the entries that the tests post.
   */
  private function acceptStylesOnFirstComponent(FieldableEntityInterface $entity): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_style_polyfill', 'canvas_test_styles']);
    $component = $this->container->get(ComponentTreeLoader::class)->load($entity)->getComponentTreeItemByUuid($this->getFirstComponentUuid($entity))?->getComponent();
    \assert($component instanceof Component);
    $settings = [
      'styles' => ['size', 'spacing'],
      'style_parts' => ['title' => ['label' => 'Title', 'styles' => ['spacing']]],
    ] + $component->getSettings();
    $component->createVersion($component->setSettings($settings)->getComponentSource()->generateVersionHash())->setSettings($settings)->save();
  }

  /**
   * Posts styles for the first component of an entity's layout.
   *
   * @param array<string, string> $styles
   *   The styles to post.
   * @param array<string, array{styles: array<string, mixed>, reason: string}>|null $styles_restored
   *   Set to the `stylesRestored` key of the POST response, or NULL if absent.
   * @param array{use: bool, custom: bool}|null $style_capability
   *   Set to the style capabilities of the POST response.
   *
   * @return array<string, string>
   *   The styles stored afterwards.
   */
  private function postFirstComponentStyles(FieldableEntityInterface $entity, array $styles, ?array &$styles_restored = NULL, ?array &$style_capability = NULL): array {
    [$post, $json] = $this->postAlteredLayout($entity, static function (array &$json) use ($styles): void {
      $json['layout'][0]['components'][0]['styles'] = $styles;
    });
    $styles_restored = $post['stylesRestored'] ?? NULL;
    $style_capability = $post['capabilities']['style'];
    return $json['layout'][0]['components'][0]['styles'] ?? [];
  }

  /**
   * Returns the UUID of the first component of an entity's layout.
   */
  private function getFirstComponentUuid(FieldableEntityInterface $entity): string {
    $json = self::decodeResponse($this->parentRequest(Request::create($this->getLayoutUrl($entity)->toString())));
    return $json['layout'][0]['components'][0]['uuid'];
  }

  /**
   * Posts an entity's layout, as served by a GET, after altering it.
   *
   * @param callable(array<string, mixed>&): void $alter
   *   Alters the decoded GET response before it is posted.
   *
   * @return array{0: array<string, mixed>, 1: array<string, mixed>}
   *   The decoded POST response, and the decoded GET response afterwards.
   */
  private function postAlteredLayout(FieldableEntityInterface $entity, callable $alter): array {
    $url = $this->getLayoutUrl($entity)->toString();
    $json = self::decodeResponse($this->parentRequest(Request::create($url)));
    $alter($json);
    unset($json['isNew'], $json['isPublished'], $json['hasUnsavedStatusChange'], $json['html'], $json['exposedSlots'], $json['previewSlotOverrides']);
    $json += $this->getPostContentsDefaults($entity);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));
    $this->assertResponseAutoSaves($response, [$entity]);
    return [
      self::decodeResponse($response),
      self::decodeResponse($this->parentRequest(Request::create($url))),
    ];
  }

  /**
   * Tests editing a page variant's component tree through the layout API.
   *
   * A page variant serves the generic layout endpoint like other entities, but
   * its tree is self-contained (no host entity) and the "Page content" marker
   * renders as a placeholder in previews.
   */
  public function testPageVariant(): void {
    $entity = $this->getTestEntity(PageVariant::ENTITY_TYPE_ID);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $url = $this->getLayoutUrl($entity)->toString();

    $response = $this->parentRequest(Request::create($url));
    $json = self::decodeResponse($response);

    // The preview renders the marker as a visible, selectable placeholder.
    self::assertStringContainsString('canvas--page-content-marker-placeholder', $json['html']);
    // The preview is not wrapped in a resolved page variant: exactly one
    // content region is annotated.
    self::assertSame(1, \substr_count($json['html'], '<!-- canvas-region-start-content -->'));

    // POSTing the unchanged GET response back, including the marker, renders a
    // preview without creating an auto-save entry.
    $original_content = $response->getContent();
    self::assertIsString($original_content);
    $response = $this->request(Request::create($url, method: 'POST', content: $this->filterLayoutForPost($original_content)));
    $this->assertResponseAutoSaves($response, [$entity]);
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());

    // Add a heading component next to the marker and POST the updated layout.
    $uuid = '173c4899-a5f7-442a-b008-ea8c925735be';
    $json['model'][$uuid] = self::getNewHeadingComponentModel();
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $uuid,
      'type' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'slots' => [],
    ];
    // The variant exposes no slots yet.
    self::assertSame([], $json['exposedSlots']);
    unset($json['isNew'], $json['isPublished'], $json['hasUnsavedStatusChange'], $json['html'], $json['translations'], $json['exposedSlots']);
    $json += $this->getPostContentsDefaults($entity);
    $post = self::decodeResponse($this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR))));

    // The response's capabilities cover the submitted layout: the marker may
    // not be removed, duplicated or copied, and the new heading may.
    self::assertSame([
      $json['layout'][0]['components'][0]['uuid'] => ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => FALSE],
      $uuid => ['remove' => TRUE, 'duplicate' => TRUE, 'copy' => TRUE],
    ], $post['capabilities']['nodes']);

    // The preview now renders the new heading, still without variant chrome.
    self::assertSame('This is a random heading.', (string) $this->cssSelect('h1[data-component-id="canvas_test_sdc:heading"]')[0]);

    // The change is auto-saved, not written to the stored variant.
    $autoSaved = $autoSave->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(PageVariant::class, $autoSaved);
    self::assertCount(2, $autoSaved->getComponentTree());
    $stored = PageVariant::load($entity->id());
    self::assertInstanceOf(PageVariant::class, $stored);
    self::assertCount(1, $stored->getComponentTree());

    // Paste a component carrying an entity field prop source (copied from a
    // page). Variant trees have no host entity, so input conversion falls back
    // to an empty stand-in entity instead of failing with a 500.
    // @see \Drupal\canvas\Entity\PageVariant::createEmptyTargetEntity()
    $pasted_uuid = '3e0fbfc6-733c-4e14-8a6c-c58ba86b7e88';
    $json['model'][$pasted_uuid] = self::getNewHeadingComponentModel();
    $json['model'][$pasted_uuid]['source']['text'] = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:canvas_page␝title␞␟value',
    ];
    $json['model'][$pasted_uuid]['resolved']['text'] = NULL;
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $pasted_uuid,
      'type' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'slots' => [],
    ];
    $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));

    // The pasted component's entity-bound prop is stored as an entity field
    // prop source in the auto-saved tree.
    $autoSaved = $autoSave->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(PageVariant::class, $autoSaved);
    self::assertCount(3, $autoSaved->getComponentTree());
    $pasted_item = $autoSaved->getComponentTree()->getComponentTreeItemByUuid($pasted_uuid);
    self::assertInstanceOf(ComponentTreeItem::class, $pasted_item);
    $pasted_inputs = $pasted_item->getInputs();
    self::assertIsArray($pasted_inputs);
    self::assertSame(PropSource::EntityField->value, $pasted_inputs['text']['sourceType'] ?? NULL);
    self::assertSame('ℹ︎␜entity:canvas_page␝title␞␟value', $pasted_inputs['text']['expression'] ?? NULL);

    // Add a component with slots, and expose its footer: the working set of
    // exposed slots is auto-saved with the tree, as for content templates.
    $host_uuid = 'f1d8c1b4-7a52-4a0e-9c43-2b6e8d5f0a17';
    $host_component = Component::load('sdc.canvas_test_sdc.props-slots');
    self::assertInstanceOf(Component::class, $host_component);
    $json['model'][$host_uuid] = [
      'resolved' => ['heading' => 'Host'],
      'source' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $host_uuid,
      'type' => 'sdc.canvas_test_sdc.props-slots@' . $host_component->getActiveVersion(),
      'slots' => \array_map(static fn (string $slot): array => [
        'nodeType' => 'slot',
        'id' => "$host_uuid/$slot",
        'name' => $slot,
        'components' => [],
      ], ['the_body', 'the_footer', 'the_colophon']),
    ];
    $exposed_slots = [
      'footer' => [
        'component_uuid' => $host_uuid,
        'slot_name' => 'the_footer',
        'label' => 'Footer',
      ],
    ];
    // An invalid exposed slot is rejected before anything is auto-saved.
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode(['exposed_slots' => ['footer' => ['slot_name' => 'nope'] + $exposed_slots['footer']]] + $json, JSON_THROW_ON_ERROR)));
      self::fail('Expected a ConstraintViolationException.');
    }
    catch (ConstraintViolationException $e) {
      self::assertStringContainsString('does not have a', $e->getMessage());
    }
    $json['exposed_slots'] = $exposed_slots;
    $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));
    $autoSaved = $autoSave->getAutoSaveEntity($entity)->entity;
    self::assertInstanceOf(PageVariant::class, $autoSaved);
    self::assertSame($exposed_slots, $autoSaved->getExposedSlots());
    self::assertSame([], PageVariant::load($entity->id())?->getExposedSlots());

    // The layout GET serves the draft's exposed slots in the client shape.
    $json = self::decodeResponse($this->parentRequest(Request::create($url)));
    self::assertSame([
      'footer' => [
        'label' => 'Footer',
        'slotName' => 'the_footer',
        'componentUuid' => $host_uuid,
      ],
    ], $json['exposedSlots']);
  }

  /**
   * A page variant edit must not leak into another page variant.
   *
   * The editor's layout and model live in a store shared across entities and a
   * save derives its target variant from the current route, so a save issued
   * while a *different* variant's model is still shown would otherwise
   * overwrite the routed variant with the other variant's tree. Each variant
   * carries exactly one "Page content" marker whose instance UUID is its
   * stable identity, so the server rejects a whole-tree save whose marker does
   * not match the routed variant.
   *
   * This is the server-side, defense-in-depth analogue of the exposed-slots
   * isolation in MR !1359 (per-entity edits cannot mutate the shared template):
   * a mis-routed variant save is rejected regardless of client behavior.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::post()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\Marker
   */
  public function testEditDoesNotLeakIntoAnotherVariant(): void {
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);

    // Two independent variants, each seeded with its own "Page content" marker
    // (distinct instance UUIDs).
    $alpha = PageVariant::create([
      'id' => 'alpha',
      'label' => 'Alpha',
      'component_tree' => [
        [
          'uuid' => '11111111-1111-4111-8111-111111111111',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $alpha->save();
    $beta = PageVariant::create([
      'id' => 'beta',
      'label' => 'Beta',
      'component_tree' => [
        [
          'uuid' => '22222222-2222-4222-8222-222222222222',
          'component_id' => Marker::PAGE_CONTENT_COMPONENT_ID,
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ]);
    $beta->save();

    $this->setUpCurrentUser([], [PageVariant::ADMIN_PERMISSION]);

    // Build Alpha's edited tree (its marker plus a distinctive heading). This
    // is the stale model the shared store still holds after navigating to Beta.
    $alpha_json = self::decodeResponse($this->parentRequest(Request::create($this->getLayoutUrl($alpha)->toString())));
    $heading_uuid = '173c4899-a5f7-442a-b008-ea8c925735be';
    $alpha_json['model'][$heading_uuid] = self::getNewHeadingComponentModel();
    $alpha_json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $heading_uuid,
      'type' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'slots' => [],
    ];
    // Drop the GET-only fields, including Alpha's `autoSaves` envelope: the
    // save is routed at Beta and must carry Beta's own envelope (below), which
    // is exactly what a stale client derives from the current route while the
    // shared store still holds Alpha's layout and model.
    unset($alpha_json['isNew'], $alpha_json['isPublished'], $alpha_json['hasUnsavedStatusChange'], $alpha_json['html'], $alpha_json['translations'], $alpha_json['exposedSlots'], $alpha_json['autoSaves']);

    // Route the save at Beta, carrying Beta's own (empty) auto-save envelope so
    // the concurrency check passes — the mid-load window after navigating from
    // Alpha to Beta.
    $leaked = $alpha_json + $this->getPostContentsDefaults($beta);
    $beta_url = $this->getLayoutUrl($beta)->toString();

    try {
      $this->request(Request::create($beta_url, method: 'POST', content: \json_encode($leaked, JSON_THROW_ON_ERROR)));
      $this->fail('Expected the mis-routed page variant save to be rejected.');
    }
    catch (ConflictHttpException $exception) {
      self::assertStringContainsString('page variant', $exception->getMessage());
    }

    // Beta received nothing: no auto-save, and its stored tree still holds only
    // its own marker. Alpha's heading never reached Beta.
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    self::assertTrue($autoSave->getAutoSaveEntity($beta)->isEmpty());
    $stored_beta = PageVariant::load('beta');
    self::assertInstanceOf(PageVariant::class, $stored_beta);
    self::assertCount(1, $stored_beta->getComponentTree());
    foreach ($stored_beta->getComponentTree() as $item) {
      self::assertInstanceOf(ComponentTreeItem::class, $item);
      self::assertSame(Marker::PAGE_CONTENT_COMPONENT_ID, $item->getComponentId());
      self::assertSame('22222222-2222-4222-8222-222222222222', $item->getUuid());
    }
  }

  /**
   * A submitted layout carrying a region other than "content" is rejected.
   *
   * Since the migration to page variants, no editable global regions remain, so
   * the layout endpoint serves and accepts only the single "content" region;
   * the surrounding chrome is a page variant edited separately. A client built
   * against the old contract (e.g. a stale editor tab open from before the
   * deploy) still posts additional region nodes. The server must reject that
   * loudly rather than silently writing only the content region and dropping
   * the other regions' edits.
   *
   * @see \Drupal\canvas\Controller\ApiLayoutController::post()
   */
  #[DataProvider('providerEntityTypes')]
  public function testExtraRegionRejected(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);
    $url = $this->getLayoutUrl($entity)->toString();

    // A valid content region plus a stale "header" region node from the old
    // (global regions) contract.
    $body = [
      'layout' => [
        [
          'nodeType' => 'region',
          'name' => 'Content',
          'components' => [],
          'id' => 'content',
        ],
        [
          'nodeType' => 'region',
          'name' => 'Header',
          'components' => [],
          'id' => 'header',
        ],
      ],
    ] + $this->getPostContentsDefaults($entity);

    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($body, JSON_THROW_ON_ERROR)));
      $this->fail('Expected the layout carrying an extra region to be rejected.');
    }
    catch (RefusalException $exception) {
      self::assertSame(409, $exception->getStatusCode());
      self::assertSame(RefusalCode::RegionsNoLongerEditable, $exception->getRefusalCode());
    }

    // The rejected save wrote nothing: no auto-save entry for the entity.
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    self::assertTrue($autoSave->getAutoSaveEntity($entity)->isEmpty());
  }

  #[DataProvider('providerCanvasTestSetupTreeEntityTypes')]
  public function testWithCodeComponent(string $entity_type): void {
    $entity = $this->getTestEntity($entity_type);
    $this->setUpCurrentUser([], [self::getAdminPermission($entity)]);

    // Create the saved (published) javascript component.
    $saved_component_values = [
      'machineName' => 'hey_there',
      'name' => 'Hey there',
      'status' => TRUE,
      'props' => [
        'name' => [
          'type' => 'string',
          'title' => 'Name',
          'examples' => ['Garry'],
        ],
      ],
      'slots' => [],
      'js' => [
        'original' => 'console.log("Hey there")',
        'compiled' => 'console.log("Hey there")',
      ],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
      'dataDependencies' => [],
    ];
    $code_component = JavaScriptComponent::create($saved_component_values);
    $code_component->save();
    $props = $code_component->get('props');
    $props['voice'] = [
      'type' => 'string',
      'enum' => [
        'polite',
        'shouting',
        'toddler on a sugar high',
      ],
      'title' => 'Voice',
      'examples' => ['polite'],
    ];
    $code_component->set('props', $props);
    $code_component->set('name', 'Here comes the');
    $code_component->save();

    // Load the test data from the layout controller.
    $url = $this->getLayoutUrl($entity)->toString();
    $content = (string) $this->parentRequest(Request::create($url))->getContent();
    $this->assertJson($content);
    $json = json_decode($content, TRUE, flags: \JSON_THROW_ON_ERROR);

    // Add the code component into the layout.
    $uuid = 'ccf36def-3f87-4b7d-bc20-8f8594274818';
    $component = Component::load(JsComponent::componentIdFromJavascriptComponentId((string) $code_component->id()));
    \assert($component instanceof ComponentInterface);
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $uuid,
      'type' => $component->id() . '@' . $component->getLoadedVersion(),
      'slots' => [],
    ];
    $props = [
      'name' => 'Hot stepper',
      'voice' => 'shouting',
    ];
    $json['model'][$uuid] = [
      'resolved' => $props,
      'source' => [
        'name' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
        'voice' => [
          'sourceType' => 'static:field_item:list_string',
          'expression' => 'ℹ︎list_string␟value',
          'sourceTypeSettings' => [
            'storage' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
          ],
        ],
      ],
    ];

    // Invalidate any static caches.
    $cache = $this->container->get(MemoryCacheInterface::class);
    \assert($cache instanceof MemoryCacheInterface);
    $cache->invalidateTags([\sprintf('entity.memory_cache:%s', JavaScriptComponent::ENTITY_TYPE_ID)]);
    $this->container->get(ConfigFactoryInterface::class)->reset();

    // `exposedSlots` is a read-only, client-facing representation emitted in the
    // GET response; the write path reads `exposed_slots` instead, so it cannot
    // be POSTed back verbatim. `variantSlots` and `unmatchedVariantSlotFills`
    // are computed by the server, and the editor does not send them.
    unset($json['isNew'], $json['isPublished'], $json['hasUnsavedStatusChange'], $json['html'], $json['exposedSlots'], $json['previewSlotOverrides'], $json['variantSlots'], $json['unmatchedVariantSlotFills']);
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $json += $this->getPostContentsDefaults($node);
    $this->request(Request::create($url, method: 'POST', content: \json_encode($json, JSON_THROW_ON_ERROR)));
    // Check that regions exist and are wrapped.
    $content_region = $this->getRegion('content');
    self::assertNotNull($content_region);

    $crawler = new Crawler($this->content);
    $element = $crawler->filter('canvas-island')->eq(1);
    self::assertNotFalse(str_contains($content_region, 'canvas-island'));
    self::assertNotFalse(str_contains($content_region, $uuid));
    self::assertEquals($uuid, $element->attr('uid'));

    // Should see the new (draft) props.
    self::assertJsonStringEqualsJsonString(Json::encode(\array_map(static fn(mixed $value): string => Json::encode($value), $props)), $element->attr('props') ?? '');
    // And the new component label.
    self::assertJsonStringEqualsJsonString(Json::encode([
      'name' => 'Here comes the',
      'value' => 'preact',
    ]), $element->attr('opts') ?? '');
    self::assertEquals(Url::fromRoute('canvas.api.config.auto-save.get.js', [
      'canvas_config_entity_type_id' => JavaScriptComponent::ENTITY_TYPE_ID,
      'canvas_config_entity' => 'hey_there',
    ])->toString(), $element->attr('component-url'));
  }

  private static function getNewHeadingComponentModel(): array {
    return [
      'resolved' => [
        'text' => 'This is a random heading.',
        'style' => 'primary',
        'element' => 'h1',
      ],
      'source' => [
        'text' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
        'style' => [
          'sourceType' => 'static:field_item:list_string',
          'expression' => 'ℹ︎list_string␟value',
          'sourceTypeSettings' => [
            'storage' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
          ],
        ],
        'element' => [
          'sourceType' => 'static:field_item:list_string',
          'expression' => 'ℹ︎list_string␟value',
          'sourceTypeSettings' => [
            'storage' => [
              'allowed_values_function' => 'canvas_load_allowed_values_for_component_prop',
            ],
          ],
        ],
      ],
    ];
  }

  /**
   * Gets the pointer and detail of each error in a response.
   *
   * @return array<array{mixed, mixed}>
   */
  private static function getErrorPointersAndDetails(Response $response): array {
    return \array_map(static fn (array $error): array => [$error['source']['pointer'], $error['detail']], \json_decode((string) $response->getContent(), TRUE)['errors']);
  }

  /**
   * Note: `image-required-without-example` is not tested because it does not meet the requirement.
   *
   * @see \Drupal\Tests\canvas\Kernel\Config\ComponentTest::testComponentAutoCreate()
   */
  #[TestWith(['image-optional-with-example', '<img src="https://example.com/cat.jpg" alt="Boring placeholder" />'])]
  #[TestWith(['image-optional-without-example', ''])]
  #[TestWith(['image-required-with-example', '<img src="!!REFERENCED_MEDIA!!" alt="The bones equal dollars" />'])]
  #[TestWith(['image-optional-with-example-and-additional-prop', '<h1><!-- canvas-prop-start-166c9eee-35e9-4795-8c6f-24537728e95e/heading -->Heading the right direction?<!-- canvas-prop-end-166c9eee-35e9-4795-8c6f-24537728e95e/heading --></h1><img src="/Canvas/MODULE/PATH/tests/modules/canvas_test_sdc/components/image-optional-with-example-and-additional-prop/gracie.jpg" alt="A good dog" width="601" height="402"></img>'])]
  public function testImageComponentPermutations(string $sdc, string $expected_preview_html): void {
    $content = $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1'))->getContent();
    $this->assertIsString($content);
    $json = json_decode($content, TRUE);

    $component = Component::load('sdc.canvas_test_sdc.' . $sdc);
    $this->assertInstanceOf(Component::class, $component);

    $client_side = $component->getComponentSource()->getClientSideInfo($component);

    // Add the given SDC to the layout.
    $uuid = '166c9eee-35e9-4795-8c6f-24537728e95e';
    $json['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $uuid,
      'type' => $component->id() . '@' . $component->getLoadedVersion(),
      'slots' => [],
    ];
    $reference_media = \Drupal::entityTypeManager()->getStorage('media')->loadByProperties(
      ['name' => 'The bones are their money'],
    );
    self::assertCount(1, $reference_media);
    $reference_media = \reset($reference_media);
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    // Populate its client model, and take advantage of the fact that the client
    // model is allowed to be invalid when previewing: no validation may occur,
    // to ensure even invalid explicit inputs for component instances result in
    // a best-effort preview. So, include the superset of all SDC's explicit
    // input, but never provide a value for the image.
    $json['model'][$uuid] = [
      'resolved' => [
        'heading' => 'Heading the right direction?',
        // Resolved will default to the default resolved values.
        // @see addNewComponentToLayout reducer in typescript code.
        'image' => \str_contains($sdc, 'required')
          ? $reference_media->id()
          : ($client_side['propSources']['image']['default_values']['resolved'] ?? NULL),
      ],
      'source' => [
        'heading' => [
          'expression' => 'ℹ︎string␟value',
          'sourceType' => 'static:field_item:string',
        ],
        'image' => [
          'sourceType' => 'static:field_item:entity_reference',
          'expression' => 'ℹ︎entity_reference␟entity␜␜entity:media:image␝field_media_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
          'sourceTypeSettings' => [
            'storage' => ['target_type' => 'media'],
            'instance' => [
              'handler' => 'default:media',
              'handler_settings' => [
                'target_bundles' => ['image' => 'image'],
              ],
            ],
          ],
          'value' => \str_contains($sdc, 'required') ? $reference_media->id() : NULL,
        ],
      ],
    ];
    $json += $this->getPostContentsDefaults($node);

    // Only the `image-optional-with-example-and-additional-prop` SDC contains a
    // `heading` prop.
    if ($sdc !== 'image-optional-with-example-and-additional-prop') {
      unset($json['model'][$uuid]['resolved']['heading']);
      unset($json['model'][$uuid]['source']['heading']);
    }

    $module_path = \Drupal::service(ModuleExtensionList::class)->getPath('canvas');
    $expected_preview_html = str_replace('Canvas/MODULE/PATH', $module_path, $expected_preview_html);
    \assert($reference_media->field_media_image->entity instanceof FileInterface);
    $expected_preview_html = str_replace('!!REFERENCED_MEDIA!!', $reference_media->field_media_image->src_with_alternate_widths->getGeneratedUrl(), $expected_preview_html);

    unset($json['html'], $json['isPublished'], $json['isNew'], $json['hasUnsavedStatusChange']);
    $this->request(Request::create('/canvas/api/v0/layout/node/1', method: 'POST', content: json_encode($json, JSON_THROW_ON_ERROR)));
    // Ensure the component is rendered using the expected markup.
    $this->assertRaw('<!-- canvas-start-166c9eee-35e9-4795-8c6f-24537728e95e -->' . $expected_preview_html . '<!-- canvas-end-166c9eee-35e9-4795-8c6f-24537728e95e -->');
  }

  public function testInvalidFormValuesAreReturned(): void {
    $this->setUpCurrentUser([], [
      'administer nodes',
      'administer url aliases',
      PageRegion::ADMIN_PERMISSION,
      'edit any article content',
    ]);
    $content = $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1'))->getContent();
    self::assertIsString($content);
    $json = \json_decode($content, TRUE);
    self::assertEquals('Anonymous (0)', $json['entity_form_fields']['uid[0][target_id]']);
    unset($json['html'], $json['isPublished'], $json['isNew'], $json['hasUnsavedStatusChange']);
    $json['entity_form_fields']['uid[0][target_id]'] = 'This is not a user';
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $json += $this->getPostContentsDefaults($node);
    $content = $this->request(Request::create('/canvas/api/v0/layout/node/1', method: 'POST', content: json_encode($json, JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $content->getStatusCode());
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $violations = $this->container->get(AutoSaveManager::class)->getEntityFormViolations($node);
    self::assertCount(1, $violations);
    self::assertEquals('This is not a user', $violations[0]?->getInvalidValue());

    // Even though 'This is not a user' is not a valid user, the GET response
    // should still contain the invalid value the user sent so that another user
    // can fix the invalid value.
    $content = $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1'))->getContent();
    self::assertIsString($content);
    $json = \json_decode($content, TRUE);
    self::assertEquals('This is not a user', $json['entity_form_fields']['uid[0][target_id]']);
  }

  public function testUsersWithLesserPermissionsDoNotWipeValuesTheyCannotAccess(): void {
    $admin = $this->setUpCurrentUser([], [
      'administer nodes',
      'administer url aliases',
      PageRegion::ADMIN_PERMISSION,
      'edit any article content',
    ]);
    $node = Node::load(1);
    \assert($node instanceof NodeInterface);
    $original_title = $node->label();
    self::assertEquals(0, (int) $node->getOwnerId());
    $content = $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1'))->getContent();
    self::assertIsString($content);
    $json = \json_decode($content, TRUE);
    self::assertEquals('Anonymous (0)', $json['entity_form_fields']['uid[0][target_id]']);
    unset($json['html'], $json['isPublished'], $json['isNew'], $json['hasUnsavedStatusChange']);
    $json['entity_form_fields']['uid[0][target_id]'] = \sprintf('%s (%d)', $admin->getDisplayName(), $admin->id());
    $response = $this->request(Request::create('/canvas/api/v0/layout/node/1', method: 'POST', content: json_encode($json + $this->getPostContentsDefaults($node), JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    // We should have an entry in auto-save with the new value.
    self::assertNotNull($node->id());
    $node = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->loadUnchanged($node->id());
    \assert($node instanceof NodeInterface);
    self::assertEquals(0, (int) $node->getOwnerId());
    self::assertEquals($original_title, $node->label());
    $autoSave = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($node);
    self::assertFalse($autoSave->isEmpty());
    \assert($autoSave->entity instanceof NodeInterface);
    self::assertEquals($admin->id(), (int) $autoSave->entity->getOwnerId());
    self::assertEquals($original_title, $autoSave->entity->label());

    // Now login as a user who cannot access that field.
    $this->setUpCurrentUser([], [
      'administer url aliases',
      PageRegion::ADMIN_PERMISSION,
      'edit any article content',
    ]);
    $content = $this->parentRequest(Request::create('/canvas/api/v0/layout/node/1'))->getContent();
    self::assertIsString($content);
    $json = \json_decode($content, TRUE);
    // The author field should not be in the response for this user because they
    // do not have the 'administer nodes' permission.
    self::assertArrayNotHasKey('uid[0][target_id]', $json['entity_form_fields']);

    // Make an edit as this user.
    unset($json['html'], $json['isPublished'], $json['isNew'], $json['hasUnsavedStatusChange']);
    $new_title = $this->randomMachineName();
    $json['entity_form_fields']['title[0][value]'] = $new_title;
    $content = $this->request(Request::create('/canvas/api/v0/layout/node/1', method: 'POST', content: json_encode($json + $this->getPostContentsDefaults($node), JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $content->getStatusCode());

    // We should have an entry in auto-save with the new title value, but the
    // edit to the author from the admin user should be retained.
    self::assertNotNull($node->id());
    $node = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->loadUnchanged($node->id());
    \assert($node instanceof NodeInterface);
    self::assertEquals(0, (int) $node->getOwnerId());
    self::assertEquals($original_title, $node->label());
    $autoSave = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($node);
    self::assertFalse($autoSave->isEmpty());
    \assert($autoSave->entity instanceof NodeInterface);
    self::assertEquals($admin->id(), (int) $autoSave->entity->getOwnerId());
    self::assertEquals($new_title, $autoSave->entity->label());
  }

  /**
   * Tests that a slash-only alias from the editor cannot be published.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\StorablePathAliasConstraintValidator
   */
  public function testSlashOnlyPathAliasIsNotPublished(): void {
    $this->setUpCurrentUser([], [
      Page::EDIT_PERMISSION,
      'administer url aliases',
      'publish auto-saves',
    ]);
    $page = Page::create([
      'title' => 'Path alias test page',
      'status' => TRUE,
      'components' => [],
      'path' => ['alias' => '/editor-alias'],
    ]);
    $page->save();
    $path_alias_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('path_alias');
    $path_alias_ids = $path_alias_storage->getQuery()->accessCheck(FALSE)->condition('path', '/page/' . $page->id())->execute();
    self::assertCount(1, $path_alias_ids);
    $path_alias_id = \reset($path_alias_ids);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);

    // Auto-saving a slash-only alias keeps the stored alias in the auto-saved
    // page, and records the violation.
    $url = $this->getLayoutUrl($page)->toString();
    $json = \json_decode((string) $this->parentRequest(Request::create($url))->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    self::assertSame('/editor-alias', $json['entity_form_fields']['path[0][alias]']);
    unset($json['isNew'], $json['isPublished'], $json['html'], $json['hasUnsavedStatusChange']);
    $json['entity_form_fields']['path[0][alias]'] = '/';
    $json['entity_form_fields']['title[0][value]'] = 'Path alias test page, edited';
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($json + $this->getPostContentsDefaults($page), \JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $auto_save_entity = $auto_save_manager->getAutoSaveEntity($page)->entity;
    self::assertInstanceOf(Page::class, $auto_save_entity);
    self::assertSame('Path alias test page, edited', $auto_save_entity->label());
    self::assertSame('/editor-alias', $auto_save_entity->get('path')->first()?->get('alias')->getValue());
    self::assertSame([
      'path.0.alias' => 'The alias / cannot consist only of slashes.',
    ], self::violationsToArray($auto_save_manager->getEntityFormViolations($page)));
    // The editor keeps showing the invalid alias, so it can be corrected.
    $json = \json_decode((string) $this->parentRequest(Request::create($url))->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    self::assertSame('/', $json['entity_form_fields']['path[0][alias]']);

    // Publishing is rejected while the violation is unresolved.
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertSame(
      [['path.0.alias', 'The alias / cannot consist only of slashes.']],
      self::getErrorPointersAndDetails($response),
    );

    // An auto-saved slash-only alias, as could be stored before the violation
    // was recorded, cannot be published either.
    $auto_save_manager->saveEntityFormViolations($page);
    $auto_save_entity->set('path', ['alias' => '/', 'pid' => $path_alias_id]);
    $auto_save_manager->saveEntity($auto_save_entity);
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertSame(
      [['path.0.alias', 'The alias <em class="placeholder">/</em> cannot consist only of slashes.']],
      self::getErrorPointersAndDetails($response),
    );

    // Neither the page nor its path alias were changed.
    $page_id = $page->id();
    \assert($page_id !== NULL);
    $page = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged($page_id);
    \assert($page instanceof Page);
    self::assertSame('Path alias test page', $page->label());
    $path_alias = $path_alias_storage->loadUnchanged($path_alias_id);
    \assert($path_alias instanceof PathAliasInterface);
    self::assertSame('/editor-alias', $path_alias->getAlias());
    self::assertSame([$path_alias_id => $path_alias_id], $path_alias_storage->getQuery()->accessCheck(FALSE)->condition('path', '/page/' . $page->id())->execute());
  }

  /**
   * Tests publishing violations that both the form and the entity report.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::post()
   */
  public function testPublishReportsFormAndEntityViolationsOnce(): void {
    $this->setUpCurrentUser([], [
      Page::EDIT_PERMISSION,
      'administer url aliases',
      'publish auto-saves',
    ]);
    $page = Page::create(['title' => 'Page', 'components' => [], 'path' => ['alias' => '/taken']]);
    $page->save();
    $other_page = Page::create(['title' => 'Other page', 'components' => []]);
    $other_page->save();
    // A duplicate alias, as could be stored before path aliases of pages were
    // validated.
    PathAlias::create(['path' => '/page/' . $other_page->id(), 'alias' => '/taken', 'langcode' => 'en'])->save();
    $other_page = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged((string) $other_page->id());
    \assert($other_page instanceof Page);

    // Both the path alias widget and the page reject the unchanged alias when
    // only the title is changed: publishing reports that once.
    $url = $this->getLayoutUrl($other_page)->toString();
    $json = \json_decode((string) $this->parentRequest(Request::create($url))->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    unset($json['isNew'], $json['isPublished'], $json['html'], $json['hasUnsavedStatusChange']);
    $json['entity_form_fields']['title[0][value]'] = 'Other page, edited';
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($json + $this->getPostContentsDefaults($other_page), \JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertSame(
      [['path.0.alias', 'The alias /taken is already in use in this language.']],
      self::getErrorPointersAndDetails($response),
    );

    // Different violations of the same property are all reported.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    $auto_save_manager->saveEntityFormViolations($other_page, new ConstraintViolationList([
      new ConstraintViolation('Another alias error.', NULL, [], NULL, 'path.0.alias', '/taken'),
    ]));
    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    self::assertSame(
      [
        ['path.0.alias', 'The alias <em class="placeholder">/taken</em> is already in use in this language.'],
        ['path.0.alias', 'Another alias error.'],
      ],
      self::getErrorPointersAndDetails($response),
    );
    self::assertSame('Other page', $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged((string) $other_page->id())?->label());
  }

  /**
   * Tests that an unchanged metatag round-trip creates no auto-save entry.
   *
   * The metatag field stores its tags as one opaque JSON string, so the
   * auto-save hash is sensitive to their order. MetatagFieldItem::preSave()
   * sorts them by key, but that runs only on a real entity save; the
   * metatag_firehose widget re-emits them in form order. Posting the layout
   * back untouched therefore yields identical tag data in a different order,
   * which without normalization hashes differently and produces a phantom
   * auto-save entry that then blocks publish actions after an unpublish.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
   * @see \Drupal\metatag\Plugin\Field\FieldType\MetatagFieldItem::preSave()
   */
  public function testMetatagUnchangedRoundTripCreatesNoAutoSave(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['metatag']);
    $this->setUpCurrentUser([], [Page::EDIT_PERMISSION]);

    $page = Page::create([
      'title' => 'Phantom auto-save test page',
      'components' => [],
    ]);
    $page->save();

    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertTrue(
      $autoSave->getAutoSaveEntity($page)->isEmpty(),
      'No auto-save entry exists for a freshly created page.',
    );

    $url = $this->getLayoutUrl($page)->toString();

    // GET the layout — when metatag is installed this returns entity_form_fields
    // populated with the page's default metatag token values.
    $content = (string) $this->parentRequest(Request::create($url))->getContent();
    $json = \json_decode($content, TRUE, flags: \JSON_THROW_ON_ERROR);

    $metatag_form_keys = \array_keys(\array_filter(
      $json['entity_form_fields'],
      static fn (string $key): bool => \str_starts_with($key, 'metatags'),
      ARRAY_FILTER_USE_KEY,
    ));
    self::assertNotEmpty(
      $metatag_form_keys,
      'Installing metatag must add metatag form fields to the canvas_page layout response.',
    );

    // POST the layout back with the metatag values untouched. The widget
    // re-emits the same tags in form order rather than the sorted order the
    // entity was saved in, so only normalizeEntity()'s sorting keeps the hash
    // equal to the stored entity's hash.
    $post_json = $json;
    unset($post_json['isNew'], $post_json['isPublished'], $post_json['html'], $post_json['hasUnsavedStatusChange']);
    $post_json += $this->getPostContentsDefaults($page);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post_json, \JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    self::assertTrue(
      $autoSave->getAutoSaveEntity($page)->isEmpty(),
      'Posting default metatag values must not create a phantom auto-save entry.',
    );

    // Confirm that a genuinely custom metatag value DOES produce an auto-save.
    $metatag_title_key = \array_values(\array_filter(
      $metatag_form_keys,
      static fn (string $key): bool => \str_contains($key, '[title]'),
    ))[0] ?? NULL;
    self::assertNotNull(
      $metatag_title_key,
      'The metatag title field must be present in canvas_page metatag form fields.',
    );

    $custom_json = $json;
    $custom_json['entity_form_fields'][$metatag_title_key] = 'Custom SEO title, not a token';
    unset($custom_json['isNew'], $custom_json['isPublished'], $custom_json['html'], $custom_json['hasUnsavedStatusChange']);
    $custom_json += $this->getPostContentsDefaults($page);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($custom_json, \JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    $autoSaveEntity = $autoSave->getAutoSaveEntity($page)->entity;
    self::assertInstanceOf(
      Page::class,
      $autoSaveEntity,
      'Posting a custom metatag title must create an auto-save entry.',
    );
    $raw = $autoSaveEntity->get('metatags')->getValue();
    $decoded = Json::decode($raw[0]['value'] ?? '{}');
    self::assertSame('Custom SEO title, not a token', ($decoded ?? [])['title'] ?? NULL);

    // Publish that custom title, then round-trip the layout untouched once
    // more, now that the field carries a user-supplied tag value alongside the
    // default ones.
    $autoSaveEntity->save();
    $autoSave->delete($autoSaveEntity);
    $page = $autoSaveEntity;

    $content = (string) $this->parentRequest(Request::create($url))->getContent();
    $json = \json_decode($content, TRUE, flags: \JSON_THROW_ON_ERROR);
    $post_json = $json;
    unset($post_json['isNew'], $post_json['isPublished'], $post_json['html'], $post_json['hasUnsavedStatusChange']);
    $post_json += $this->getPostContentsDefaults($page);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post_json, \JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    self::assertTrue(
      $autoSave->getAutoSaveEntity($page)->isEmpty(),
      'Round-tripping a page whose metatags carry a custom value must not create a phantom auto-save entry.',
    );

    // Finally, a page stored without any metatag data — e.g. one created
    // before the metatag module was installed. The metatag_firehose widget
    // prefills metatag's config defaults into the form, so the layout POST
    // echoes tags the entity does not store. Those must canonicalize to
    // nothing: ::preSave() would strip them on a real save, so publishing the
    // difference could never converge to a clean state.
    $empty_page = Page::create([
      'title' => 'Empty metatags page',
      'components' => [],
      'metatags' => [],
    ]);
    $empty_page->save();
    self::assertTrue($empty_page->get('metatags')->isEmpty());
    self::assertTrue($autoSave->getAutoSaveEntity($empty_page)->isEmpty());

    $url = $this->getLayoutUrl($empty_page)->toString();
    $json = \json_decode((string) $this->parentRequest(Request::create($url))->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    // The layout GET carries no metatag form values for this page, but when
    // the editor opens the page data form, the metatag_firehose widget
    // prefills tags the entity does not store with metatag's config defaults,
    // and the client echoes them into subsequent layout POSTs.
    // @see \Drupal\metatag\Plugin\Field\FieldWidget\MetatagFirehose::formElement()
    $post_json = $json;
    $post_json['entity_form_fields']['metatags[0][basic][title]'] = '[current-page:title] | [site:name]';
    unset($post_json['isNew'], $post_json['isPublished'], $post_json['html'], $post_json['hasUnsavedStatusChange']);
    $post_json += $this->getPostContentsDefaults($empty_page);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post_json, \JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    self::assertTrue(
      $autoSave->getAutoSaveEntity($empty_page)->isEmpty(),
      'Round-tripping a page stored without metatag data must not create a phantom auto-save entry from widget-prefilled defaults.',
    );

    // Lastly, the no-module-churn path into that same empty-storage state: a
    // site admin edits Canvas's metatag defaults for canvas_page to also hold
    // Canvas's field-level default tokens (the natural choice at
    // /admin/config/search/metatag). MetatagFieldItem::preSave() then strips
    // every stored tag on the next real save, so the page persists `{}` while
    // the widget keeps prefilling the tokens.
    // @see \Drupal\canvas\Hook\PageHooks::entityBaseFieldInfo()
    $canvas_page_defaults = MetatagDefaults::load(Page::ENTITY_TYPE_ID);
    \assert($canvas_page_defaults instanceof MetatagDefaults);
    $canvas_page_defaults->set('tags', [
      'title' => '[canvas_page:title] | [site:name]',
      'description' => '[canvas_page:description]',
      'canonical_url' => '[canvas_page:url]',
      'image_src' => '[canvas_page:image:entity:field_media_image:entity:url]',
    ])->save();

    $stripped_page = Page::create([
      'title' => 'Stripped-by-defaults page',
      'components' => [],
    ]);
    $stripped_page->save();
    // preSave() stripped all three field-default tags as config-default
    // matches.
    self::assertSame('[]', $stripped_page->get('metatags')->getValue()[0]['value'] ?? NULL);
    self::assertTrue($autoSave->getAutoSaveEntity($stripped_page)->isEmpty());

    $url = $this->getLayoutUrl($stripped_page)->toString();
    $json = \json_decode((string) $this->parentRequest(Request::create($url))->getContent(), TRUE, flags: \JSON_THROW_ON_ERROR);
    $post_json = $json;
    // The widget prefill the client would echo back.
    $post_json['entity_form_fields']['metatags[0][basic][title]'] = '[canvas_page:title] | [site:name]';
    unset($post_json['isNew'], $post_json['isPublished'], $post_json['html'], $post_json['hasUnsavedStatusChange']);
    $post_json += $this->getPostContentsDefaults($stripped_page);
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post_json, \JSON_THROW_ON_ERROR)));
    self::assertEquals(Response::HTTP_OK, $response->getStatusCode());

    self::assertTrue(
      $autoSave->getAutoSaveEntity($stripped_page)->isEmpty(),
      'A page whose stored tags were stripped as config-default matches must not phantom when the widget echoes those defaults back.',
    );
  }

  /**
   * Tests that replacing a metatag value with a config default is a change.
   *
   * A tag whose stored value is Canvas's field-level default token renders
   * differently than metatag's own config-level default for that tag, so
   * overwriting the former with the latter is a real edit and must produce an
   * auto-save entry. Normalization sorts tags; it does not classify them.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::normalizeEntity()
   */
  public function testMetatagValueMatchingConfigDefaultIsAChange(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['metatag']);

    // A bundle-level metatag default distinct from Canvas's own field
    // default for the same tag.
    // @see \Drupal\canvas\Hook\PageHooks::entityBaseFieldInfo()
    $canvas_page_defaults = MetatagDefaults::load(Page::ENTITY_TYPE_ID);
    \assert($canvas_page_defaults instanceof MetatagDefaults);
    $canvas_page_defaults->set('tags', [
      'description' => 'Global default description, not a Canvas token',
    ])->save();

    $page = Page::create([
      'title' => 'Metatag config default test page',
      'components' => [],
    ]);
    $page->save();

    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertTrue($autoSave->getAutoSaveEntity($page)->isEmpty());

    // Change only the `description` tag's raw value to match the metatag
    // config-level default set above, leaving the other tags untouched
    // (still matching Canvas's own field-level default).
    $raw = $page->get('metatags')->getValue();
    $tags = Json::decode($raw[0]['value'] ?? '{}') ?? [];
    $tags['description'] = 'Global default description, not a Canvas token';
    $page->set('metatags', Json::encode($tags));

    $autoSave->saveEntity($page);

    $autoSaveEntity = $autoSave->getAutoSaveEntity($page)->entity;
    self::assertInstanceOf(
      Page::class,
      $autoSaveEntity,
      'Overwriting a tag with metatag\'s config-level default must create an auto-save entry.',
    );
    $decoded = Json::decode($autoSaveEntity->get('metatags')->getValue()[0]['value'] ?? '{}') ?? [];
    self::assertSame('Global default description, not a Canvas token', $decoded['description'] ?? NULL);
  }

}
