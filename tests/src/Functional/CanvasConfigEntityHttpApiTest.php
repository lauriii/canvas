<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\canvas\Audit\ComponentAudit;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\CanvasHttpApiEligibleConfigEntityInterface;
use Drupal\canvas\Entity\Color;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Utility\Random;
use Drupal\Component\Uuid\Uuid;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\Entity\ConfigEntityType;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Url;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\media\Entity\Media;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\system\Entity\Menu;
use Drupal\Tests\canvas\Traits\ContribStrictConfigSchemaTestTrait;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\media\Traits\MediaTypeCreationTrait;
use Drupal\Tests\system\Functional\Cache\AssertPageCacheContextsAndTagsTrait;
use Drupal\user\UserInterface;
use GuzzleHttp\RequestOptions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests Canvas Config Entity Http Api.
 *
 * @internal
 * @legacy-covers \Drupal\canvas\Controller\ApiConfigControllers
 * @legacy-covers \Drupal\canvas\Controller\ApiConfigAutoSaveControllers
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
class CanvasConfigEntityHttpApiTest extends HttpApiTestBase {

  use ContribStrictConfigSchemaTestTrait;
  use GenerateComponentConfigTrait;
  use OpenApiSpecTrait;
  use AssertPageCacheContextsAndTagsTrait;
  use CreateTestJsComponentTrait;
  use MediaTypeCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'block',
    'canvas',
    'canvas_test_sdc',
    // Validate that a single invalid SDC doesn't break the component list.
    'canvas_broken_sdcs',
    'node',
    'field',
    'text',
  ];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  protected readonly UserInterface $httpApiUser;

  protected array $defaultFolders = [
    '0bac3d4b-3ee1-47e7-9124-0d0b6882055d' => [
      'name' => 'Atom/Media',
      'id' => '0bac3d4b-3ee1-47e7-9124-0d0b6882055d',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.document',
        'sdc.canvas_test_sdc.video',
      ],
    ],
    '1e06667f-933d-49ff-8966-c8ab5a11720d' => [
      'name' => 'Lists (Views)',
      'id' => '1e06667f-933d-49ff-8966-c8ab5a11720d',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.views_block.content_recent-block_1',
        'block.views_block.who_s_online-who_s_online_block',
      ],
    ],
    '344a9eb6-7abe-457e-b732-2698672f0779' => [
      'name' => 'Forms',
      'id' => '344a9eb6-7abe-457e-b732-2698672f0779',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.user_login_block',
      ],
    ],
    '359f17e0-9786-43e0-86cd-0619394bf12a' => [
      'name' => 'User',
      'id' => '359f17e0-9786-43e0-86cd-0619394bf12a',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.views_block.who_s_new-block_1',
      ],
    ],
    '54d29693-2b4e-46d2-83a6-8d6ffdbd7eae' => [
      'name' => 'Container/Special',
      'id' => '54d29693-2b4e-46d2-83a6-8d6ffdbd7eae',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.shoe_tab_group',
      ],
    ],
    '5ef4ff01-32b2-40d9-8471-15c9288c67ea' => [
      'name' => 'System',
      'id' => '5ef4ff01-32b2-40d9-8471-15c9288c67ea',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.system_clear_cache_block',
        'block.system_branding_block',
        'block.system_breadcrumb_block',
        'block.system_messages_block',
        'block.system_powered_by_block',
      ],
    ],
    '8150c8fa-26e9-403c-8225-852a32490c35' => [
      'name' => 'Atom/Text',
      'id' => '8150c8fa-26e9-403c-8225-852a32490c35',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.date',
        'sdc.canvas_test_sdc.heading',
        'sdc.canvas_test_sdc.shoe_badge',
      ],
    ],
    '8bacc99f-b9b8-418b-b14a-db564364592d' => [
      'name' => 'core',
      'id' => '8bacc99f-b9b8-418b-b14a-db564364592d',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.local_actions_block',
        'block.local_tasks_block',
        'block.page_title_block',
      ],
    ],
    '912ee056-75f7-490e-84ad-cc485e469f13' => [
      'name' => 'Menus',
      'id' => '912ee056-75f7-490e-84ad-cc485e469f13',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'block.system_menu_block.account',
        'block.system_menu_block.admin',
        'block.system_menu_block.footer',
        'block.system_menu_block.main',
        'block.system_menu_block.tools',
      ],
    ],
    'cf03636e-6f4f-4cef-992d-bcf319a7cb69' => [
      'name' => 'Other',
      'id' => 'cf03636e-6f4f-4cef-992d-bcf319a7cb69',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'marker.empty_slot',
        'marker.page_content',
        'sdc.canvas_broken_sdcs.invalid-filter',
        'sdc.canvas_broken_sdcs.malformed-image',
        'sdc.canvas_test_sdc.mixed-images-with-example',
        'sdc.canvas_test_sdc.multivalue-props',
        'sdc.canvas_test_sdc.my-cta',
        'sdc.canvas_test_sdc.component-mismatch-meta-enum',
        'sdc.canvas_test_sdc.component-mismatch-meta-enum-array-items',
        'sdc.canvas_test_sdc.component-no-meta-enum',
        'sdc.canvas_test_sdc.code-example',
        'sdc.canvas_test_sdc.banner',
        'sdc.canvas_test_sdc.card',
        'sdc.canvas_test_sdc.props-no-slots',
        'sdc.canvas_test_sdc.image-required-with-example',
        'sdc.canvas_test_sdc.card-with-stream-wrapper-image',
        'sdc.canvas_test_sdc.my-hero',
        'sdc.canvas_test_sdc.props-slots',
        'sdc.canvas_test_sdc.required-integer',
        'sdc.canvas_test_sdc.required-formatted-body',
        'sdc.canvas_test_sdc.required-plain-string',
        'sdc.canvas_test_sdc.my-section',
        'sdc.canvas_test_sdc.crash',
        'sdc.canvas_test_sdc.card-with-local-image',
        'sdc.canvas_test_sdc.image-optional-with-example',
        'sdc.canvas_test_sdc.image',
        'sdc.canvas_test_sdc.attributes',
        'sdc.canvas_test_sdc.image-optional-with-example-and-additional-prop',
        'sdc.canvas_test_sdc.select-fields',
        'sdc.canvas_test_sdc.sparkline',
        'sdc.canvas_test_sdc.tags',
        'sdc.canvas_test_sdc.image-optional-without-example',
        'sdc.canvas_test_sdc.card-with-remote-image',
        'sdc.canvas_test_sdc.image-gallery',
        'sdc.canvas_test_sdc.druplicon',
        'sdc.canvas_test_sdc.image-without-ref',
        'sdc.canvas_test_sdc.color-valid',
      ],
    ],
    'd0ba87b2-79b4-4622-98e1-cf82dc3655a0' => [
      'name' => 'Container',
      'id' => 'd0ba87b2-79b4-4622-98e1-cf82dc3655a0',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.columns',
        'sdc.canvas_test_sdc.grid-container',
        'sdc.canvas_test_sdc.one_column',
        'sdc.canvas_test_sdc.two_column',
      ],
    ],
    'd64b91c6-f99e-43fc-b251-777c7e2f4669' => [
      'name' => 'Atom/Tabs',
      'id' => 'd64b91c6-f99e-43fc-b251-777c7e2f4669',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.shoe_tab_panel',
        'sdc.canvas_test_sdc.shoe_tab',
      ],
    ],
    'e3fac676-8929-4205-abe8-df94ec85e0d2' => [
      'name' => 'Status',
      'id' => 'e3fac676-8929-4205-abe8-df94ec85e0d2',
      'type' => 'component',
      'weight' => 0,
      'items' => [
        'sdc.canvas_test_sdc.experimental',
        'sdc.canvas_test_sdc.deprecated',
      ],
    ],
  ];

  protected readonly UserInterface $limitedPermissionsUser;

  protected function setUp(): void {
    parent::setUp();
    $user = $this->createUser([
      'administer themes',
      Page::EDIT_PERMISSION,
      Component::ADMIN_PERMISSION,
      AssetLibrary::ADMIN_PERMISSION,
      BrandKit::ADMIN_PERMISSION,
      JavaScriptComponent::ADMIN_PERMISSION,
      Pattern::ADMIN_PERMISSION,
      PageVariant::ADMIN_PERMISSION,
      Folder::ADMIN_PERMISSION,
      ContentTemplate::ADMIN_PERMISSION,
      Color::ADMIN_PERMISSION,
    ]);
    \assert($user instanceof UserInterface);
    $this->httpApiUser = $user;

    // Create a user with an arbitrary permission that is not related to
    // accessing any Canvas resources.
    $user2 = $this->createUser(['view media']);
    \assert($user2 instanceof UserInterface);
    $this->limitedPermissionsUser = $user2;
  }

  /**
   * Ensures the `canvas_config_entity_type_id` route requirement does its work.
   */
  public function testNonCanvasConfigEntity(): void {
    // The System module comes with the Menu config entity, and multiple are
    // created upon installation.
    $this->assertNotEmpty(Menu::loadMultiple());

    // But accessing it results in a 404 HTML response: not a single clue that
    // this is *almost* an HTTP API route.
    $response = $this->makeApiRequest('GET', Url::fromUri('base:/canvas/api/v0/config/menu'), []);
    $this->assertSame(404, $response->getStatusCode());
    $this->assertSame('application/json', $response->getHeader('Content-Type')[0]);

    // Even as a logged in user with correct permission.
    $this->drupalLogin($this->httpApiUser);
    $response = $this->makeApiRequest('GET', Url::fromUri('base:/canvas/api/v0/config/menu'), []);
    $this->assertSame(404, $response->getStatusCode());
    $this->assertSame('application/json', $response->getHeader('Content-Type')[0]);
  }

  /**
   * @see \Drupal\canvas\Entity\Pattern
   */
  public function testPattern(): void {
    // cspell:ignore testpatternpleaseignore
    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization('pattern');

    $base = rtrim(base_path(), '/');
    $list_url = Url::fromUri("base:/canvas/api/v0/config/pattern");
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/pattern/disabled_pattern");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    $pattern = Pattern::create([
      'id' => 'disabled_pattern',
      'label' => 'Disabled Pattern',
      'status' => FALSE,
      'component_tree' => [
          [
            'uuid' => '75144f9b-1bfc-4874-b848-b5889f066217',
            'component_id' => 'sdc.canvas_test_sdc.druplicon',
            'component_version' => '8fe3be948e0194e1',
            'inputs' => [],
          ],
      ],
    ]);
    $pattern->save();

    // The list response MUST NOT contain unpublished Patterns.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:pattern_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Admin should not be able to get disabled pattern from the Canvas HTTP API.
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 403, ['user.permissions'], ['4xx-response', 'config:canvas.pattern.disabled_pattern', 'http_response'], 'UNCACHEABLE (request policy)', 'UNCACHEABLE (403)');
    $this->assertSame([
      'errors' => [''],
    ], $body);

    $pattern->delete();

    // Create a Pattern via the Canvas HTTP API, but forget crucial data that causes
    // the required shape to be violated: 500, courtesy of OpenAPI.
    $pattern_to_send = [
      'name' => 'Test pattern, please ignore',
      'layout' => NULL,
      'model' => NULL,
    ];
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/pattern]. [Keyword validation failed: Value cannot be null in layout]',
    ], $body, 'Fails with missing data.');

    // Add missing crucial data, but leave a required shape violation: 500,
    // courtesy of OpenAPI.
    $pattern_to_send['layout'] = [
      [
        'uuid' => 'a3ade070-dc70-4989-b078-85cfd8fc741e',
        'nodeType' => 'component',
        'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
        'slots' => [],
      ],
      [
        'uuid' => '67d6b081-a62f-463c-a5d8-42a145ec7243',
        'nodeType' => 'component',
        'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
        'slots' => [],
      ],
    ];
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/pattern]. [Keyword validation failed: Value cannot be null in model]',
    ], $body, 'Fails with invalid shape.');

    // Meet data shape requirements, but violate internal consistency for
    // `model` (`inputs` on server side): 422 (i.e. validation constraint
    // violation).
    $pattern_to_send['model'] = [];
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => '"Heading" in Canvas test SDC with props but no slots is required.',
          'source' => ['pointer' => 'model.a3ade070-dc70-4989-b078-85cfd8fc741e.heading'],
        ],
        [
          'detail' => '"Heading" in Canvas test SDC with props but no slots is required.',
          'source' => ['pointer' => 'model.67d6b081-a62f-463c-a5d8-42a145ec7243.heading'],
        ],
      ],
    ], $body);

    // Meet data shape requirements, but violate internal consistency for
    // `layout` (`tree` on server side): 422 (i.e. validation constraint
    // violation).
    $generate_static_prop_source = function (string $label): array {
      return [
        'sourceType' => 'static:field_item:string',
        'value' => "Hello, $label!",
        'expression' => 'ℹ︎string␟value',
      ];
    };
    $pattern_to_send['model'] = [
      'a3ade070-dc70-4989-b078-85cfd8fc741e' => [
        'resolved' => [
          'heading' => $generate_static_prop_source('world')['value'],
        ],
        'source' => [
          'heading' => $generate_static_prop_source('world'),
        ],
      ],
      '67d6b081-a62f-463c-a5d8-42a145ec7243' => [
        'resolved' => [
          'heading' => $generate_static_prop_source('another world')['value'],
        ],
        'source' => [
          'heading' => $generate_static_prop_source('another world'),
        ],
      ],
    ];
    $pattern_to_send['layout'][] = [
      'uuid' => 'f01b9dc4-9a25-4ff0-ac79-c336f4f5b1cb',
      'nodeType' => 'component',
      'type' => 'block.system_main_block@irrelevant',
      'slots' => [],
    ];
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => "The 'canvas.component.block.system_main_block' config does not exist.",
          'source' => ['pointer' => 'layout.children.2.component_id'],
        ],
      ],
    ], $body);

    // Re-retrieve list: 200, unchanged.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:pattern_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Re-retrieve list: 200, unchanged, but now is a Dynamic Page Cache hit.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:pattern_list', 'http_response'], 'UNCACHEABLE (request policy)', 'HIT');
    $this->assertSame([], $body);

    // Create a Pattern via the Canvas HTTP API, with an empty ID: 422.
    array_pop($pattern_to_send['layout']);
    $request_options[RequestOptions::JSON] = ['id' => ''] + $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'Enter a name that contains letters or numbers.',
          'source' => ['pointer' => 'id'],
        ],
      ],
    ], $body);

    // Create a Pattern via the Canvas HTTP API, correctly: 201.
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/pattern/testpatternpleaseignore",
      ],
    ]);
    $expected_pattern_normalization = [
      'layoutModel' => [
        'layout' => [
          [
            'uuid' => 'a3ade070-dc70-4989-b078-85cfd8fc741e',
            'nodeType' => 'component',
            'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
            'name' => NULL,
            'slots' => [],
          ],
          [
            'uuid' => '67d6b081-a62f-463c-a5d8-42a145ec7243',
            'nodeType' => 'component',
            'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
            'name' => NULL,
            'slots' => [],
          ],
        ],
        'model' => [
          'a3ade070-dc70-4989-b078-85cfd8fc741e' => [
            'source' => [
              'heading' => [
                'sourceType' => 'static:field_item:string',
                'expression' => 'ℹ︎string␟value',
              ],
            ],
            'resolved' => [
              'heading' => 'Hello, world!',
            ],
          ],
          '67d6b081-a62f-463c-a5d8-42a145ec7243' => [
            'source' => [
              'heading' => [
                'sourceType' => 'static:field_item:string',
                'expression' => 'ℹ︎string␟value',
              ],
            ],
            'resolved' => [
              'heading' => 'Hello, another world!',
            ],
          ],
        ],
      ],
      'name' => 'Test pattern, please ignore',
      'id' => 'testpatternpleaseignore',
      // An unsynced pattern is not a no-code component: it has no props or
      // slots. Empty JSON objects decode to empty arrays.
      'synced' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [],
      'default_markup' => '<!-- canvas-start-a3ade070-dc70-4989-b078-85cfd8fc741e --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-a3ade070-dc70-4989-b078-85cfd8fc741e/heading -->Hello, world!<!-- canvas-prop-end-a3ade070-dc70-4989-b078-85cfd8fc741e/heading --></h1>
</div>
<!-- canvas-end-a3ade070-dc70-4989-b078-85cfd8fc741e --><!-- canvas-start-67d6b081-a62f-463c-a5d8-42a145ec7243 --><div  data-component-id="canvas_test_sdc:props-no-slots" style="font-family: Helvetica, Arial, sans-serif; width: 100%; height: 100vh; background-color: #f5f5f5; display: flex; justify-content: center; align-items: center; flex-direction: column; text-align: center; padding: 20px; box-sizing: border-box;">
  <h1 style="font-size: 3em; margin: 0.5em 0; color: #333;"><!-- canvas-prop-start-67d6b081-a62f-463c-a5d8-42a145ec7243/heading -->Hello, another world!<!-- canvas-prop-end-67d6b081-a62f-463c-a5d8-42a145ec7243/heading --></h1>
</div>
<!-- canvas-end-67d6b081-a62f-463c-a5d8-42a145ec7243 -->',
      'css' => '',
      'js_header' => '',
      'js_footer' => '',
    ];
    $this->assertSame($expected_pattern_normalization, $body);
    // The same normalization should be present when GETting the `Location`.
    $body = $this->assertExpectedResponse('GET', Url::fromUri("base:/canvas/api/v0/config/pattern/testpatternpleaseignore"), [], 200, ['languages:language_interface', 'theme', 'user.permissions'], ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots', 'config:canvas.pattern.testpatternpleaseignore', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_pattern_normalization, $body);

    // Creating a Pattern with an already-in-use ID: 409.
    $request_options[RequestOptions::JSON] = ['id' => 'testpatternpleaseignore'] + $pattern_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 409, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        "'pattern' entity with ID 'testpatternpleaseignore' already exists.",
      ],
    ], $body);

    // Create a (more realistic) Pattern with nested components, but missing
    // prop: 422.
    $nested_components_pattern = $pattern_to_send;
    $nested_components_pattern['name'] = 'Nested';
    $nested_components_pattern['layout'] = [
      [
        'nodeType' => 'component',
        'slots' => [
          [
            'components' => [
              [
                'uuid' => 'a3ade070-dc70-4989-b078-85cfd8fc741e',
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
                'slots' => [],
              ],
              [
                'uuid' => '67d6b081-a62f-463c-a5d8-42a145ec7243',
                'nodeType' => 'component',
                'type' => 'sdc.canvas_test_sdc.props-no-slots@d34b93534777207a',
                'slots' => [],
              ],
            ],
            'id' => 'c4074d1f-149a-4662-aaf3-615151531cf6/content',
            'name' => 'content',
            'nodeType' => 'slot',
          ],
        ],
        'type' => 'sdc.canvas_test_sdc.one_column@80cc82f44d0a94f2',
        'uuid' => 'c4074d1f-149a-4662-aaf3-615151531cf6',
      ],
    ];
    $request_options[RequestOptions::JSON] = $nested_components_pattern;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => '"Width" in One Column is required.',
          'source' => ['pointer' => 'model.c4074d1f-149a-4662-aaf3-615151531cf6.width'],
        ],
      ],
    ], $body);

    // Add missing missing prop: 201.
    $nested_components_pattern['model']['c4074d1f-149a-4662-aaf3-615151531cf6'] = [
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
    ];
    $request_options[RequestOptions::JSON] = $nested_components_pattern;
    $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/pattern/nested",
      ],
    ]);

    // Delete the nested Pattern via the Canvas HTTP API: 204.
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/pattern/nested'), [], 204, NULL, NULL, NULL, NULL);

    // Create a Pattern from a grid, whose child has a placement: 201. The
    // request, list, and pattern editor responses all carry the placement.
    $placement = ['tablet' => ['column' => 2, 'row' => 1, 'column_span' => 6, 'row_span' => 2]];
    $grid_pattern = $nested_components_pattern;
    $grid_pattern['name'] = 'Grid';
    $grid_pattern['layout'][0]['type'] = 'layout.grid@824e53c69c911720';
    $grid_pattern['layout'][0]['slots'][0]['components'] = [
      ['placement' => $placement] + $nested_components_pattern['layout'][0]['slots'][0]['components'][0],
    ];
    $grid_pattern['model'] = [
      'c4074d1f-149a-4662-aaf3-615151531cf6' => ['resolved' => ['gap' => 16, 'rows' => 4]],
      'a3ade070-dc70-4989-b078-85cfd8fc741e' => $nested_components_pattern['model']['a3ade070-dc70-4989-b078-85cfd8fc741e'],
    ];
    $request_options[RequestOptions::JSON] = $grid_pattern;
    $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/pattern/grid",
      ],
    ]);
    $response = $this->makeApiRequest('GET', $list_url, []);
    $this->assertSame(200, $response->getStatusCode(), (string) $response->getBody());
    $body = Json::decode((string) $response->getBody());
    $this->assertSame($placement, $body['grid']['layoutModel']['layout'][0]['slots'][0]['components'][0]['placement']);
    $response = $this->makeApiRequest('GET', Url::fromUri('base:/canvas/api/v0/layout-pattern/grid'), []);
    $this->assertSame(200, $response->getStatusCode(), (string) $response->getBody());
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/pattern/grid'), [], 204, NULL, NULL, NULL, NULL);

    // Re-retrieve list: 200, non-empty list. Dynamic Page Cache miss.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['languages:language_interface', 'user.permissions', 'theme'], ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots', 'config:pattern_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([
      "testpatternpleaseignore" => $expected_pattern_normalization,
    ], $body);
    // Use the individual URL in the list response body. Already requested
    // immediately after POSTing it, so should be a Dynamic Page Cache hit.
    $individual_body = $this->assertExpectedResponse('GET', Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), [], 200, ['languages:language_interface', 'user.permissions', 'theme'], ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots', 'config:canvas.pattern.testpatternpleaseignore', 'http_response'], 'UNCACHEABLE (request policy)', 'HIT');
    $expected_individual_body_normalization = $expected_pattern_normalization;
    $expected_individual_body_normalization['js_footer'] = str_replace('canvas\/api\/config\/pattern', 'canvas\/api\/config\/pattern\/testpatternpleaseignore', $expected_pattern_normalization['js_footer']);
    $this->assertSame($expected_individual_body_normalization, $individual_body);

    // Modify a Pattern incorrectly (shape-wise): 500.
    $request_options[RequestOptions::JSON] = [
      'name' => $pattern_to_send['name'],
      'layout' => $pattern_to_send['layout'],
      'model' => NULL,
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [patch /canvas/api/v0/config/pattern/{configEntityId}]. [Keyword validation failed: Value cannot be null in model]',
    ], $body, 'Fails with an invalid pattern.');

    // Modify a Pattern incorrectly (consistency-wise): 422.
    $request_options[RequestOptions::JSON] = [
      'name' => $pattern_to_send['name'],
      'layout' => $pattern_to_send['layout'],
      'model' => array_slice($pattern_to_send['model'], 1),
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => '"Heading" in Canvas test SDC with props but no slots is required.',
          'source' => ['pointer' => 'model.a3ade070-dc70-4989-b078-85cfd8fc741e.heading'],
        ],
      ],
    ], $body);

    // Modify a Pattern correctly: 200.
    $request_options[RequestOptions::JSON] = $pattern_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertSame($expected_individual_body_normalization, $body);

    // Partially modify a Pattern: 200.
    $pattern_to_send['name'] = 'Updated test pattern name';
    $expected_individual_body_normalization['name'] = $pattern_to_send['name'];
    $expected_pattern_normalization['name'] = $pattern_to_send['name'];
    $request_options[RequestOptions::JSON] = [
      'name' => $pattern_to_send['name'],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertSame($expected_individual_body_normalization, $body);

    // Re-retrieve list: 200, non-empty list. Dynamic Page Cache miss.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['languages:language_interface', 'user.permissions', 'theme'], ['config:canvas.component.sdc.canvas_test_sdc.props-no-slots', 'config:pattern_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([
      "testpatternpleaseignore" => $expected_pattern_normalization,
    ], $body);

    // Disable the pattern.
    Pattern::load('testpatternpleaseignore')?->disable()->save();
    // Assert that it no longer shows in the list.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, [
      'user.permissions',
    ], [
      'config:pattern_list',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Delete the sole remaining Pattern via the Canvas HTTP API: 204.
    $this->assertDeletionAndEmptyList(Url::fromUri('base:/canvas/api/v0/config/pattern/testpatternpleaseignore'), $list_url, 'config:pattern_list');

    // This was now tested full circle! ✅
  }

  /**
   * @see \Drupal\canvas\Controller\ApiConfigControllers::pageRegionGone()
   */
  public function testPageRegionApiIsGone(): void {
    $region = PageRegion::create([
      'theme' => 'stark',
      'region' => 'sidebar_first',
      'status' => TRUE,
      'component_tree' => [],
    ]);
    $region->save();
    self::assertNotInstanceOf(CanvasHttpApiEligibleConfigEntityInterface::class, $region);

    $this->drupalLogin($this->limitedPermissionsUser);
    $collection_url = Url::fromUri('base:/canvas/api/v0/config/page_region');
    $item_url = Url::fromUri('base:/canvas/api/v0/config/page_region/stark.sidebar_first');
    $expected = [
      'message' => 'Global regions were replaced by page templates.',
    ];
    $write_options = [
      RequestOptions::JSON => [],
    ];

    foreach ([
      ['GET', $collection_url, []],
      ['POST', $collection_url, $write_options],
      ['GET', $item_url, []],
      ['PATCH', $item_url, $write_options],
      ['DELETE', $item_url, []],
    ] as [$method, $url, $options]) {
      $page_cache = $method === 'GET' ? 'UNCACHEABLE (request policy)' : NULL;
      $dynamic_page_cache = $method === 'GET' ? 'UNCACHEABLE (no cacheability)' : NULL;
      $body = $this->assertExpectedResponse($method, $url, $options, Response::HTTP_GONE, NULL, NULL, $page_cache, $dynamic_page_cache);
      self::assertSame($expected, $body);
    }

    self::assertInstanceOf(PageRegion::class, PageRegion::load('stark.sidebar_first'));
    $this->drupalGet('/canvas/editor/page_region/stark.sidebar_first');
    $this->assertSession()->statusCodeEquals(Response::HTTP_FORBIDDEN);
  }

  /**
   * Tests that editing referenced media invalidates resolved template props.
   */
  public function testPageVariantResolvedInputsCacheability(): void {
    $this->drupalLogin($this->httpApiUser);
    $media_type = $this->createMediaType('image');
    $image_uri = $this->getRandomGenerator()->image(uniqid('public://') . '.png', '200x200', '400x400');
    $file = File::create(['uri' => $image_uri]);
    $file->save();
    $media = Media::create([
      'bundle' => $media_type->id(),
      'name' => 'Template image',
      'field_media_image' => ['target_id' => $file->id(), 'alt' => 'Original alt'],
      'status' => TRUE,
    ]);
    $media->save();
    JavaScriptComponent::create([
      'machineName' => 'cacheable_banner',
      'name' => 'Cacheable banner',
      'status' => TRUE,
      'props' => [
        'image' => ['title' => 'Image', 'type' => 'object', '$ref' => 'json-schema-definitions://canvas.module/image'],
        'text' => ['title' => 'Text', 'type' => 'string', 'contentMediaType' => 'text/html'],
      ],
      'slots' => [],
      'js' => ['original' => '', 'compiled' => ''],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ])->save();
    $component = Component::load('js.cacheable_banner');
    self::assertInstanceOf(Component::class, $component);
    $marker = Component::load('marker.page_content');
    self::assertInstanceOf(Component::class, $marker);
    PageVariant::create([
      'id' => 'cacheable',
      'label' => 'Cacheable',
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => [
            'image' => ['target_id' => (int) $media->id()],
            'text' => ['value' => '<p>Welcome</p>', 'format' => 'canvas_html_block'],
          ],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $marker->id(),
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
      ],
    ])->save();
    $url = Url::fromUri('base:/canvas/api/v0/config/page_variant/cacheable');
    foreach (['MISS', 'HIT'] as $cache_status) {
      $response = $this->makeApiRequest('GET', $url, []);
      self::assertSame(200, $response->getStatusCode());
      self::assertSame($cache_status, $response->getHeaderLine('X-Drupal-Dynamic-Cache'));
      $body = Json::decode((string) $response->getBody());
      self::assertSame('Original alt', $body['component_tree'][0]['inputs_resolved']['image']['alt']);
    }

    $media->set('field_media_image', ['target_id' => $file->id(), 'alt' => 'Updated alt']);
    $media->save();
    foreach (['MISS', 'HIT'] as $cache_status) {
      $body = $this->assertExpectedResponse('GET', $url, [], 200, ['languages:language_interface', 'theme', 'user.permissions'], [
        'config:canvas.page_variant.cacheable',
        'config:filter.format.canvas_html_block',
        'config:image.style.canvas_parametrized_width',
        'file:' . $file->id(),
        'http_response',
        'media:' . $media->id(),
      ], 'UNCACHEABLE (request policy)', $cache_status);
      self::assertIsArray($body);
      self::assertSame('Updated alt', $body['component_tree'][0]['inputs_resolved']['image']['alt']);
    }
  }

  /**
   * @see \Drupal\canvas\Entity\PageVariant
   * @see \Drupal\canvas\Controller\ApiSettingsController
   */
  public function testPageVariant(): void {
    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization('page_variant');

    $base = rtrim(base_path(), '/');
    $list_url = Url::fromUri('base:/canvas/api/v0/config/page_variant');
    $individual_url = Url::fromUri('base:/canvas/api/v0/config/page_variant/homepage');
    $settings_url = Url::fromUri('base:/canvas/api/v0/settings/default-page-variant');

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // The "Page content" marker ships in the module's default config.
    // @see config/install/canvas.component.marker.page_content.yml
    $marker_component = Component::load('marker.page_content');
    self::assertInstanceOf(ComponentInterface::class, $marker_component);
    $marker = [
      'uuid' => '14b2e2b7-5e05-42e2-9f6e-2ffdbb37df35',
      'component_id' => 'marker.page_content',
      'component_version' => $marker_component->getActiveVersion(),
      'inputs' => [],
    ];

    // POST without a "Page content" marker: 422.
    $request_options[RequestOptions::JSON] = [
      'id' => 'homepage',
      'label' => 'Homepage',
      'status' => TRUE,
      'component_tree' => [],
    ];
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => [
        [
          'detail' => 'A page variant must contain a "Page content" placement.',
          'source' => ['pointer' => 'layout'],
        ],
      ],
    ], $body);

    // POST with more than one marker: 422.
    $request_options[RequestOptions::JSON] = [
      'id' => 'homepage',
      'label' => 'Homepage',
      'status' => TRUE,
      'component_tree' => [
        $marker,
        ['uuid' => 'fa9ff0a8-e23a-492a-ab14-5460611fa2c1'] + $marker,
      ],
    ];
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => [
        [
          'detail' => 'A page variant must contain only one "Page content" placement, but found 2.',
          'source' => ['pointer' => 'layout'],
        ],
      ],
    ], $body);

    // POST a valid variant: 201.
    $variant_to_send = [
      'id' => 'homepage',
      'label' => 'Homepage',
      'description' => 'The default full-page layout.',
      'status' => TRUE,
      'component_tree' => [$marker],
    ];
    $request_options[RequestOptions::JSON] = $variant_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/page_variant/homepage",
      ],
    ]);
    $expected_normalization = [
      'id' => 'homepage',
      'label' => 'Homepage',
      'description' => 'The default full-page layout.',
      'status' => TRUE,
      'component_tree' => [[
        'parent_uuid' => NULL,
        'slot' => NULL,
        ...$marker,
        'label' => NULL,
        'inputs_resolved' => [],
      ],
      ],
    ];
    $this->assertSame($expected_normalization, $body);

    // GET individual returns the same normalization.
    $body = $this->assertExpectedResponse('GET', $individual_url, [], 200, ['user.permissions'], [
      'config:canvas.page_variant.homepage',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_normalization, $body);

    // GET list returns the variant; page variants are theme-independent so
    // there is no `theme` cache context.
    // @see \Drupal\canvas\Entity\PageVariant::refineListQuery()
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], [
      'config:page_variant_list',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame(['homepage' => $expected_normalization], $body);

    // POSTing the same ID again: 409.
    $request_options[RequestOptions::JSON] = $variant_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 409, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => [
        "'page_variant' entity with ID 'homepage' already exists.",
      ],
    ], $body);

    // PATCH updates label and description.
    $request_options[RequestOptions::JSON] = [
      'label' => 'Homepage (updated)',
      'description' => NULL,
    ];
    $body = $this->assertExpectedResponse('PATCH', $individual_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertSame('Homepage (updated)', $body['label']);
    self::assertNull($body['description']);
    self::assertSame($expected_normalization['component_tree'], $body['component_tree']);

    // PATCHing a tree without the marker: 422, the stored variant unchanged.
    $request_options[RequestOptions::JSON] = ['component_tree' => []];
    $body = $this->assertExpectedResponse('PATCH', $individual_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => [
        [
          'detail' => 'A page variant must contain a "Page content" placement.',
          'source' => ['pointer' => 'layout'],
        ],
      ],
    ], $body);

    // PATCHing the immutable `id` is silently ignored — updateFromClientSide
    // only applies label, description, component_tree and status.
    $request_options[RequestOptions::JSON] = ['id' => 'renamed'];
    $body = $this->assertExpectedResponse('PATCH', $individual_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertSame('homepage', $body['id']);

    // The site default page variant starts unset.
    $body = $this->assertExpectedResponse('GET', $settings_url, [], 200, ['user.permissions'], [
      'config:canvas.settings',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertSame(['default_page_variant' => NULL], $body);

    // PATCHing the default to a variant that does not exist: 422.
    $request_options[RequestOptions::JSON] = ['default_page_variant' => 'ghost'];
    $body = $this->assertExpectedResponse('PATCH', $settings_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => ['The page variant "ghost" does not exist.'],
    ], $body);

    // PATCHing without the `default_page_variant` key: 400. The OpenAPI
    // request validator would reject this before the controller, so bypass it
    // to prove the controller validates on its own.
    $request_options[RequestOptions::JSON] = ['unrelated' => 'key'];
    $request_options[RequestOptions::HEADERS]['X-NO-OPENAPI-VALIDATION'] = 'TRUE';
    $body = $this->assertExpectedResponse('PATCH', $settings_url, $request_options, 400, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => ['Missing default_page_variant.'],
    ], $body);
    unset($request_options[RequestOptions::HEADERS]['X-NO-OPENAPI-VALIDATION']);

    // PATCHing the default to the created variant persists it.
    $request_options[RequestOptions::JSON] = ['default_page_variant' => 'homepage'];
    $body = $this->assertExpectedResponse('PATCH', $settings_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertSame(['default_page_variant' => 'homepage'], $body);

    // The site default variant cannot be deleted.
    // @see \Drupal\canvas\EntityHandlers\PageVariantAccessControlHandler
    $response = $this->makeApiRequest('DELETE', $individual_url, [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
        'X-CSRF-Token' => $this->drupalGet('session/token'),
      ],
    ]);
    $this->assertSame(403, $response->getStatusCode());

    // The site default variant cannot be disabled either.
    // @see \Drupal\canvas\Plugin\Validation\Constraint\SiteDefaultPageVariantEnabledConstraint
    $request_options[RequestOptions::JSON] = ['status' => FALSE];
    $body = $this->assertExpectedResponse('PATCH', $individual_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => [
        [
          'detail' => 'The site default page variant cannot be disabled. Set another variant as the default first.',
          'source' => ['pointer' => 'status'],
        ],
      ],
    ], $body);

    // After clearing the default, the variant can be disabled. Disabled
    // variants remain visible to the management UI.
    $request_options[RequestOptions::JSON] = ['default_page_variant' => NULL];
    $body = $this->assertExpectedResponse('PATCH', $settings_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertSame(['default_page_variant' => NULL], $body);
    $request_options[RequestOptions::JSON] = ['status' => FALSE];
    $body = $this->assertExpectedResponse('PATCH', $individual_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertFalse($body['status']);
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], [
      'config:page_variant_list',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertIsArray($body);
    self::assertArrayHasKey('homepage', $body);

    // A disabled variant cannot become the site default: 422.
    $request_options[RequestOptions::JSON] = ['default_page_variant' => 'homepage'];
    $body = $this->assertExpectedResponse('PATCH', $settings_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame([
      'errors' => ['The page variant "homepage" is disabled and cannot be the site default.'],
    ], $body);

    // A disabled non-default variant can be deleted.
    $this->assertExpectedResponse('DELETE', $individual_url, [], 204, NULL, NULL, NULL, NULL);

    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], [
      'config:page_variant_list',
      'http_response',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertSame([], $body);

    // The settings endpoints require authentication and the `administer page
    // variants` permission.
    $this->drupalLogout();
    $response = $this->makeApiRequest('GET', $settings_url, []);
    $this->assertSame(401, $response->getStatusCode());
    $this->drupalLogin($this->limitedPermissionsUser);
    $response = $this->makeApiRequest('GET', $settings_url, []);
    $this->assertSame(403, $response->getStatusCode());
  }

  /**
   * Asserts the presence of a preview for a code component.
   *
   * Details of the preview are tested elsewhere.
   *
   * @see \Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource\JsComponentTest::testRenderJsComponent()
   * @see \Drupal\Tests\canvas\Kernel\Plugin\Canvas\ComponentSource\JsComponentTest::getExpectedClientSideInfos()
   */
  private static function assertPreviewForJavaScriptComponentIsPresentThenOmit(array $json, string $code_component_id, array $path_to_subset): array {
    $relevant_subset = NestedArray::getValue($json, $path_to_subset);
    self::assertIsArray($relevant_subset);
    self::assertArrayHasKey('default_markup', $relevant_subset);
    self::assertArrayHasKey('css', $relevant_subset);
    self::assertArrayHasKey('js_header', $relevant_subset);
    self::assertArrayHasKey('js_footer', $relevant_subset);
    self::assertStringContainsString("/canvas/api/v0/auto-saves/js/js_component/$code_component_id", $relevant_subset['default_markup']);
    self::assertStringContainsString("/canvas/api/v0/auto-saves/css/js_component/$code_component_id", $relevant_subset['css']);
    self::assertStringContainsString('<script type="application/json" data-drupal-selector="drupal-settings-json">', $relevant_subset['js_header']);
    self::assertStringContainsString('/canvas/api/v0/auto-saves/js/asset_library/global', $relevant_subset['js_footer']);
    unset(
      $relevant_subset['default_markup'],
      $relevant_subset['css'],
      $relevant_subset['js_header'],
      $relevant_subset['js_footer'],
    );
    NestedArray::setValue($json, $path_to_subset, $relevant_subset);
    return $json;
  }

  /**
   * @see \Drupal\canvas\Entity\JavaScriptComponent
   */
  public function testJavaScriptComponent(): void {
    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization(JavaScriptComponent::ENTITY_TYPE_ID);

    $base = rtrim(base_path(), '/');
    $list_url = Url::fromUri('base:/canvas/api/v0/config/js_component');
    $auto_save_url = Url::fromUri("base:/canvas/api/v0/config/auto-save/js_component/test");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    $jsComponent = JavaScriptComponent::create([
      'machineName' => 'disabled_js_component',
      'name' => 'Disabled JavaScript Component',
      'status' => FALSE,
      'props' => [],
      'slots' => [],
      'js' => [
        'original' => '',
        'compiled' => '',
      ],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
      'importedJsComponents' => [],
      'dataDependencies' => [],
    ]);
    $jsComponent->save();
    $expected_disabled_js_component_normalization = [
      'machineName' => 'disabled_js_component',
      'name' => 'Disabled JavaScript Component',
      'status' => FALSE,
      'props' => [],
      'required' => [],
      'slots' => [],
      'sourceCodeJs' => '',
      'sourceCodeCss' => '',
      'compiledJs' => '',
      'compiledCss' => '',
      'translatableStrings' => NULL,
      'dataDependencies' => [],
      'links' => [
        'delete-form' => \base_path() . 'canvas/api/v0/config/js_component/disabled_js_component',
      ],
    ];

    // The list response MUST contain unpublished Code Components.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['languages:language_interface', 'theme', 'user.permissions'], [AutoSaveManager::CACHE_TAG, 'config:js_component_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'disabled_js_component', ['disabled_js_component']);
    $this->assertSame([
      'disabled_js_component' => $expected_disabled_js_component_normalization,
    ], $body_without_preview);
    $canonical_url = Url::fromUri('base:/canvas/api/v0/config/js_component/disabled_js_component');
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['languages:language_interface', 'theme', 'user.permissions'], [AutoSaveManager::CACHE_TAG, 'config:canvas.js_component.disabled_js_component', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'disabled_js_component', []);
    $this->assertSame($expected_disabled_js_component_normalization, $body_without_preview);
    $jsComponent->delete();

    // External code components contain metadata only: their implementation is
    // owned by the configured external application.
    $external_component = [
      'machineName' => 'external_component',
      'name' => 'External component',
      'status' => FALSE,
      'type' => 'external',
      'required' => [],
      'props' => [],
      'slots' => [],
      'importedJsComponents' => [],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $external_component;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertSame([
      'machineName' => 'external_component',
      'name' => 'External component',
      'status' => FALSE,
      'type' => 'external',
      'props' => [],
      'required' => [],
      'slots' => [],
      'dataDependencies' => [],
      'links' => [
        'delete-form' => \base_path() . 'canvas/api/v0/config/js_component/external_component',
      ],
    ], $body);
    self::assertArrayNotHasKey('default_markup', $body);
    JavaScriptComponent::load('external_component')?->delete();

    // Create a Code Component via the Canvas HTTP API, but forget crucial data: 500, courtesy of OpenAPI.
    $code_component_to_send = [];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/js_component]. [Keyword validation failed: Required property \'name\' must be present in the object in name]',
    ], $body, 'Fails with missing data.');

    // Add most missing crucial data, but leave a required shape violation: 500,
    // courtesy of OpenAPI.
    $code_component_to_send = [
      'machineName' => 'test',
      'name' => 'Test Code Component',
      'props' => [],
      'slots' => [],
      'sourceCodeJs' => NULL,
      'sourceCodeCss' => NULL,
      'compiledJs' => NULL,
      'compiledCss' => NULL,
      'importedJsComponents' => [],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/js_component]. [Keyword validation failed: Required property \'status\' must be present in the object in status]',
    ], $body, 'Fails with invalid shape.');
    $code_component_to_send['status'] = FALSE;
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/js_component]. [Keyword validation failed: Value cannot be null in sourceCodeJs]',
    ], $body, 'Fails with invalid shape.');

    $code_component_to_send = [
      'machineName' => 'test',
      'status' => TRUE,
      'name' => 'Test Code Component',
      'props' => [],
      'slots' => [
        'test_slot' => [
          'description' => 'Title',
          'examples' => [
            'Test 1',
            'Test 2',
          ],
        ],
        'test_slot_only_required' => [
          'title' => 'test',
        ],
      ],
      'sourceCodeJs' => '',
      'sourceCodeCss' => '',
      'compiledJs' => '',
      'compiledCss' => '',
      'importedJsComponents' => [],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/js_component]. [Keyword validation failed: Required property \'title\' must be present in the object in slots->test_slot->title]',
    ], $body, 'Fails with invalid shape.');

    // Create a Code Component via the Canvas HTTP API, but forget
    // 'importedJsComponents' while sending JS source code: 422.
    $code_component_to_send['slots']['test_slot']['title'] = 'Test';
    unset($code_component_to_send['importedJsComponents']);
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => "The 'importedJsComponents' field is required when 'sourceCodeJs' or 'compiledJs' is provided",
          'source' => ['pointer' => 'importedJsComponents'],
        ],
      ],
    ], $body, 'Fails backend validation.');

    // Meet data shape requirements, but violate internal consistency for
    // `props`: 422 (i.e. validation constraint violation).
    $code_component_to_send = [
      'machineName' => 'test',
      'name' => 'Test Code Component',
      'status' => FALSE,
      'required' => [],
      'props' => [
        'incorrect' => [
          'type' => 'nonsense',
        ],
      ],
      'slots' => [],
      'sourceCodeJs' => '',
      'sourceCodeCss' => '',
      'compiledJs' => '',
      'compiledCss' => '',
      'importedJsComponents' => [],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $expected_body = [
      'errors' => [
        [
          'detail' => "In component canvas:test:\nUnable to find class/interface \"nonsense\" specified in the prop \"incorrect\" for the component \"canvas:test\".",
          'source' => ['pointer' => ''],
        ],
        [
          'detail' => 'The value you selected is not a valid choice.',
          'source' => ['pointer' => 'props.incorrect.type'],
        ],
      ],
    ];
    $this->assertSame($expected_body, $body);

    // Meet data shape requirements, but provide missing component as a
    // dependency in `importedJsComponents`: 422
    // (i.e. validation constraint violation).
    $code_component_to_send = [
      'machineName' => 'test',
      'name' => 'Test Code Component',
      'status' => FALSE,
      'required' => [],
      'props' => [],
      'slots' => [],
      'sourceCodeJs' => '',
      'sourceCodeCss' => '',
      'compiledJs' => '',
      'compiledCss' => '',
      'importedJsComponents' => ['missing'],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => "The JavaScript component with the machine name 'missing' does not exist.",
          'source' => ['pointer' => 'importedJsComponents.0'],
        ],
      ],
    ], $body);

    // Re-retrieve list: 200, unchanged.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:js_component_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Re-retrieve list: 200, unchanged, but now is a Dynamic Page Cache hit.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:js_component_list', 'http_response'], 'UNCACHEABLE (request policy)', 'HIT');
    $this->assertSame([], $body);

    $dependency_component = JavaScriptComponent::create([
      'machineName' => 'another_component',
      'name' => 'Test',
      'status' => FALSE,
      'props' => [],
      'slots' => [],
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
    $this->assertSame(SAVED_NEW, $dependency_component->save());
    $expected_dependency_component = array_merge($dependency_component->normalizeForClientSide()->values,
    [
      'links' => [
        // 💡The ABSENCE of a `delete-form` link here is because this code
        // component is a dependency of the other.
      ],
    ]);

    // Create a Code Component via the Canvas HTTP API, correctly: 201.
    $code_component_to_send = [
      'machineName' => 'test',
      'name' => 'Test',
      'status' => FALSE,
      'required' => [
        'string',
        'integer',
      ],
      'props' => [
        'string' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Press', 'Submit now'],
        ],
        'boolean' => [
          'type' => 'boolean',
          'title' => 'Truth',
          'examples' => [TRUE, FALSE],
        ],
        'integer' => [
          'type' => 'integer',
          'title' => 'Integer',
          'examples' => [23, 10, 2024],
        ],
        'number' => [
          'type' => 'number',
          'title' => 'Number',
          'examples' => [3.14, 42],
        ],
        'enum' => [
          'type' => 'string',
          'enum' => ['primary', 'secondary'],
          'meta:enum' => [
            'primary' => 'Primary',
            'secondary' => 'Secondary',
          ],
          'title' => 'Enum',
          'examples' => ['primary'],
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
        'test_slot_only_required' => [
          'title' => 'test',
        ],
      ],
      'sourceCodeJs' => 'console.log("Test")',
      'sourceCodeCss' => '.test { display: none; }',
      'compiledJs' => 'console.log("Test")',
      'compiledCss' => '.test{display:none;}',
      'translatableStrings' => [
        ['source' => 'Test'],
        ['source' => 'Test', 'context' => 'Log'],
        ['source' => 'Test'],
        ['source' => '1 test', 'plural' => '@count tests'],
      ],
      'importedJsComponents' => ['another_component'],
      'dataDependencies' => [],
    ];
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/js_component/test",
      ],
    ]);
    $expected_component = [
      'machineName' => 'test',
      'name' => 'Test',
      'status' => FALSE,
      'props' => [
        'string' => [
          'type' => 'string',
          'title' => 'Title',
          'examples' => ['Press', 'Submit now'],
        ],
        'boolean' => [
          'type' => 'boolean',
          'title' => 'Truth',
          'examples' => [TRUE, FALSE],
        ],
        'integer' => [
          'type' => 'integer',
          'title' => 'Integer',
          'examples' => [23, 10, 2024],
        ],
        'number' => [
          'type' => 'number',
          'title' => 'Number',
          'examples' => [3.14, 42],
        ],
        'enum' => [
          'type' => 'string',
          'enum' => ['primary', 'secondary'],
          'meta:enum' => ['primary' => 'Primary', 'secondary' => 'Secondary'],
          'title' => 'Enum',
          'examples' => ['primary'],
        ],
      ],
      'required' => [
        'string',
        'integer',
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
        'test_slot_only_required' => [
          'title' => 'test',
        ],
      ],
      'sourceCodeJs' => 'console.log("Test")',
      'sourceCodeCss' => '.test { display: none; }',
      'compiledJs' => 'console.log("Test")',
      'compiledCss' => '.test{display:none;}',
      // Deduplicated and sorted.
      'translatableStrings' => [
        ['source' => '1 test', 'plural' => '@count tests'],
        ['source' => 'Test'],
        ['source' => 'Test', 'context' => 'Log'],
      ],
      'dataDependencies' => [],
      'links' => [
        'delete-form' => \base_path() . 'canvas/api/v0/config/js_component/test',
      ],
    ];
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);
    // Confirm that the code components ARE NOT exposed.
    // @see docs/config-management.md#3.2.1
    $this->assertExposedCodeComponents([], 'MISS', $request_options);
    $this->assertExposedCodeComponents([], 'HIT', $request_options);
    // Confirm no auto-save entity has been created.
    $this->assertExpectedResponse('GET', $auto_save_url, $request_options, 200, ['user.permissions'], [AutoSaveManager::CACHE_TAG, 'http_response', 'config:canvas.js_component.another_component', 'config:canvas.js_component.test'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertExpectedResponse('GET', $auto_save_url, $request_options, 200, ['user.permissions'], [AutoSaveManager::CACHE_TAG, 'http_response', 'config:canvas.js_component.another_component', 'config:canvas.js_component.test'], 'UNCACHEABLE (request policy)', 'HIT');

    // Creating a JavaScriptComponent with an already-in-use ID: 409.
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 409, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        "'js_component' entity with ID 'test' already exists.",
      ],
    ], $body);

    // Admin should be able to get the Code Component from the Canvas HTTP API.
    // Its preview translates its strings, so it varies with their translations.
    $canonical_url = Url::fromUri('base:/canvas/api/v0/config/js_component/test');
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['languages:language_interface', 'theme', 'user.permissions'], [AutoSaveManager::CACHE_TAG, 'config:canvas.js_component.another_component', 'config:canvas.js_component.test', 'http_response', 'locale'], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);

    // Editing the previous JavaScriptComponent to PATCH `meta:enum`,
    // which should be allowed.
    $request_options[RequestOptions::JSON] = NestedArray::mergeDeep($code_component_to_send, [
      'props' => [
        'enum' => [
          'meta:enum' => ['primary' => 'Primary Value', 'secondary' => 'Secondary Value'],
        ],
      ],
    ]);
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame(NestedArray::mergeDeep($expected_component, [
      'props' => [
        'enum' => [
          'meta:enum' => ['primary' => 'Primary Value', 'secondary' => 'Secondary Value'],
        ],
      ],
    ]), $body_without_preview);

    // Source code sent without its translatable strings, such as by an older
    // Canvas CLI, makes them unknown, whatever the source code: 200.
    $request_options[RequestOptions::JSON] = [
      ...\array_diff_key($code_component_to_send, ['translatableStrings' => TRUE]),
      'sourceCodeJs' => "import { useTranslation } from 'drupal-canvas/react';",
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertNull($body['translatableStrings']);

    // Translatable strings that Drupal cannot store are still rejected: 422.
    // The OpenAPI schema allows a non-ASCII context; Locale does not.
    $request_options[RequestOptions::JSON] = [
      ...$code_component_to_send,
      'translatableStrings' => [['source' => 'May', 'context' => 'Month – long']],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'A translation context must contain only ASCII characters.',
          'source' => ['pointer' => 'translatableStrings.0.context'],
        ],
      ],
    ], $body);

    // Modify a JavaScriptComponent incorrectly (shape-wise): 500.
    $request_options[RequestOptions::JSON] = [
      'machineName' => [$code_component_to_send['machineName']],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [patch /canvas/api/v0/config/js_component/{configEntityId}]. [Value expected to be \'string\', but \'array\' given in machineName]',
    ], $body, 'Fails with an invalid code component.');

    // Modify a Code Component incorrectly (consistency-wise): 422.
    $omitted_string_prop_title = $code_component_to_send['props']['string']['title'];
    unset($code_component_to_send['props']['string']['title']);
    $omitted_required_prop_examples = $code_component_to_send['props']['integer']['examples'];
    unset($code_component_to_send['props']['integer']['examples']);
    unset($code_component_to_send['props']['number']['examples']);
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'Prop "string" must have title',
          'source' => ['pointer' => ''],
        ],
        [
          'detail' => 'Prop "integer" is required, but does not have example value',
          'source' => ['pointer' => ''],
        ],
        [
          'detail' => "'title' is a required key.",
          'source' => ['pointer' => 'props.string'],
        ],
      ],
    ], $body);

    // Fix the errors above.
    $code_component_to_send['name'] = 'Test, and test again';
    $code_component_to_send['props']['string']['title'] = $omitted_string_prop_title;
    $code_component_to_send['props']['integer']['examples'] = $omitted_required_prop_examples;
    $expected_component['name'] = $code_component_to_send['name'];
    unset($expected_component['props']['number']['examples']);

    // Modify a Code Component incorrectly (consistency-wise): 422.
    // Missing `importedJsComponents` when `sourceCodeJs` is provided.
    unset($code_component_to_send['compiledJs']);
    unset($code_component_to_send['importedJsComponents']);
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 422, NULL, NULL, NULL, NULL);
    $missing_imported_js_components_error = [
      'errors' => [
        [
          'detail' => "The 'importedJsComponents' field is required when 'sourceCodeJs' or 'compiledJs' is provided",
          'source' => ['pointer' => 'importedJsComponents'],
        ],
      ],
    ];
    $this->assertSame($missing_imported_js_components_error, $body);

    // Modify a Code Component incorrectly (consistency-wise): 422.
    // Missing `sourceCodeJs` when `compiledJs` is provided.
    $code_component_to_send['compiledJs'] = 'console.log("Test")';
    unset($code_component_to_send['sourceCodeJs']);
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame($missing_imported_js_components_error, $body);

    // Modify a Code Component correctly: 200.
    $code_component_to_send['importedJsComponents'] = ['another_component'];
    $code_component_to_send['sourceCodeJs'] = 'console.log("Test")';
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);

    // Partially modify a Code Component: 200
    $code_component_to_send['name'] = 'Test once again for good luck';
    $expected_component['name'] = $code_component_to_send['name'];
    $request_options[RequestOptions::JSON] = [
      'name' => $code_component_to_send['name'],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);

    // Re-retrieve list: 200, non-empty list, despite `status` of entity being
    // `false`. Dynamic Page Cache miss.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, [
      'languages:language_interface',
      'theme',
      'user.permissions',
    ], [
      AutoSaveManager::CACHE_TAG,
      'config:js_component_list',
      'http_response',
      // The preview of `test` translates its strings.
      'locale',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    // Ensure the order matches.
    \assert(\is_array($body));
    \ksort($body);
    $body_without_preview = $body;
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body_without_preview, 'another_component', ['another_component']);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body_without_preview, 'test', ['test']);
    $this->assertSame(
      [
        'another_component' => $expected_dependency_component,
        'test' => $expected_component,
      ],
      $body_without_preview
    );
    // Confirm that the code component IS STILL NOT exposed, because `status` is
    // still `FALSE`.
    // @see docs/config-management.md#3.2.1
    $this->assertExposedCodeComponents([], 'HIT', $request_options);

    // Create an auto-save entry for this config entity, to verify that neither
    // the "list" nor the "individual" API responses tested here are affected by
    // it.
    $auto_save_data = $code_component_to_send;
    $auto_save_data['name'] = 'Auto-save title, should not affect GET requests';
    $auto_save_data['props']['string'] = [
      'type' => 'string',
      'title' => 'Title (new)',
    ] + $auto_save_data['props']['string'];
    $expected_auto_save = $expected_component;
    unset($expected_auto_save['links']);
    $expected_auto_save['name'] = $auto_save_data['name'];
    $expected_auto_save['props']['string'] = [
      'type' => 'string',
      'title' => 'Title (new)',
    ] + $expected_auto_save['props']['string'];
    // Expected component has the keys in the same order as the schema, because
    // it is dealing with a saved component. For auto-saves the order of keys
    // sent by the client is what we reflect back because the entity has not
    // been saved or validated. Update the expected value so the order of keys
    // matches what we sent.
    $expected_auto_save['props']['enum'] = [
      'type' => 'string',
      'enum' => [
        'primary',
        'secondary',
      ],
      'meta:enum' => [
        'primary' => 'Primary',
        'secondary' => 'Secondary',
      ],
      'title' => 'Enum',
      'examples' => [
        'primary',
      ],
    ];
    $this->performAutoSave($auto_save_data, $expected_auto_save, JavaScriptComponent::ENTITY_TYPE_ID, 'test');

    // Modify a Code Component correctly: 200.
    // ⚠️This is changing it from `internal` → `exposed`, for the first time,
    // this must trigger the creation a corresponding `Component` config entity.
    $this->assertNull(Component::load('js.test'));
    // @todo https://www.drupal.org/i/3500043 will disallow PATCHing this if > 0 uses of this component exist.
    $code_component_to_send['status'] = TRUE;
    $expected_component['status'] = TRUE;
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);
    // Confirm that the code component IS exposed, because `status` was just
    // changed to `TRUE`.
    // @see docs/config-management.md#3.2.1
    $this->assertNotNull(Component::load('js.test'));
    $this->assertTrue(Component::load('js.test')->status());
    $this->assertExposedCodeComponents(['js.test'], 'MISS', $request_options, [
      AutoSaveManager::CACHE_TAG,
      'config:canvas.js_component.another_component',
      'config:canvas.js_component.test',
      // The preview of `test` translates its strings.
      'locale',
    ]);
    $this->assertExposedCodeComponents(['js.test'], 'HIT', $request_options, [
      AutoSaveManager::CACHE_TAG,
      'config:canvas.js_component.another_component',
      'config:canvas.js_component.test',
      // The preview of `test` translates its strings.
      'locale',
    ]);
    // Confirm that there STILL is an auto-save, and its `status` was updated!
    $expected_auto_save['status'] = TRUE;
    $this->assertCurrentAutoSave(200, $expected_auto_save, JavaScriptComponent::ENTITY_TYPE_ID, 'test');

    // Modify a Code Component correctly: 200.
    // ⚠️This is changing it from `exposed` → `internal`. This must cause the
    // `Component` config entity to continue to exist, but get its `status` to
    // change to `FALSE`, and cause it to be omitted from the list of available
    // components for the Content Creator.
    // @todo https://www.drupal.org/i/3500043 will disallow PATCHing this if > 0 uses of this component exist.
    $code_component_to_send['status'] = FALSE;
    $expected_component['status'] = FALSE;
    $request_options[RequestOptions::JSON] = $code_component_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body, 'test', []);
    $this->assertSame($expected_component, $body_without_preview);
    // Confirm that the code component still IS exposed (a Component config
    // entity still exists), but is disabled aka not available to be placed (the
    // Component config entity's `status` was just changed to `FALSE`).
    // @see docs/config-management.md#3.2.1
    $component = Component::load('js.test');
    $this->assertFalse($component->status());
    $this->assertExposedCodeComponents([], 'MISS', $request_options, []);
    $this->assertExposedCodeComponents([], 'HIT', $request_options, []);

    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, [
      'languages:language_interface',
      'theme',
      'user.permissions',
    ], [
      AutoSaveManager::CACHE_TAG,
      'config:js_component_list',
      'http_response',
      // The preview of `test` translates its strings.
      'locale',
    ], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertIsArray($body);
    $body_without_preview = $body;
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body_without_preview, 'another_component', ['another_component']);
    $body_without_preview = self::assertPreviewForJavaScriptComponentIsPresentThenOmit($body_without_preview, 'test', ['test']);
    $this->assertSame([
      'another_component' => $expected_dependency_component,
      'test' => $expected_component,
    ], $body_without_preview);

    // Create a new auto-save entry.
    $auto_save_data = $code_component_to_send;
    $auto_save_data['name'] = 'Auto-save title, should not affect GET requests';
    unset($auto_save_data['props']['string']['title']);
    $auto_save_data['props']['string']['title'] = 'Title (new)';
    $expected_auto_save = $expected_component;
    unset($expected_auto_save['links']);
    $expected_auto_save['name'] = $auto_save_data['name'];
    unset($expected_auto_save['props']['string']['title']);
    $expected_auto_save['props']['string']['title'] = 'Title (new)';
    // Expected component has the keys in the same order as the schema, because
    // it is dealing with a saved component. For auto-saves the order of keys
    // sent by the client is what we reflect back because the entity has not
    // been saved or validated. Update the expected value so the order of keys
    // matches what we sent.
    $expected_auto_save['props']['enum'] = [
      'type' => 'string',
      'enum' => [
        'primary',
        'secondary',
      ],
      'meta:enum' => [
        'primary' => 'Primary',
        'secondary' => 'Secondary',
      ],
      'title' => 'Enum',
      'examples' => [
        'primary',
      ],
    ];
    $this->performAutoSave($auto_save_data, $expected_auto_save, JavaScriptComponent::ENTITY_TYPE_ID, 'test');

    $page = Page::create([
      'title' => 'Test page',
      'components' => [
        [
          'uuid' => '2c6e91ae-23ac-433d-9bb8-687144464b34',
          'component_id' => 'js.test',
          'inputs' => [
            'string' => 'Hello world',
            'integer' => 42,
            'number' => 3.14,
            'enum' => 'primary',
          ],
        ],
      ],
    ]);
    self::assertCount(0, $page->validate());
    $page->save();

    // We can NOT delete the 'test' Code Component via the Canvas HTTP API because it is in use.
    self::assertTrue(\Drupal::service(ComponentAudit::class)->hasUsages($component));
    $body = $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), [], 403, NULL, NULL, NULL, NULL);

    $this->assertSame([
      'errors' =>
        [
          "This code component is in use in a default revision and cannot be deleted.",
        ],
    ], $body);

    $page->delete();

    // Deleting a Code Component removes it from any Folder that references it.
    // Verify that a Folder referencing 'test' has the item removed when the
    // component is deleted via the Canvas HTTP API, so the Folder does not
    // retain a stale/invalid reference to a now-missing config entity.
    $folder_for_delete_test = Folder::create([
      'name' => 'Delete test folder',
      'configEntityTypeId' => JavaScriptComponent::ENTITY_TYPE_ID,
      'weight' => 0,
      'items' => ['test'],
    ]);
    $folder_for_delete_test->save();
    $this->assertSame(['test'], $folder_for_delete_test->get('items'));

    // We can delete the 'test' Code Component via the Canvas HTTP API. As it isn't
    // in use it will cascade delete the component as well.
    $component_storage = \Drupal::entityTypeManager()->getStorage(Component::ENTITY_TYPE_ID);
    $component = $component_storage->loadUnchanged('js.test');
    \assert($component instanceof ComponentInterface);
    self::assertFalse(\Drupal::service(ComponentAudit::class)->hasUsages($component));
    $body = $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), [], 204, NULL, NULL, NULL, NULL);
    $this->assertNull($body);
    $component = $component_storage->loadUnchanged('js.test');
    self::assertNull($component);
    // The Folder must no longer contain 'test' after the Code Component was deleted.
    $folder_for_delete_test = Folder::load($folder_for_delete_test->id());
    \assert($folder_for_delete_test instanceof Folder);
    $this->assertSame([], $folder_for_delete_test->get('items'));
    $folder_for_delete_test->delete();

    // Delete the 'another_component' Code Component via the Canvas HTTP API: 204.
    $body = $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/js_component/another_component'), [], 204, NULL, NULL, NULL, NULL);
    $this->assertNull($body);

    // Confirm that the code component IS NOT exposed, because it no longer
    // exists.
    // @see docs/config-management.md#3.2.1
    $this->assertExposedCodeComponents([], 'MISS', $request_options);
    $this->assertExposedCodeComponents([], 'HIT', $request_options);
    // Confirm that there is no auto-save anymore.
    $this->assertCurrentAutoSave(404, NULL, JavaScriptComponent::ENTITY_TYPE_ID, 'test');

    // Re-retrieve list: 200, empty list. Dynamic Page Cache miss.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:js_component_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);
    $individual_body = $this->assertExpectedResponse('GET', Url::fromUri('base:/canvas/api/v0/config/js_component/test'), [], 404, NULL, NULL, 'UNCACHEABLE (request policy)', 'UNCACHEABLE (404)');
    $this->assertSame([], $individual_body);
  }

  public function testAssetLibrary(): void {
    // Delete the library created during install.
    $library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    \assert($library instanceof AssetLibrary);
    $library->delete();
    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization(AssetLibrary::ENTITY_TYPE_ID, FALSE);

    $base = rtrim(base_path(), '/');
    $list_url = Url::fromUri("base:/canvas/api/v0/config/asset_library");
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/asset_library/global");
    $auto_save_url = Url::fromUri("base:/canvas/api/v0/config/auto-save/asset_library/global");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // Manually delete.
    $library->delete();
    $library = AssetLibrary::create([
      'id' => AssetLibrary::GLOBAL_ID,
      'label' => 'Disabled Global Library Component',
      'status' => FALSE,
      'js' => [
        'original' => '',
        'compiled' => '',
      ],
      'css' => [
        'original' => '',
        'compiled' => '',
      ],
    ]);
    $library->save();
    // Get the Asset Libraries list via the Canvas HTTP API should not return
    // unpublished ones.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:asset_library_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Admin should not be able to get disabled Asset Library from the Canvas HTTP API.
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 403, ['user.permissions'], ['4xx-response', 'config:canvas.asset_library.global', 'http_response'], 'UNCACHEABLE (request policy)', 'UNCACHEABLE (403)');
    $this->assertSame([
      'errors' => [''],
    ], $body);
    $library->delete();

    // Create an Asset Library via the Canvas HTTP API, but forget crucial data that causes
    // the required shape to be violated: 500, courtesy of OpenAPI.
    $asset_library_to_send = [
      'id' => 'global',
      'label' => NULL,
      'css' => NULL,
      'js' => NULL,
      'imports' => NULL,
      'assets' => NULL,
      'shared' => NULL,
      'bundledSources' => NULL,
      'packageJson' => NULL,
    ];
    $request_options[RequestOptions::JSON] = $asset_library_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/asset_library]. [Keyword validation failed: Value cannot be null in label]',
    ], $body, 'Fails with missing data.');

    // Add missing crucial data, but leave a required shape violation: 500,
    // courtesy of OpenAPI.
    $asset_library_to_send['label'] = 'Test Asset Library';
    $asset_library_to_send['css'] = [
      'original' => 'body { background-color: #000; }',
      'compiled' => NULL,
    ];
    $request_options[RequestOptions::JSON] = $asset_library_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/asset_library]. [Keyword validation failed: Value cannot be null in css->compiled]',
    ], $body, 'Fails with invalid shape.');

    // Meet data shape requirements, but violate internal consistency for
    // `id`: 422 (i.e. validation constraint violation).
    $asset_library_to_send['css']['compiled'] = 'body{background-color:#000}';
    $asset_library_to_send['id'] = 'not_global';
    $request_options[RequestOptions::JSON] = $asset_library_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The <em class="placeholder">&quot;not_global&quot;</em> machine name is not valid.',
          'source' => ['pointer' => 'id'],
        ],
      ],
    ], $body);

    // Meet data shape requirements correctly: 201.
    $asset_library_to_send['id'] = 'global';
    $request_options[RequestOptions::JSON] = $asset_library_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/asset_library/global",
      ],
    ]);
    $this->assertSame($body, $asset_library_to_send);
    // Confirm no auto-save entity has been created.
    $this->assertExpectedResponse('GET', $auto_save_url, $request_options, 200, ['user.permissions'], [AutoSaveManager::CACHE_TAG, 'http_response', 'config:canvas.asset_library.global'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertExpectedResponse('GET', $auto_save_url, $request_options, 200, ['user.permissions'], [AutoSaveManager::CACHE_TAG, 'http_response', 'config:canvas.asset_library.global'], 'UNCACHEABLE (request policy)', 'HIT');

    // Modify the asset library: 200.
    $asset_library_to_send['label'] = 'Updated asset library label';
    $request_options[RequestOptions::JSON] = [
      'label' => $asset_library_to_send['label'],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri("base:/canvas/api/v0/config/asset_library/global"), $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertSame($body, $asset_library_to_send);

    // @todo Test that creating an auto-save entry for the 'global' does not
    //   affect the GET request in https:/drupal.org/i/3505224.

    // Creating an Asset Library with an already-in-use ID: 409.
    $request_options[RequestOptions::JSON] = $asset_library_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 409, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        "'asset_library' entity with ID 'global' already exists.",
      ],
    ], $body);

    // Admin should be able to get the Asset Library from the Canvas HTTP API.
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ['config:canvas.asset_library.global', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($asset_library_to_send, $body);

    // Cannot delete the global library.
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/asset_library/global'), [], 403, NULL, NULL, NULL, NULL);
  }

  /**
   * @see \Drupal\canvas\Controller\ApiConfigControllers::patch()
   * @see \Drupal\canvas\Entity\AssetLibrary::updateFromClientSide()
   */
  public function testAssetLibraryPatchManifestKeys(): void {
    $this->drupalLogin($this->httpApiUser);
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/asset_library/global");

    $library = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    if ($library === NULL) {
      $library = AssetLibrary::create([
        'id' => AssetLibrary::GLOBAL_ID,
        'label' => 'Global',
        'css' => ['original' => '', 'compiled' => ''],
        'js' => ['original' => '', 'compiled' => ''],
      ]);
      $library->save();
    }

    $shared_entry = [
      'name' => './vendor/shared-chunk.js',
      'uri' => AssetLibrary::ARTIFACTS_DIRECTORY . 'shared-chunk.js',
    ];
    $imports_entry = [
      'name' => 'vendor-lib',
      'uri' => AssetLibrary::ARTIFACTS_DIRECTORY . 'vendor/vendor-lib.js',
    ];
    $assets_entry = [
      'name' => '@/local/component',
      'uri' => AssetLibrary::ARTIFACTS_DIRECTORY . 'local/component.js',
    ];

    $library->setShared([$shared_entry]);
    $library->save();

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    $cases = [
      [
        'label' => 'omit key leaves shared unchanged',
        'patch' => ['label' => 'Global'],
        'expected_imports' => NULL,
        'expected_assets' => NULL,
        'expected_shared' => [$shared_entry],
      ],
      [
        'label' => 'empty array clears shared',
        'patch' => [
          'imports' => [],
          'assets' => [],
          'shared' => [],
        ],
        'expected_imports' => NULL,
        'expected_assets' => NULL,
        'expected_shared' => NULL,
      ],
      [
        'label' => 'change manifest',
        'patch' => [
          'imports' => [$imports_entry],
          'assets' => [$assets_entry],
          'shared' => [$shared_entry],
        ],
        'expected_imports' => [$imports_entry],
        // The normalized `assets` entries expose a generated `url` alongside
        // the stored `uri` for client-side fetching. The public files path is
        // randomized per test run, so compute it the same way the source does.
        // @see \Drupal\canvas\Entity\AssetLibrary::normalizeAssetsForClientSide()
        'expected_assets' => [
          [
            ...$assets_entry,
            'url' => \Drupal::service(FileUrlGeneratorInterface::class)
              ->generateString($assets_entry['uri']),
          ],
        ],
        'expected_shared' => [$shared_entry],
      ],
    ];

    foreach ($cases as $case) {
      $request_options[RequestOptions::JSON] = $case['patch'];
      $this->assertExpectedResponse('PATCH', $canonical_url, $request_options, 200, NULL, NULL, NULL, NULL);

      $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ['config:canvas.asset_library.global', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
      self::assertNotNull($body);
      $this->assertArrayHasKey('shared', $body, $case['label']);
      $this->assertSame($case['expected_shared'], $body['shared'], $case['label']);
      if ($case['expected_imports'] !== NULL) {
        $this->assertArrayHasKey('imports', $body, $case['label']);
        $this->assertSame($case['expected_imports'], $body['imports'], $case['label']);
      }
      if ($case['expected_assets'] !== NULL) {
        $this->assertArrayHasKey('assets', $body, $case['label']);
        $this->assertSame($case['expected_assets'], $body['assets'], $case['label']);
      }
    }
  }

  /**
   * @see \Drupal\canvas\Entity\BrandKit
   */
  public function testBrandKit(): void {
    $list_url = Url::fromUri("base:/canvas/api/v0/config/brand_kit");
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/brand_kit/global");
    $auto_save_url = Url::fromUri("base:/canvas/api/v0/config/auto-save/brand_kit/global");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // Insufficient permissions: 403.
    $this->drupalLogin($this->limitedPermissionsUser);
    $body = $this->assertExpectedResponse('GET', $list_url, [], 403, ['user.permissions'], ['4xx-response', 'http_response'], 'UNCACHEABLE (request policy)', 'UNCACHEABLE (403)');
    $this->assertSame([
      'errors' => [
        'Requires >=1 content entity type with a Canvas field that can be created or edited.',
      ],
    ], $body);

    // Authenticated and authorized: list returns the default global brand kit.
    $this->drupalLogin($this->httpApiUser);
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:brand_kit_list', 'config:color_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertIsArray($body);
    $this->assertArrayHasKey(BrandKit::GLOBAL_ID, $body);
    $brand_kit_from_list = $body[BrandKit::GLOBAL_ID];
    $this->assertIsArray($brand_kit_from_list);
    $this->assertArrayHasKey('id', $brand_kit_from_list);
    $this->assertSame('global', $brand_kit_from_list['id']);
    $this->assertArrayHasKey('label', $brand_kit_from_list);
    $this->assertArrayHasKey('fonts', $brand_kit_from_list);

    // Creating a brand kit via the API is not allowed: 403.
    $request_options[RequestOptions::JSON] = [
      'id' => 'global',
      'label' => 'Test Brand Kit',
      'fonts' => NULL,
    ];
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 403, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        'Brand kits cannot be created via the API.',
      ],
    ], $body);

    // GET canonical: 200.
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ['config:canvas.brand_kit.global', 'config:color_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertIsArray($body);
    $this->assertArrayHasKey('id', $body);
    $this->assertArrayHasKey('label', $body);
    $this->assertSame($brand_kit_from_list['id'], $body['id']);
    $this->assertSame($brand_kit_from_list['label'], $body['label']);

    // PATCH to update label: 200.
    $updated_label = 'Updated brand kit label';
    $request_options[RequestOptions::JSON] = ['label' => $updated_label];
    $body = $this->assertExpectedResponse('PATCH', $canonical_url, $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertIsArray($body);
    $this->assertArrayHasKey('id', $body);
    $this->assertArrayHasKey('label', $body);
    $this->assertSame('global', $body['id']);
    $this->assertSame($updated_label, $body['label']);
    $this->assertArrayHasKey('fonts', $body);

    // GET canonical again: 200 with updated data (cache miss after PATCH).
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ['config:canvas.brand_kit.global', 'config:color_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertIsArray($body);
    $this->assertArrayHasKey('label', $body);
    $this->assertSame($updated_label, $body['label']);

    // Auto-save endpoint: 200.
    $this->assertExpectedResponse('GET', $auto_save_url, $request_options, 200, ['user.permissions'], [AutoSaveManager::CACHE_TAG, 'http_response', 'config:canvas.brand_kit.global'], 'UNCACHEABLE (request policy)', 'MISS');

    // Cannot delete the global brand kit: 403.
    $this->assertExpectedResponse('DELETE', $canonical_url, [], 403, NULL, NULL, NULL, NULL);
  }

  private function assertAuthenticationAndAuthorization(string $entity_type_id, bool $delete_allowed = TRUE, array $initial_items = [], array $initial_cache_tags = ['http_response'], array $initial_cache_contexts = ['user.permissions']): void {
    if (!\in_array("config:{$entity_type_id}_list", $initial_cache_tags, TRUE)) {
      $initial_cache_tags[] = "config:{$entity_type_id}_list";
    }
    $list_url = Url::fromUri("base:/canvas/api/v0/config/$entity_type_id");

    // Insufficient Permissions: 403.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 403, ['user.permissions'], ['4xx-response', 'http_response'], 'UNCACHEABLE (request policy)', 'UNCACHEABLE (403)');
    $this->assertSame([
      'errors' => [
        'Requires >=1 content entity type with a Canvas field that can be created or edited.',
      ],
    ], $body);

    // Authenticated & authorized: 200, but empty list.
    $this->drupalLogin($this->httpApiUser);
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, $initial_cache_contexts, $initial_cache_tags, 'UNCACHEABLE (request policy)', 'MISS');
    if (empty($initial_items)) {
      $this->assertSame([], $body);
    }
    elseif ($entity_type_id === 'folder') {
      $this->assertSameFoldersSansUuids($initial_items, $body ?? []);
    }
    else {
      $this->assertSame($initial_items, $body);
    }

    // Send a POST request without the CSRF token.
    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];
    $response = $this->makeApiRequest('POST', $list_url, $request_options);
    $this->assertSame(403, $response->getStatusCode());
    $this->assertSame([
      'errors' => [
        "X-CSRF-Token request header is missing",
      ],
    ], json_decode((string) $response->getBody(), TRUE));

    // Create a new entity, so we can check GETing it after anonymously.
    $token = $this->drupalGet('session/token');
    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
        'X-CSRF-Token' => $token,
      ],
    ];
    $request_options[RequestOptions::JSON] = $this->getConfigRequestPostExample($entity_type_id);
    $response = $this->makeApiRequest('POST', $list_url, $request_options);
    self::assertEquals(Response::HTTP_CREATED, $response->getStatusCode(), $response->getBody()->getContents());
    $body = json_decode((string) $response->getBody(), TRUE);
    $config_entity_type_definition = $this->container->get(EntityTypeManagerInterface::class)->getDefinition($entity_type_id);
    \assert($config_entity_type_definition instanceof ConfigEntityType);
    $idKey = $config_entity_type_definition->get('canvas_client_id_key') ?? $config_entity_type_definition->getKey('id');
    $this->assertArrayHasKey($idKey, $body);
    $id = $body[$idKey];

    $this->drupalLogout();
    // Verify we cannot access it as anonymous.
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/$entity_type_id/$id");
    $response = $this->makeApiRequest('GET', $canonical_url, []);
    $this->assertSame(401, $response->getStatusCode());

    $this->drupalLogin($this->limitedPermissionsUser);
    // Verify we cannot access it with insufficient permissions.
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/$entity_type_id/$id");
    $response = $this->makeApiRequest('GET', $canonical_url, []);
    $this->assertSame(403, $response->getStatusCode());

    // Delete it to not affect further tests.
    $this->drupalLogin($this->httpApiUser);
    $token = $this->drupalGet('session/token');
    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
        'X-CSRF-Token' => $token,
      ],
    ];
    $response = $this->makeApiRequest('DELETE', $canonical_url, $request_options);
    $this->assertSame($delete_allowed ? 204 : 403, $response->getStatusCode());
  }

  private function getConfigRequestPostExample(string $entity_type_id): array {
    $openApiSpec = $this->getSpecification();
    $openApiSpecData = $openApiSpec->getSerializableData();
    $examples = (array) $openApiSpecData->paths->{'/canvas/api/v0/config/' . $entity_type_id}->post->requestBody->content->{'application/json'}->examples;
    if (empty($examples)) {
      throw new \Exception('We require to define at least one example for POST "/canvas/api/v0/config/' . $entity_type_id . '" request in openapi.yml.');
    }
    $example = reset($examples);
    if (\is_object($example) && \property_exists($example, 'value')) {
      $example = $example->value;
    }
    return (array) $example;
  }

  private function assertExposedCodeComponents(array $expected, string $expected_dynamic_page_cache, array $request_options, array $additional_expected_cache_tags = []): void {
    \assert(\in_array($expected_dynamic_page_cache, ['HIT', 'MISS'], TRUE));
    $expected_contexts = [
      'languages:language_interface',
      'route.menu_active_trails:footer',
      'route.menu_active_trails:main',
      'theme',
      'user.permissions',
    ];
    $expected_cache_tags = [
      'config:component_list',
      'config:core.extension',
      'config:system.menu.footer',
      'config:system.menu.main',
      'config:system.site',
      'config:system.theme',
      'http_response',
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent::rewriteExampleUrl()
      'component_plugins',
      // A processed-text example prop bubbles its text format's cache tag.
      // @see \Drupal\text\TextProcessed::getCacheTags()
      'config:filter.format.canvas_html_block',
    ];
    // If expected adds new components, those components add additional cache tags. If those cache tags are not
    // present, the test will fail. This array is used to add those additional expected cache tags.
    $expected_cache_tags = \array_values(Cache::mergeTags($expected_cache_tags, \array_values($additional_expected_cache_tags)));
    $body = $this->assertExpectedResponse('GET', Url::fromUri('base:/canvas/api/v0/config/component'), $request_options, 200, $expected_contexts, $expected_cache_tags, 'UNCACHEABLE (request policy)', $expected_dynamic_page_cache);
    self::assertNotNull($body);
    $component_config_entity_ids = \array_keys($body);
    self::assertSame(
      $expected,
      array_values(array_filter($component_config_entity_ids, fn (string $id) => str_starts_with($id, 'js.'))),
    );
  }

  public function testComponent(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['stark', 'test_theme_child']);
    // TRICKY: On an actual site, the theme installer would trigger
    // `hook_rebuild()`, but we cannot do that in `hook_themes_installed()`, as
    // Stark is installed early in tests, which results in Components being
    // created that rely on non-existent config (image styles, etc).
    // Alternatively, if Canvas' default config is first installed, installing
    // its Editor config entities triggers Ckeditor5Hooks::libraryInfoAlter(),
    // which calls \_ckeditor5_theme_css() and then complains the default theme
    // (`stark`) is not installed.
    // @see \_ckeditor5_theme_css()
    // @see \Drupal\Core\Recipe\RecipeConfigInstaller::installRecipeConfig()
    $this->generateComponentConfig();

    // Ensure we have an interesting set of Component config entities: the ones
    // provided by the modules & themes, including:
    self::assertNotEmpty(Component::loadMultiple());
    // - one that (intentionally) fails to render
    self::assertInstanceOf(ComponentInterface::class, Component::load('sdc.canvas_broken_sdcs.invalid-filter'));
    // - one that was installed but explicitly disabled.
    self::assertTrue(Component::load('block.system_menu_block.footer')?->status());
    Component::load('block.system_menu_block.footer')->disable()->save();
    self::assertFalse(Component::load('block.system_menu_block.footer')->status());
    // - one that has been disabled by default and re-enabled for this test.
    self::assertFalse(Component::load('block.views_block.content_recent-block_1')?->status());
    Component::load('block.views_block.content_recent-block_1')->enable()->save();
    self::assertTrue(Component::load('block.views_block.content_recent-block_1')->status());
    // - one that does not originate from any extension, but is a code component
    //   created from scratch and exposed as a Component
    $this->createMyCtaComponentFromSdc();

    $page = $this->getSession()->getPage();
    $this->drupalLogin($this->httpApiUser);
    $this->drupalGet('canvas/api/v0/config/component');

    $expected_tags = [
      'config:component_list',
      'config:core.extension',
      'config:canvas.js_component.my-cta',
      // A processed-text example prop bubbles its text format's cache tag.
      // @see \Drupal\text\TextProcessed::getCacheTags()
      'config:filter.format.canvas_html_block',
      'config:system.menu.main',
      'config:system.site',
      'config:system.theme',
      'config:views.view.content_recent',
      'http_response',
      'node_list',
      'user_list',
      AutoSaveManager::CACHE_TAG,
      // @see \Drupal\canvas\Plugin\Canvas\ComponentSource\SingleDirectoryComponent::rewriteExampleUrl()
      'component_plugins',
    ];

    $expected_contexts = [
      'languages:language_content',
      'languages:language_interface',
      'route.menu_active_trails:main',
      'theme',
      'user.node_grants:view',
      'user.permissions',
    ];

    // 1. Test basic functionality.
    $this->assertSame(200, $this->getSession()->getStatusCode(), match($this->getSession()->getStatusCode()) {
      // Show the fatal error message in the failing test output.
      // @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
      500 => json_decode($page->getContent())->message,
      default => $page->getContent(),
    });
    $this->assertCacheTags($expected_tags, FALSE);
    $this->assertCacheContexts($expected_contexts);
    $this->assertDynamicPageCacheAccelerated(maxAge: '-1 (Permanent)');
    $data = Json::decode($page->getText());
    self::assertGreaterThanOrEqual(38, count($data));
    // Any `noUi`-flagged SDC does not appear.
    self::assertArrayNotHasKey('sdc.canvas_test_sdc.no-ui-sdc', $data);
    // The disabled block component does not appear.
    self::assertArrayNotHasKey('block.system_menu_block.footer', $data);
    // The freshly created code component does appear.
    self::assertArrayHasKey('js.my-cta', $data);

    // 2. Test results depending on the default theme.
    // Stark has no SDCs.
    $this->assertSame('stark', $this->config('system.theme')->get('default'));
    $this->assertArrayNotHasKey('sdc.test_theme_child.test-child', $data);
    // Test Theme Child does have an SDC, and it's enabled, but it is omitted because the
    // default theme is Stark.
    $this->assertInstanceOf(Component::class, Component::load('sdc.test_theme_child.test-child'));
    $this->assertTrue(Component::load('sdc.test_theme_child.test-child')->status());
    $this->assertSame('test_theme_child', Component::load('sdc.test_theme_child.test-child')->get('provider'));
    // Change the default theme from Stark to Test Theme Child, and observe the
    // impact on the list of Components returned.
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.theme')->set('default', 'test_theme_child')->save();
    $this->rebuildAll();
    $this->drupalGet('canvas/api/v0/config/component');
    $this->assertDynamicPageCacheAccelerated(maxAge: '-1 (Permanent)');
    $data = Json::decode($page->getText());
    // Test Theme Child does have an SDC!
    $this->assertSame('test_theme_child', $this->config('system.theme')->get('default'));
    $this->assertArrayHasKey('sdc.test_theme_child.test-child', $data);
    // Also verify that the Components from the base themes are available.
    $this->assertArrayHasKey('sdc.test_theme_base.test-base', $data);

    // 3. Test that good cacheability is guaranteed.
    // As soon as the "recent content" block has any nodes to list, due to its
    // use of the `timestamp_ago` formatter, its cacheability is too low to be
    // acceptable for Dynamic Page Cache.
    // Due to the performance-critical nature of this particular route, and it
    // being acceptable that previews of components do NOT have the same
    // freshness requirements, the server-side logic should impose a minimum
    // cache life time of 1 hour.
    // @see \Drupal\canvas\Controller\ApiConfigControllers::list()
    // @see https://www.drupal.org/project/canvas/issues/3484671#comment-15848590
    self::assertStringContainsString('No content available.', \json_decode($page->getContent(), TRUE)['block.views_block.content_recent-block_1']['default_markup']);
    $random = new Random();
    Node::create([
      'type' => 'article',
      'title' => 'Jack is ' . $random->word(10),
    ])->save();
    $this->drupalGet('canvas/api/v0/config/component');
    $this->assertDynamicPageCacheAccelerated(maxAge: '3600');
    $this->assertCacheTags(Cache::mergeTags($expected_tags, ['node:1', 'user:2']), FALSE);
    $this->assertCacheContexts($expected_contexts);
    $recent_content_preview = \json_decode($page->getContent(), TRUE)['block.views_block.content_recent-block_1']['default_markup'];
    self::assertStringNotContainsString('No content available.', $recent_content_preview);
    self::assertStringContainsString('Jack', $recent_content_preview);
    self::assertStringContainsString('seconds ago', $recent_content_preview);

    // 4. Test that a failing SDC does not break the entire response and is
    // marked broken.
    $broken_sdcs = array_filter(
      Json::decode($page->getContent()),
      fn($component) => !empty($component['broken']));
    $this->assertSame([
      'sdc.canvas_broken_sdcs.invalid-filter',
      'sdc.canvas_broken_sdcs.malformed-image',
    ], \array_keys($broken_sdcs));
  }

  private function assertDynamicPageCacheAccelerated(?string $maxAge = NULL): void {
    // Ensure the response is cached by Dynamic Page Cache (because this is a
    // complex response), but not by Page Cache (because it should not be
    // available to anonymous users).
    if ($maxAge) {
      $this->assertSession()->responseHeaderEquals('X-Drupal-Cache-Max-Age', $maxAge);
    }
    $this->assertSession()->responseHeaderEquals('X-Drupal-Dynamic-Cache', 'MISS');
    $this->assertSession()->responseHeaderEquals('X-Drupal-Cache', 'UNCACHEABLE (request policy)');
    $this->getSession()->reload();
    if ($maxAge) {
      $this->assertSession()->responseHeaderEquals('X-Drupal-Cache-Max-Age', $maxAge);
    }
    $this->assertSession()->responseHeaderEquals('X-Drupal-Dynamic-Cache', 'HIT');
    $this->assertSession()->responseHeaderEquals('X-Drupal-Cache', 'UNCACHEABLE (request policy)');
  }

  /**
   * @see \Drupal\canvas\Entity\Folder
   */
  public function testFolder(): void {
    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization('folder', initial_items: $this->defaultFolders);

    $list_url = Url::fromUri("base:/canvas/api/v0/config/folder");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // Create a Folder via the Canvas HTTP API, but forget crucial data that causes
    // the required shape to be violated: 500, courtesy of OpenAPI.
    $folder_to_send = [
      'name' => 'Test folder, please ignore',
      'type' => Component::ENTITY_TYPE_ID,
      'weight' => 0,
    ];
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/folder]. [Keyword validation failed: Required property \'items\' must be present in the object in items]',
    ], $body, 'Fails with missing data.');

    // Add missing crucial data, but leave a required shape violation: 500,
    // courtesy of OpenAPI.
    $folder_to_send['items'] = [
      1,
    ];
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/folder]. [Value expected to be \'string\', but \'integer\' given in items->0]',
    ], $body, 'Fails with invalid shape.');

    // Meet data shape requirements, but violate constraint in `items`
    $folder_to_send['items'] = ['fake_component'];
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The \'canvas.component.fake_component\' config does not exist.',
          'source' => ['pointer' => 'items.0'],
        ],
      ],
    ], $body);

    // Re-retrieve list: 200, unchanged.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:folder_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSameFoldersSansUuids($this->defaultFolders, $body ?? []);

    // Re-retrieve list: 200, unchanged, but now is a Dynamic Page Cache hit.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:folder_list', 'http_response'], 'UNCACHEABLE (request policy)', 'HIT');
    $this->assertSameFoldersSansUuids($this->defaultFolders, $body ?? []);

    // Create a Folder via the Canvas HTTP API, correctly: 201.
    $folder_to_send['items'] = [];
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL);
    \assert(\is_array($body));
    ksort($folder_to_send);
    ksort($body);
    $new_folder = Folder::loadByNameAndConfigEntityTypeId($folder_to_send['name'], $folder_to_send['type']);
    \assert($new_folder instanceof Folder);
    $id = $new_folder->id();
    $this->assertEquals($folder_to_send + ['id' => $id], $body);

    // Creating a Folder with an already-in-use name: 422.
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'Name <em class="placeholder">Test folder, please ignore</em> is not unique in Folder type "<em class="placeholder">component</em>"',
          'source' => ['pointer' => 'name'],
        ],
      ],
    ], $body);

    // Create a Folder with BE generated id: 201.
    $new_folder_to_send = $folder_to_send;
    $new_folder_to_send['name'] = 'Unique test name, please ignore.';
    // Create folder with weight of -1 to place at the top of the list.
    $new_folder_to_send['weight'] = -1;
    $request_options[RequestOptions::JSON] = $new_folder_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL);
    \assert(\is_array($body));
    $this->assertArrayHasKey('id', $body);
    $this->assertNotEquals($body['id'], $id);
    $this->assertTrue(Uuid::isValid($body['id']));
    $new_folder_id = $body['id'];

    // Create folder with weight of 1 to place at the bottom of the list.
    $temp_folder = Folder::create([
      'name' => 'Temp Folder',
      'configEntityTypeId' => Component::ENTITY_TYPE_ID,
      'weight' => 1,
      'items' => [],
    ]);
    $temp_folder->save();

    // Fetch list of Folders to verify correct they are sorted correctly.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:folder_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    \assert(\is_array($body));
    $this->assertCount(count($this->defaultFolders) + 3, $body);
    $this->assertEquals($new_folder_id, \array_keys($body)[0]);
    $this->assertEquals($temp_folder->id(), \array_keys($body)[count($body) - 1]);
    $temp_folder->delete();

    // Delete Folder via the Canvas HTTP API: 204.
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/folder/' . $new_folder_id), [], 204, NULL, NULL, NULL, NULL);

    // Re-retrieve list: 200, non-empty list. Dynamic Page Cache miss.
    // Use the individual URL in the list response body.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:folder_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertNotNull($body);
    $this->assertEquals(\array_keys(Folder::loadMultiple()), \array_keys($body));
    $this->assertArrayHasKey($id, $body);
    $this->assertEquals($folder_to_send + ['id' => $id], $body[$id]);
    $individual_body = $this->assertExpectedResponse('GET', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), [], 200, ['user.permissions'], ['config:canvas.folder.' . $id, 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertEquals($folder_to_send + ['id' => $id], $individual_body);

    // Modify a Folder incorrectly (shape-wise): 500.
    $request_options[RequestOptions::JSON] = [
      'id' => $id,
      'weight' => 0,
      'items' => NULL,
      'name' => 'Test',
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [patch /canvas/api/v0/config/folder/{configEntityId}]. [Keyword validation failed: Value cannot be null in items]',
    ], $body, 'Fails with an invalid \'items\' value.');

    $request_options[RequestOptions::JSON] = [
      'id' => $id,
      'weight' => 0,
      'name' => NULL,
      'items' => [],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [patch /canvas/api/v0/config/folder/{configEntityId}]. [Keyword validation failed: Value cannot be null in name]',
    ], $body, 'Fails with an invalid \'name\' value.');

    // Modify a Folder incorrectly (items constraint validation fail): 422.
    $request_options[RequestOptions::JSON] = [
      'id' => $id,
      'weight' => 0,
      'name' => 'Test',
      'items' => ['fake_component'],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The \'canvas.component.fake_component\' config does not exist.',
          'source' => ['pointer' => 'items.0'],
        ],
      ],
    ], $body);

    // Modify a Folder correctly: 200.
    $request_options[RequestOptions::JSON] = $folder_to_send;
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertEquals($folder_to_send + ['id' => $id], $body);

    // Partially modify a Folder: 200.
    $folder_to_send['name'] = 'Updated test Folder name';
    $request_options[RequestOptions::JSON] = [
      'name' => $folder_to_send['name'],
      'weight' => $folder_to_send['weight'],
      'items' => $folder_to_send['items'],
    ];
    $body = $this->assertExpectedResponse('PATCH', Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertEquals($folder_to_send + ['id' => $id], $body);

    // Re-retrieve list: 200, non-empty list. Dynamic Page Cache miss.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:folder_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    self::assertNotNull($body);
    $this->assertEquals(\array_keys(Folder::loadMultiple()), \array_keys($body));
    $this->assertArrayHasKey($id, $body);
    $this->assertEquals($folder_to_send + ['id' => $id], $body[$id]);

    // Delete the recently added Folder via the Canvas HTTP API: 204.
    $folders_with_a_delete = $this->defaultFolders;
    unset($folders_with_a_delete[$id]);
    $this->assertDeletionAndEmptyList(Url::fromUri('base:/canvas/api/v0/config/folder/' . $id), $list_url, 'config:folder_list', $folders_with_a_delete);

    // This was now tested full circle! ✅
  }

  /**
   * @see \Drupal\canvas\Entity\ContentTemplate
   */
  public function testContentTemplate(): void {
    // Test with multiple bundles of each content entity type.
    NodeType::create(['type' => 'bunny', 'name' => 'Bunnies'])->save();
    NodeType::create(['type' => 'llama', 'name' => 'Llamas'])->save();
    // TRICKY: the "article" bundle must also exist because it is in the OpenAPI
    // examples.
    // @see \Drupal\Tests\canvas\Functional\CanvasConfigEntityHttpApiTest::getConfigRequestPostExample()
    NodeType::create(['type' => 'article', 'name' => 'Articles'])->save();

    // Even though the list of ContentTemplates is empty, the hierarchy of the
    // supported entity types and bundles is still present.
    $expected_empty_list_normalization = [
      'media' => [
        'label' => 'Media types',
        'entityTypeLabel' => 'Media entities',
        'bundles' => [],
      ],
      'node' => [
        'label' => 'Content types',
        'entityTypeLabel' => 'Content',
        'bundles' => [
          'article' => [
            'label' => 'Articles',
            'viewModes' => [],
            'editFieldsUrl' => NULL,
            'deleteUrl' => NULL,
          ],
          'bunny' => [
            'label' => 'Bunnies',
            'viewModes' => [],
            'editFieldsUrl' => NULL,
            'deleteUrl' => NULL,
          ],
          'llama' => [
            'label' => 'Llamas',
            'viewModes' => [],
            'editFieldsUrl' => NULL,
            'deleteUrl' => NULL,
          ],
        ],
      ],
      'user' => [
        'label' => 'Users',
        'entityTypeLabel' => 'Users',
        'bundles' => [
          'user' => [
            'label' => NULL,
            'viewModes' => [],
            'editFieldsUrl' => NULL,
            'deleteUrl' => NULL,
          ],
        ],
      ],
    ];
    $initial_cache_tags = [
      'config:core.extension',
      'config:content_template_list',
      'config:node_type_list',
      'config:media_type_list',
      'entity_bundles',
      'entity_types',
      'http_response',
    ];

    $this->drupalLogin($this->limitedPermissionsUser);
    $this->assertAuthenticationAndAuthorization(ContentTemplate::ENTITY_TYPE_ID, TRUE, $expected_empty_list_normalization, $initial_cache_tags);

    $base = rtrim(base_path(), '/');
    $list_url = Url::fromUri('base:/canvas/api/v0/config/content_template');

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // Create a disabled ContentTemplate.
    $bunny_template = ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'bunny',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [],
    ]);
    self::assertFalse($bunny_template->status());
    $bunny_template->save();
    $expected_full_bunny_normalization = [
      'entityType' => 'node',
      'bundle' => 'bunny',
      'viewMode' => 'full',
      'viewModeLabel' => 'Full content',
      'label' => 'Bunnies content items — Full content view',
      'status' => FALSE,
      'id' => 'node.bunny.full',
      'suggestedPreviewEntityId' => NULL,
      'pageVariant' => NULL,
      'component_tree' => [],
      'exposed_slots' => [],
    ];

    // The list response MUST contain unpublished ContentTemplates.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions', 'user.node_grants:view'], ['config:core.extension', 'config:content_template_list', 'http_response', 'entity_bundles', 'config:node_type_list', 'node_list:bunny', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'MISS');
    $expected_list_normalization = $expected_empty_list_normalization;
    $expected_list_normalization['node']['bundles']['bunny']['viewModes']['full'] = $expected_full_bunny_normalization;
    $this->assertSame($expected_list_normalization, $body);
    $canonical_url = Url::fromUri('base:/canvas/api/v0/config/content_template/node.bunny.full');
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:canvas.content_template.node.bunny.full', 'http_response', 'node_list:bunny'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_full_bunny_normalization, $body);

    // Create a ContentTemplate via the Canvas HTTP API, but forget crucial data
    // that causes the required shape to be violated: 500, courtesy of OpenAPI.
    // ℹ️ POST and PATCH on this endpoint are intended for external consumers
    // (Canvas CLI). The Canvas UI's editor frame edits content
    // templates indirectly via the "layout" API and the auto-save flow.
    // @see \Drupal\canvas\Controller\ApiLayoutController::patch()
    $content_template_to_send = [
      'bundle' => 'llama',
      'viewMode' => 'full',
    ];
    $request_options[RequestOptions::JSON] = $content_template_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/content_template]. [Keyword validation failed: Required property \'entityType\' must be present in the object in entityType]',
    ], $body, 'Fails with missing data.');

    // Add missing crucial data, but leave a required shape violation: 500,
    // courtesy of OpenAPI.
    $content_template_to_send['entityType'] = 1;
    $request_options[RequestOptions::JSON] = $content_template_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/content_template]. [Value expected to be \'string\', but \'integer\' given in entityType]',
    ], $body, 'Fails with invalid shape.');

    // Meet data shape requirements, but violate constraint for `entityType`.
    $content_template_to_send['entityType'] = 'fake_entity_type';
    $request_options[RequestOptions::JSON] = $content_template_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The \'fake_entity_type\' plugin does not exist.',
          'source' => ['pointer' => 'content_entity_type_id'],
        ],
        [
          'detail' => 'The \'llama\' bundle does not exist on the \'fake_entity_type\' entity type.',
          'source' => ['pointer' => 'content_entity_type_bundle'],
        ],
        [
          'detail' => 'The \'core.entity_view_mode.fake_entity_type.full\' config does not exist.',
          'source' => ['pointer' => 'content_entity_type_view_mode'],
        ],
      ],
    ], $body);

    // Re-retrieve list: 200, unchanged, but now is a Dynamic Page Cache hit.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions', 'user.node_grants:view'], ['config:core.extension', 'config:content_template_list', 'http_response', 'entity_bundles', 'config:node_type_list', 'node_list:bunny', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'HIT');
    $this->assertSame($expected_list_normalization, $body);

    // Create a ContentTemplate via the Canvas HTTP API, correctly: 201.
    $content_template_to_send['entityType'] = 'node';
    $request_options[RequestOptions::JSON] = $content_template_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/content_template/node.llama.full",
      ],
    ]);
    $expected_full_llama_normalization = [
      'entityType' => 'node',
      'bundle' => 'llama',
      'viewMode' => 'full',
      'viewModeLabel' => 'Full content',
      'label' => 'Llamas content items — Full content view',
      'status' => FALSE,
      'id' => 'node.llama.full',
      'suggestedPreviewEntityId' => NULL,
      'pageVariant' => NULL,
      'component_tree' => [],
      'exposed_slots' => [],
    ];
    $this->assertSame($expected_full_llama_normalization, $body);
    // The same normalization should be present when GETting the `Location`.
    $body = $this->assertExpectedResponse('GET', Url::fromUri("base:/canvas/api/v0/config/content_template/node.llama.full"), [], 200, ['user.permissions', 'user.node_grants:view'], ['config:canvas.content_template.node.llama.full', 'http_response', 'node_list:llama'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_full_llama_normalization, $body);

    // Re-retrieve list: 200, changed, Dynamic Page Cache miss.
    $expected_list_normalization['node']['bundles']['llama'] = [
      'label' => 'Llamas',
      'viewModes' => [
        'full' => $expected_full_llama_normalization,
      ],
      'editFieldsUrl' => NULL,
      'deleteUrl' => NULL,
    ];
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:core.extension', 'config:content_template_list', 'entity_bundles', 'config:node_type_list', 'http_response', 'node_list:bunny', 'node_list:llama', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_list_normalization, $body);

    // Re-retrieve list: 200, unchanged, but now is a Dynamic Page Cache hit.
    $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:core.extension', 'config:content_template_list', 'entity_bundles', 'config:node_type_list', 'http_response', 'node_list:bunny', 'node_list:llama', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'HIT');
    // @phpstan-ignore-next-line method.alreadyNarrowedType
    $this->assertSame($expected_list_normalization, $body);

    // Create a node of the bundle that now will be used as the suggested
    // preview entity.
    $node = Node::create([
      'type' => 'llama',
      'title' => "Sample llama",
    ]);
    self::assertCount(0, $node->validate());
    $node->save();

    // Re-retrieve list: 200, now has suggested preview entity, Dynamic Page
    // Cache miss. Note the presence of the suggested preview entity's
    // individual cache tag: this is because it had its "view" access checked.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:core.extension', 'config:content_template_list', 'entity_bundles', 'config:node_type_list', 'http_response', 'node:1', 'node_list:bunny', 'node_list:llama', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'MISS');
    // Change the expectation from `NULL` to the entity ID.
    $expected_list_normalization['node']['bundles']['llama']['viewModes']['full']['suggestedPreviewEntityId'] = (int) $node->id();
    $this->assertSame($expected_list_normalization, $body);

    // Creating a Content Template with an already-in-use ID: 409.
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 409, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => ['\'content_template\' entity with ID \'node.llama.full\' already exists.'],
    ], $body);

    // Delete the Content Template via the Canvas HTTP API: 204.
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/content_template/node.bunny.full'), [], 204, NULL, NULL, NULL, NULL);

    // Re-retrieve empty list: 200. Dynamic Page Cache miss. Note that the cache
    // tag related to the `bunny` NodeType has disappeared.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:core.extension', 'config:content_template_list', 'entity_bundles', 'config:node_type_list', 'http_response', 'node:1', 'node_list:llama', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'MISS');
    unset($expected_list_normalization['node']['bundles']['bunny']['viewModes']['full']);
    $this->assertSame($expected_list_normalization, $body);

    // Creating a new bundle should cause it to appear in the HTTP API, even if
    // no ContentTemplate exists for it.
    $this->drupalCreateContentType([
      'type' => 'cat',
      'name' => 'Cats',
    ]);
    $expected_list_normalization['node']['bundles']['cat'] = [
      'label' => 'Cats',
      'viewModes' => [],
      'editFieldsUrl' => NULL,
      'deleteUrl' => NULL,
    ];
    ksort($expected_list_normalization['node']['bundles']);
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.node_grants:view', 'user.permissions'], ['config:core.extension', 'config:content_template_list', 'entity_bundles', 'config:node_type_list', 'http_response', 'node:1', 'node_list:llama', 'config:media_type_list', 'entity_types'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($expected_list_normalization, $body);

    // PATCH the existing llama template (CLI push path).
    $patch_url = Url::fromUri('base:/canvas/api/v0/config/content_template/node.llama.full');
    $request_options[RequestOptions::JSON] = [
      'status' => TRUE,
      'component_tree' => [],
    ];
    $body = $this->assertExpectedResponse('PATCH', $patch_url, $request_options, 200, NULL, NULL, NULL, NULL);
    self::assertIsArray($body);
    self::assertTrue($body['status']);
    self::assertSame([], $body['component_tree']);

    // POST a brand-new template with explicit status — what `canvas push` does
    // for a not-yet-existing template. The "cat" bundle was created above.
    $request_options[RequestOptions::JSON] = [
      'entityType' => 'node',
      'bundle' => 'cat',
      'viewMode' => 'full',
      'status' => TRUE,
      'component_tree' => [],
    ];
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL, [
      'Location' => [
        "$base/canvas/api/v0/config/content_template/node.cat.full",
      ],
    ]);
    self::assertIsArray($body);
    self::assertTrue($body['status']);
    self::assertSame([], $body['component_tree']);

    // Create a slot field for the llama template: 201.
    $slot_field_url = Url::fromUri('base:/canvas/api/v0/config/content_template/node.llama.full/slot-fields');
    $request_options[RequestOptions::JSON] = [
      'fieldName' => 'canvas_slot_sidebar',
      'label' => 'Sidebar',
    ];
    $body = $this->assertExpectedResponse('POST', $slot_field_url, $request_options, 201, NULL, NULL, NULL, NULL);
    self::assertSame(['fieldName' => 'canvas_slot_sidebar', 'label' => 'Sidebar'], $body);

    // A template of an entity type other than `node` cannot expose slots: 422,
    // and no field is created.
    $user_template = ContentTemplate::create([
      'content_entity_type_id' => 'user',
      'content_entity_type_bundle' => 'user',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [],
    ]);
    $user_template->save();
    $user_slot_field_url = Url::fromUri('base:/canvas/api/v0/config/content_template/user.user.full/slot-fields');
    $body = $this->assertExpectedResponse('POST', $user_slot_field_url, $request_options, 422, NULL, NULL, NULL, NULL);
    self::assertSame(['errors' => ['Exposed slots are only allowed for the node entity type.']], $body);
    self::assertNull(FieldStorageConfig::loadByName('user', 'canvas_slot_sidebar'));
    $user_template->delete();

    // Without the X-CSRF-Token request header: 403.
    $request_options[RequestOptions::JSON]['fieldName'] = 'canvas_slot_other';
    $response = $this->makeApiRequest('POST', $slot_field_url, $request_options);
    self::assertSame(403, $response->getStatusCode());
    self::assertSame(['errors' => ['X-CSRF-Token request header is missing']], \json_decode((string) $response->getBody(), TRUE));

    // Without the `administer content templates` permission: 403.
    $this->drupalLogin($this->limitedPermissionsUser);
    $request_options[RequestOptions::HEADERS]['X-CSRF-Token'] = $this->drupalGet('session/token');
    self::assertSame(403, $this->makeApiRequest('POST', $slot_field_url, $request_options)->getStatusCode());

    // Anonymous: 401.
    $this->drupalLogout();
    unset($request_options[RequestOptions::HEADERS]['X-CSRF-Token']);
    self::assertSame(401, $this->makeApiRequest('POST', $slot_field_url, $request_options)->getStatusCode());
    self::assertNull(FieldStorageConfig::loadByName('node', 'canvas_slot_other'));

    // Clean up the templates we just created/mutated.
    $this->drupalLogin($this->httpApiUser);
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/content_template/node.cat.full'), [], 204, NULL, NULL, NULL, NULL);

    // The suggested preview entity is determined for the current user, not for
    // the anonymous user: an unpublished node the current user owns and may
    // view is a valid preview entity even though anonymous users cannot see it.
    \assert($this->loggedInUser instanceof UserInterface);
    $rid = $this->drupalCreateRole(['view own unpublished content']);
    \assert(\is_string($rid));
    $this->loggedInUser->addRole($rid)->save();
    $unpublished_node = Node::create([
      'type' => 'llama',
      'title' => 'Unpublished llama',
      'status' => FALSE,
      'uid' => $this->loggedInUser->id(),
    ]);
    $unpublished_node->save();
    $body = \json_decode((string) $this->makeApiRequest('GET', $list_url, [])->getBody(), TRUE);
    self::assertIsArray($body);
    self::assertSame((int) $unpublished_node->id(), $body['node']['bundles']['llama']['viewModes']['full']['suggestedPreviewEntityId']);

    // The suggested preview entity must be the most recently changed entity
    // that the current user can view, not just the most recently changed one.
    // The current user cannot view other users' profiles, only their own, so a
    // blocked user created last must be skipped in favor of the current user.
    // (On a real site, the anonymous user is such a never-viewable user.)
    $this->createUser([], NULL, FALSE, ['status' => 0]);
    $request_options[RequestOptions::JSON] = [
      'entityType' => 'user',
      'bundle' => 'user',
      'viewMode' => 'full',
      'status' => TRUE,
      'component_tree' => [],
    ];
    $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL);
    $body = \json_decode((string) $this->makeApiRequest('GET', $list_url, [])->getBody(), TRUE);
    self::assertIsArray($body);
    \assert($this->loggedInUser instanceof UserInterface);
    self::assertSame((int) $this->loggedInUser->id(), $body['user']['bundles']['user']['viewModes']['full']['suggestedPreviewEntityId']);
    $this->assertExpectedResponse('DELETE', Url::fromUri('base:/canvas/api/v0/config/content_template/user.user.full'), [], 204, NULL, NULL, NULL, NULL);
  }

  public function testColor(): void {
    $this->drupalLogin($this->httpApiUser);
    $list_url = Url::fromUri("base:/canvas/api/v0/config/color");

    $request_options = [
      RequestOptions::HEADERS => [
        'Content-Type' => 'application/json',
      ],
    ];

    // POST with missing required field (name) → 500 (OpenAPI schema mismatch).
    $color_to_send = [
      'name' => NULL,
      'cssVariable' => '--color-test',
      'value' => [
        'colorSpace' => 'srgb',
        'components' => [1.0, 0.0, 0.0],
        'hex' => '#ff0000',
      ],
      'weight' => 0,
    ];
    $request_options[RequestOptions::JSON] = $color_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 500, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'message' => 'Body does not match schema for content-type "application/json" for Request [post /canvas/api/v0/config/color]. [Keyword validation failed: Value cannot be null in name]',
    ], $body);

    // POST with invalid cssVariable (no -- prefix) → 422 (validation).
    $color_to_send = [
      'name' => 'Test Color',
      'cssVariable' => 'invalid-css-var',
      'value' => [
        'colorSpace' => 'srgb',
        'components' => [1.0, 0.0, 0.0],
        'hex' => '#ff0000',
      ],
      'weight' => 0,
    ];
    $request_options[RequestOptions::JSON] = $color_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The <em class="placeholder">&quot;invalid-css-var&quot;</em> is not a valid CSS custom property name.',
          'source' => ['pointer' => 'cssVariable'],
        ],
      ],
    ], $body);

    // POST with invalid hex format → 422.
    $color_to_send = [
      'name' => 'Test Color',
      'cssVariable' => '--color-test',
      'value' => [
        'colorSpace' => 'srgb',
        'components' => [1.0, 0.0, 0.0],
        'hex' => 'ff0000',
      ],
      'weight' => 0,
    ];
    $request_options[RequestOptions::JSON] = $color_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'The <em class="placeholder">&quot;ff0000&quot;</em> is not a valid 6-digit hex color.',
          'source' => ['pointer' => 'value.hex'],
        ],
      ],
    ], $body);

    // POST with valid data → 201 + Location header with UUID-based URL.
    $color_to_send = [
      'name' => 'Test Red',
      'cssVariable' => '--color-test-red',
      'value' => [
        'colorSpace' => 'srgb',
        'components' => [0.8, 0.0, 0.0],
        'alpha' => NULL,
        'hex' => '#cc0000',
      ],
      'weight' => 0,
    ];
    $request_options[RequestOptions::JSON] = $color_to_send;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 201, NULL, NULL, NULL, NULL);
    $this->assertIsArray($body);
    $this->assertArrayHasKey('id', $body);
    $this->assertArrayHasKey('name', $body);
    $this->assertSame('Test Red', $body['name']);
    $this->assertSame('--color-test-red', $body['cssVariable']);
    $this->assertSame('srgb', $body['value']['colorSpace']);
    $this->assertSame([0.8, 0, 0], $body['value']['components']);
    $this->assertSame('#cc0000', $body['value']['hex']);
    $this->assertNull($body['value']['alpha']);
    $this->assertSame(0, $body['weight']);
    $uuid = $body['id'];
    $this->assertTrue(Uuid::isValid($uuid), 'ID should be a valid UUID');

    // Verify the global BrandKit now contains this Color's UUID.
    $brand_kit = BrandKit::load('global');
    self::assertNotNull($brand_kit);
    $this->assertContains($uuid, $brand_kit->getColors(), 'Color should be visible in BrandKit after creation via HTTP API');

    // GET list → 200, contains the Color keyed by UUID.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:color_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertIsArray($body);
    $this->assertArrayHasKey($uuid, $body);
    $this->assertSame('Test Red', $body[$uuid]['name']);

    // GET individual by UUID → 200, matches normalization.
    $canonical_url = Url::fromUri("base:/canvas/api/v0/config/color/$uuid");
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ["config:canvas.color.$uuid", 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertIsArray($body);
    $this->assertSame($uuid, $body['id']);
    $this->assertSame('Test Red', $body['name']);
    $this->assertSame('--color-test-red', $body['cssVariable']);
    $this->assertSame('srgb', $body['value']['colorSpace']);
    $this->assertSame([0.8, 0, 0], $body['value']['components']);
    $this->assertSame('#cc0000', $body['value']['hex']);
    $this->assertSame(0, $body['weight']);
    $this->assertNull($body['value']['alpha']);

    // POST with duplicate cssVariable → 422.
    $duplicate_color = [
      'name' => 'Duplicate CSS Var',
      'cssVariable' => '--color-test-red',
      'value' => [
        'colorSpace' => 'srgb',
        'components' => [0, 0.8, 0],
        'hex' => '#00cc00',
      ],
      'weight' => 1,
    ];
    $request_options[RequestOptions::JSON] = $duplicate_color;
    $body = $this->assertExpectedResponse('POST', $list_url, $request_options, 422, NULL, NULL, NULL, NULL);
    $this->assertSame([
      'errors' => [
        [
          'detail' => 'CSS variable <em class="placeholder">--color-test-red</em> is already in use by another color.',
          'source' => ['pointer' => 'cssVariable'],
        ],
      ],
    ], $body);

    // PATCH to update name → 200 with updated data.
    $updated_name = 'Updated Red';
    $request_options[RequestOptions::JSON] = ['name' => $updated_name];
    $body = $this->assertExpectedResponse('PATCH', $canonical_url, $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertIsArray($body);
    $this->assertSame($uuid, $body['id']);
    $this->assertSame($updated_name, $body['name']);
    // Other fields unchanged.
    $this->assertSame('--color-test-red', $body['cssVariable']);
    $this->assertSame('#cc0000', $body['value']['hex']);

    // PATCH to add alpha → 200 with updated data.
    $request_options[RequestOptions::JSON] = ['value' => ['alpha' => 0.75]];
    $body = $this->assertExpectedResponse('PATCH', $canonical_url, $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertIsArray($body);
    $this->assertSame(0.75, $body['value']['alpha']);

    // Verify GET reflects changes.
    $body = $this->assertExpectedResponse('GET', $canonical_url, [], 200, ['user.permissions'], ["config:canvas.color.$uuid", 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame($updated_name, $body['name'] ?? []);
    $this->assertSame(0.75, $body['value']['alpha'] ?? []);

    // PATCH id (UUID) field → silently ignored, UUID stays the same.
    $new_uuid = \Drupal::service('uuid')->generate();
    $request_options[RequestOptions::JSON] = ['id' => $new_uuid];
    $body = $this->assertExpectedResponse('PATCH', $canonical_url, $request_options, 200, NULL, NULL, NULL, NULL);
    $this->assertIsArray($body);
    $this->assertSame($uuid, $body['id'], 'UUID should be immutable via PATCH');

    // DELETE → 204.
    $this->assertExpectedResponse('DELETE', $canonical_url, [], 204, NULL, NULL, NULL, NULL);

    // GET list after delete → 200, empty.
    $body = $this->assertExpectedResponse('GET', $list_url, [], 200, ['user.permissions'], ['config:color_list', 'http_response'], 'UNCACHEABLE (request policy)', 'MISS');
    $this->assertSame([], $body);

    // Verify BrandKit no longer contains the deleted Color's UUID.
    $brand_kit = BrandKit::load('global');
    self::assertNotNull($brand_kit);
    $this->assertNotContains($uuid, $brand_kit->getColors(), 'Color should be absent from BrandKit after deletion');
  }

}
