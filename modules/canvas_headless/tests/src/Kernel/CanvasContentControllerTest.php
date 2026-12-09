<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_headless\Kernel;

// cspell:ignore unroutable francaise Btag Anglais fichier fichiers rendu Salut brouillon externe

use ColinODell\PsrTestLogger\TestLogger;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasClientCapabilities;
use Drupal\canvas\CodeComponentDataProvider;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\PageVariant;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Entity\StagedLanguageConfigOverride;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas_headless\Cache\HeadlessContentFormatCacheContext;
use Drupal\canvas_headless\CanvasContentContextBuilder;
use Drupal\canvas_headless\CanvasContentSerializer;
use Drupal\canvas_headless\Grant\PreviewAssertionGrant;
use Drupal\canvas_headless\PreviewAssertionFactory;
use Drupal\canvas_headless\PreviewLanguageRedirectResponse;
use Drupal\canvas_headless\StackMiddleware\CanvasContentApiRequest;
use Drupal\consumers\Entity\Consumer;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Controller\TitleResolverInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeHandlerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Extension\ThemeSettingsProvider;
use Drupal\Core\File\FileUrlGeneratorInterface;
use Drupal\Core\Form\FormState;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Logger\RfcLogLevel;
use Drupal\Core\ParamConverter\ParamNotConvertedException;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\Core\Routing\RouteMatchInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\Session\AnonymousUserSession;
use Drupal\Core\Session\PermissionCheckerInterface;
use Drupal\Core\StringTranslation\TranslationInterface;
use Drupal\Core\TempStore\PrivateTempStoreFactory;
use Drupal\Core\Theme\ThemeInitializationInterface;
use Drupal\Core\Theme\ThemeManagerInterface;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\path_alias\Entity\PathAlias;
use Drupal\simple_oauth\Authentication\TokenAuthUser;
use Drupal\simple_oauth\Entity\Oauth2Token;
use Drupal\taxonomy\Entity\Term;
use Drupal\taxonomy\Entity\Vocabulary;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\content_moderation\Traits\ContentModerationTestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\Role;
use Drupal\user\UserInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Bridge\PsrHttpMessage\HttpMessageFactoryInterface;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Tests routed Canvas content and scoped auto-save previews.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas_headless')]
final class CanvasContentControllerTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use ContentModerationTestTrait;
  use RequestTrait;
  use UserCreationTrait;

  private const string COMPONENT_ID = 'js.canvas_headless_test';

  private const string COMPONENT_UUID = '2c6e91ae-23ac-433d-9bb8-687144464b34';

  private const string LOCAL_COMPONENT_ID = 'js.canvas_headless_local_test';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'language',
    'field',
    'node',
    'page_cache',
    'serialization',
    'consumers',
    'simple_oauth',
    'custom_elements',
    'canvas_headless',
  ];

  private UserInterface $editor;

  private Consumer $consumer;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);
    $this->installEntitySchema('node');
    $this->installEntitySchema('consumer');
    $this->installEntitySchema('oauth2_token');
    $this->installConfig(['language', 'simple_oauth', 'canvas_headless']);
    $this->installConfig(['node']);
    $this->installSchema('node', ['node_access']);
    $dir = $this->siteDirectory . '/keys';
    mkdir($dir, 0777, TRUE);
    $resource = openssl_pkey_new([
      'private_key_bits' => 2048,
      'private_key_type' => OPENSSL_KEYTYPE_RSA,
    ]);
    self::assertNotFalse($resource);
    openssl_pkey_export($resource, $private_key);
    $details = openssl_pkey_get_details($resource);
    self::assertNotFalse($details);
    file_put_contents($dir . '/private.key', $private_key);
    file_put_contents($dir . '/public.key', $details['key']);
    $this->config('simple_oauth.settings')
      ->set('private_key', $dir . '/private.key')
      ->set('public_key', $dir . '/public.key')
      ->save();
    $this->config('system.site')
      ->set('uuid', 'c7f2e9a4-3b1d-4e8f-9a6c-5d0b2f8e1a37')
      ->save();
    $component = JavaScriptComponent::create([
      'machineName' => 'canvas_headless_test',
      'name' => 'Canvas Headless test',
      'status' => TRUE,
      'type' => 'external',
      'props' => [
        'heading' => [
          'type' => 'string',
          'title' => 'Heading',
          'examples' => ['Example heading'],
        ],
      ],
      'required' => [],
      'slots' => [],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($component);
    $component->save();
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->consumer = Consumer::create([
      'client_id' => PreviewAssertionFactory::CLIENT_ID,
      'label' => 'Canvas Headless preview',
      'confidential' => FALSE,
      'is_default' => FALSE,
      'third_party' => FALSE,
      'grant_types' => ['canvas_headless_preview_assertion'],
      'access_token_expiration' => 900,
    ]);
    $this->consumer->save();

    // Burn uid 1, which bypasses access checks.
    $this->createUser();
    /** @var \Drupal\user\UserInterface $editor */
    $editor = $this->createUser([
      'access content',
      PageVariant::ADMIN_PERMISSION,
    ]);
    $this->editor = $editor;
  }

  /**
   * Tests that only a Canvas preview token selects the auto-save.
   */
  public function testAutoSaveRequiresPreviewToken(): void {
    $page = $this->createPage();
    $this->saveAutoSave($page, title: 'Auto-saved title');

    foreach ([
      $this->editor,
      $this->createTokenAccount(with_preview_scope: FALSE),
    ] as $account) {
      $this->setCurrentAccount($account);
      $result = $this->renderPage($page);
      $data = self::responseData($result);
      self::assertSame('Stored title', $data['head']['title']);
      // The context describes the same entity as the head and the content.
      self::assertSame('Stored title', $data['context']['page']['pageTitle']);
      self::assertNotContains(AutoSaveManager::CACHE_TAG, $result->getCacheableMetadata()->getCacheTags());
      self::assertContains('oauth2_scopes', $result->getCacheableMetadata()->getCacheContexts());
    }

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $result = $this->renderPage($page);
    $data = self::responseData($result);
    self::assertSame('Auto-saved title', $data['head']['title']);
    self::assertSame('Auto-saved title', $data['context']['page']['pageTitle']);
    self::assertSame($page->uuid(), $data['context']['page']['mainEntity']['uuid']);
    self::assertContains(AutoSaveManager::CACHE_TAG, $result->getCacheableMetadata()->getCacheTags());
    self::assertContains('oauth2_scopes', $result->getCacheableMetadata()->getCacheContexts());

    foreach (['true' => 'Stored title', 'false' => 'Auto-saved title'] as $exclude_auto_save => $expected_title) {
      $result = $this->renderContentPath('/page/' . $page->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => $exclude_auto_save]);
      self::assertSame($expected_title, self::responseData($result)['head']['title']);
      self::assertContains('url.query_args:' . CanvasContentApiRequest::API_QUERY_PARAMETERS_KEY, $result->getCacheableMetadata()->getCacheContexts());
    }
  }

  /**
   * Tests the Canvas-owned endpoint response without Lupus services.
   */
  public function testCanvasContentResponse(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    $page = $this->createPage();
    $page->setComponentTree([
      ...$page->getComponentTree()->getValue(),
      [
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => self::COMPONENT_ID,
        'inputs' => ['heading' => 'Second component heading'],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    $this->setCurrentAccount($this->editor);
    $response = $this->renderPage($page);
    $data = self::responseData($response);
    $content = \json_encode($data['content'], JSON_THROW_ON_ERROR);

    self::assertIsArray($data);
    self::assertSame(200, $response->getStatusCode());
    self::assertIsArray($data['content']);
    self::assertSame('renderless-container', $data['content']['element']);
    self::assertCount(2, $data['content']['slots']['default']);
    $first_component = strpos($content, 'Stored component heading');
    $second_component = strpos($content, 'Second component heading');
    self::assertNotFalse($first_component);
    self::assertNotFalse($second_component);
    self::assertTrue($first_component < $second_component);
    self::assertSame(0, \substr_count($content, '"element":"drupal-markup"'));
    self::assertSame(2, \substr_count($content, '"element":"js-canvas-headless-test"'));
    self::assertSame(['title' => 'Stored title'], $data['head']);
    self::assertSame([
      'name' => 'entity.canvas_page.canonical',
      'requestUri' => '/page/' . $page->id(),
      'params' => ['canvas_page' => (string) $page->id()],
      'managedByCanvas' => TRUE,
      'entity' => [
        'entityType' => 'canvas_page',
        'bundle' => 'canvas_page',
        'id' => (string) $page->id(),
        'uuid' => $page->uuid(),
        'langcode' => 'en',
      ],
      'negotiatedLanguage' => 'en',
      'translations' => [],
    ], $data['route']);
    self::assertContains('canvas_page:' . $page->id(), $response->getCacheableMetadata()->getCacheTags());
    self::assertContains('canvas_page_view', $response->getCacheableMetadata()->getCacheTags());
    self::assertContains('url', $response->getCacheableMetadata()->getCacheContexts());
    // The page and site context for the `drupal-canvas` context hooks.
    self::assertSame('Stored title', $data['context']['page']['pageTitle']);
    self::assertSame([['key' => '<front>', 'text' => 'Home', 'url' => '/']], $data['context']['page']['breadcrumbs']);
    self::assertSame([
      'bundle' => 'canvas_page',
      'entityTypeId' => 'canvas_page',
      'uuid' => $page->uuid(),
      'requestedLanguage' => 'en',
      'renderedLanguage' => 'en',
      'translations' => [],
    ], $data['context']['page']['mainEntity']);
    self::assertSame([
      'branding' => [
        'homeUrl' => '/user/login',
        'siteName' => '',
        'siteSlogan' => '',
      ],
      'baseUrl' => 'http://localhost',
      'themeAssets' => [
        'logo' => ['url' => 'http://localhost/core/themes/stark/logo.svg'],
        'favicon' => ['url' => 'http://localhost/core/misc/favicon.ico', 'mimeType' => 'image/vnd.microsoft.icon'],
      ],
      'langcode' => 'en',
    ], $data['context']['site']);
    self::assertContains('config:system.site', $response->getCacheableMetadata()->getCacheTags());
    self::assertContains('url.site', $response->getCacheableMetadata()->getCacheContexts());

    $page->setComponentTree([])->save();
    $empty_response = $this->renderPage($page);
    $empty_data = self::responseData($empty_response);
    self::assertSame(200, $empty_response->getStatusCode());
    self::assertNull($empty_data['content']);
    self::assertTrue($empty_data['route']['managedByCanvas']);
  }

  /**
   * Tests capability negotiation and cache variation for json-render output.
   */
  public function testCanvasContentJsonRenderResponse(): void {
    $page = $this->createPage();
    $page->setComponentTree([
      ...$page->getComponentTree()->getValue(),
      [
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => self::COMPONENT_ID,
        'inputs' => ['heading' => 'Second component heading'],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    $this->setCurrentAccount($this->editor);

    $legacy_response = $this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: '',
    );
    self::assertSame(
      'UNCACHEABLE (request policy)',
      $legacy_response->headers->get('X-Drupal-Cache'),
    );
    self::assertContains(
      CanvasClientCapabilities::CAPABILITIES_HEADER,
      $legacy_response->getVary(),
    );
    self::assertSame(
      'renderless-container',
      self::responseData($legacy_response)['content']['element'],
    );

    $response = $this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: 'future-feature, json-render',
    );
    $data = self::responseData($response);
    self::assertSame(
      'UNCACHEABLE (request policy)',
      $response->headers->get('X-Drupal-Cache'),
    );
    self::assertContains(
      CanvasClientCapabilities::CAPABILITIES_HEADER,
      $response->getVary(),
    );
    self::assertSame('el-0', $data['content']['root']);
    self::assertSame(
      'renderless-container',
      $data['content']['elements']['el-0']['type'],
    );
    self::assertCount(2, $data['content']['elements']['el-0']['children']);
    self::assertSame(
      \array_column($page->getComponentTree()->getValue(), 'uuid'),
      $data['content']['elements']['el-0']['children'],
    );
    foreach ($data['content']['elements']['el-0']['children'] as $component_uuid) {
      self::assertArrayNotHasKey('canvasUuid', $data['content']['elements'][$component_uuid]['props']);
    }
    self::assertCount(
      2,
      array_filter(
        $data['content']['elements'],
        static fn (array $element): bool => $element['type'] === self::COMPONENT_ID,
      ),
    );
    self::assertContains(
      HeadlessContentFormatCacheContext::CACHE_CONTEXT_ID,
      $response->getCacheableMetadata()->getCacheContexts(),
    );

    $second_legacy_response = $this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: '',
    );
    self::assertSame(
      'renderless-container',
      self::responseData($second_legacy_response)['content']['element'],
    );

    $page->setComponentTree([])->save();
    $empty_data = self::responseData($this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: 'json-render',
    ));
    self::assertSame('', $empty_data['content']['root']);
    self::assertSame([], $empty_data['content']['elements']);
    self::assertTrue($empty_data['route']['managedByCanvas']);
  }

  /**
   * Tests published empty slots and draft slot placeholders in json-render.
   */
  #[DataProvider('providerCanvasContentJsonRenderEmptySlots')]
  public function testCanvasContentJsonRenderEmptySlots(bool $content_template): void {
    $component = JavaScriptComponent::create([
      'machineName' => 'canvas_headless_slots_test',
      'name' => 'Canvas Headless slots test',
      'status' => TRUE,
      'type' => 'external',
      'props' => [],
      'required' => [],
      'slots' => [
        'default' => ['title' => 'Default'],
        'footer_slot' => ['title' => 'Footer'],
      ],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($component);
    $component->save();

    $component_config = Component::load('js.canvas_headless_slots_test');
    self::assertInstanceOf(Component::class, $component_config);
    $component_tree = [
      [
        'uuid' => '8c6ec83b-e2c5-4289-8eb2-ac3165f20a3a',
        'component_id' => $component_config->id(),
        'component_version' => $component_config->getActiveVersion(),
        'inputs' => [],
      ],
    ];
    if ($content_template) {
      $node = Node::create([
        'type' => 'article',
        'title' => 'Empty slots',
        'uid' => $this->editor->id(),
        'status' => TRUE,
      ]);
      $node->save();
      ContentTemplate::create([
        'id' => 'node.article.full',
        'content_entity_type_id' => 'node',
        'content_entity_type_bundle' => 'article',
        'content_entity_type_view_mode' => 'full',
        'component_tree' => $component_tree,
        'status' => TRUE,
      ])->save();
      $path = '/node/' . $node->id();
    }
    else {
      $page = Page::create([
        'title' => 'Empty slots',
        'owner' => $this->editor->id(),
        'status' => TRUE,
        'components' => $component_tree,
      ]);
      self::assertEntityIsValid($page);
      $page->save();
      $path = '/page/' . $page->id();
    }
    $this->setCurrentAccount($this->editor);

    $json_response = $this->renderContentPath($path, capabilities: 'json-render');
    $elements = self::responseData($json_response)['content']['elements'];
    $components = \array_values(\array_filter(
      $elements,
      static fn (array $element): bool => $element['type'] === 'js.canvas_headless_slots_test',
    ));
    self::assertCount(1, $components);
    self::assertArrayNotHasKey('canvasSlots', $components[0]);
    self::assertSame([], $components[0]['children']);
    self::assertArrayNotHasKey('slots', $components[0]);
    self::assertNotContains(
      'canvas-slot-placeholder',
      \array_column($elements, 'type'),
    );

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $preview_response = $this->renderContentPath($path, capabilities: 'json-render');
    $preview_elements = self::responseData($preview_response)['content']['elements'];
    $preview_components = \array_values(\array_filter(
      $preview_elements,
      static fn (array $element): bool => $element['type'] === 'js.canvas_headless_slots_test',
    ));
    self::assertCount(1, $preview_components);
    self::assertArrayNotHasKey('canvasSlots', $preview_components[0]);
    self::assertCount(1, $preview_components[0]['children']);
    self::assertCount(1, $preview_components[0]['slots']['footer_slot'] ?? []);
    $default_placeholder_id = $preview_components[0]['children'][0];
    $footer_placeholder_id = $preview_components[0]['slots']['footer_slot'][0];
    self::assertSame([
      'type' => 'canvas-slot-placeholder',
      'props' => [],
      'children' => [],
    ], $preview_elements[$default_placeholder_id]);
    self::assertSame([
      'type' => 'canvas-slot-placeholder',
      'props' => [],
      'children' => [],
    ], $preview_elements[$footer_placeholder_id]);

    $legacy_response = $this->renderContentPath($path, capabilities: '');
    self::assertStringNotContainsString(
      'canvas-slot-placeholder',
      \json_encode(
        self::responseData($legacy_response)['content'],
        JSON_THROW_ON_ERROR,
      ),
    );
  }

  /**
   * Provides content rendered by its own tree or by a content template.
   */
  public static function providerCanvasContentJsonRenderEmptySlots(): array {
    return [
      'Canvas page' => [FALSE],
      'content template' => [TRUE],
    ];
  }

  /**
   * Tests default-theme assets and cache invalidation independently of the active theme.
   */
  public function testDefaultThemeAssets(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['stark', 'olivero']);
    $this->config('system.theme')->set('default', 'stark')->set('admin', 'olivero')->save();
    $this->container->get(ThemeManagerInterface::class)->setActiveTheme($this->container->get(ThemeInitializationInterface::class)->getActiveThemeByName('olivero'));
    $this->config('olivero.settings')->set('logo.use_default', FALSE)->set('logo.path', 'https://admin.example/logo.svg')->save();
    // The existing Drupal/Workbench path continues to read the active theme.
    self::assertSame('https://admin.example/logo.svg', $this->container->get(CodeComponentDataProvider::class)->getCanvasDataThemeAssetsV0()['v0']['themeAssets']['logo']['url']);

    $response = $this->renderContentPath('/user/login');
    $assets = self::responseData($response)['context']['site']['themeAssets'];
    self::assertSame('http://localhost/core/themes/stark/logo.svg', $assets['logo']['url']);
    self::assertSame(['url' => 'http://localhost/core/misc/favicon.ico', 'mimeType' => 'image/vnd.microsoft.icon'], $assets['favicon']);
    $tags = $response->getCacheableMetadata()->getCacheTags();
    foreach (['system.theme', 'system.theme.global', 'core.extension', 'stark.settings'] as $name) {
      self::assertContains('config:' . $name, $tags);
    }
    self::assertNotContains('config:olivero.settings', $tags);

    // Core's rendered tag covers first creation without disabling caching.
    self::assertTrue($this->config('stark.settings')->isNew());
    self::assertContains('rendered', $tags);
    self::assertSame(Cache::PERMANENT, $response->getCacheableMetadata()->getCacheMaxAge());
    $cache = $this->container->get('cache.data');
    $cache->set('theme-context', $assets, Cache::PERMANENT, $tags);
    $this->config('stark.settings')->set('logo.use_default', TRUE)->save();
    self::assertFalse($cache->get('theme-context'));
    $cache->set('theme-context', $assets, Cache::PERMANENT, $tags);
    // Uploaded assets are configured as file URIs, not managed file IDs.
    $this->config('stark.settings')
      ->set('logo.use_default', FALSE)->set('logo.path', 'public://brand.svg')
      ->set('favicon.use_default', FALSE)->set('favicon.path', 'https://cdn.example/icon.png')
      ->set('favicon.mimetype', 'image/png')->save();
    self::assertFalse($cache->get('theme-context'));
    $assets = self::responseData($this->renderContentPath('/user/login'))['context']['site']['themeAssets'];
    self::assertStringEndsWith('/files/brand.svg', $assets['logo']['url']);
    self::assertSame(['url' => 'https://cdn.example/icon.png', 'mimeType' => 'image/png'], $assets['favicon']);

    $cache->set('theme-context', $assets, Cache::PERMANENT, $tags);
    $this->config('stark.settings')->set('logo.path', 'public://replacement.svg')->save();
    self::assertFalse($cache->get('theme-context'));
    $assets = self::responseData($this->renderContentPath('/user/login'))['context']['site']['themeAssets'];
    self::assertStringEndsWith('/files/replacement.svg', $assets['logo']['url']);

    $cache->set('theme-context', $assets, Cache::PERMANENT, $tags);
    $this->config('system.theme.global')->set('features.favicon', FALSE)->save();
    self::assertFalse($cache->get('theme-context'));
    $this->config('stark.settings')->set('logo.path', '')->save();
    $assets = self::responseData($this->renderContentPath('/user/login'))['context']['site']['themeAssets'];
    // Retain the provider's configured MIME type even without a favicon URL.
    self::assertSame(['logo' => ['url' => ''], 'favicon' => ['url' => '', 'mimeType' => 'image/png']], $assets);

    $this->config('system.theme.global')->set('features.favicon', TRUE)->save();
    $this->config('stark.settings')->set('favicon.path', '')->set('favicon.mimetype', NULL)->save();
    $assets = self::responseData($this->renderContentPath('/user/login'))['context']['site']['themeAssets'];
    self::assertSame(['logo' => ['url' => ''], 'favicon' => ['url' => '', 'mimeType' => '']], $assets);
    $cache->set('theme-context', $assets, Cache::PERMANENT, $tags);
    $this->config('system.theme')->set('default', 'olivero')->save();
    self::assertFalse($cache->get('theme-context'));
    $response = $this->renderContentPath('/user/login');
    $assets = self::responseData($response)['context']['site']['themeAssets'];
    self::assertSame('https://admin.example/logo.svg', $assets['logo']['url']);
    self::assertSame('http://localhost/core/themes/olivero/favicon.ico', $assets['favicon']['url']);
    self::assertContains('config:olivero.settings', $response->getCacheableMetadata()->getCacheTags());
    self::assertNotContains('config:stark.settings', $response->getCacheableMetadata()->getCacheTags());

    $this->config('system.theme')->clear('default')->save();
    $response = $this->renderContentPath('/user/login');
    self::assertSame(['logo' => ['url' => ''], 'favicon' => ['url' => '', 'mimeType' => '']], self::responseData($response)['context']['site']['themeAssets']);
    self::assertContains('config:system.theme', $response->getCacheableMetadata()->getCacheTags());
  }

  /**
   * Tests that resolving assets never requests an active theme.
   */
  public function testThemeAssetsWithoutNegotiation(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    self::assertFalse($this->container->initialized(CanvasContentContextBuilder::class));
    $theme_manager = $this->createMock(ThemeManagerInterface::class);
    $theme_manager->expects(self::never())->method('getActiveTheme');
    $settings = new ThemeSettingsProvider(
      $theme_manager,
      $this->container->get(ThemeInitializationInterface::class),
      $this->container->get(ThemeHandlerInterface::class),
      $this->container->get(ConfigFactoryInterface::class),
      $this->container->get(FileUrlGeneratorInterface::class),
      $this->container->get('cache.memory'),
    );
    // Replace the provider already instantiated by Canvas's entity hooks.
    $this->container->set(CodeComponentDataProvider::class, new CodeComponentDataProvider(
      $this->container->get(ConfigFactoryInterface::class),
      $this->container->get(RequestStack::class),
      $this->container->get(RouteMatchInterface::class),
      $this->container->get(TitleResolverInterface::class),
      $this->container->get('breadcrumb'),
      $this->container->get(LanguageManagerInterface::class),
      $this->container,
      $settings,
      $this->container->get(TranslationInterface::class),
    ));
    $response = $this->renderContentPath('/user/login');
    self::assertSame('http://localhost/core/themes/stark/logo.svg', self::responseData($response)['context']['site']['themeAssets']['logo']['url']);
  }

  /**
   * Tests that the selected page variant wraps routed Canvas content.
   */
  public function testCanvasPageVariantResponse(): void {
    $this->enableModules(['canvas_headless_test']);
    $this->container->get(RouteBuilderInterface::class)->rebuild();
    $variant = $this->createPageVariant(
      'headless',
      'Before page content',
      'After page content',
    );
    $this->config('canvas.settings')
      ->set(PageVariant::DEFAULT_SETTING, $variant->id())
      ->save();

    $page = $this->createPage();
    $this->setCurrentAccount($this->editor);
    $response = $this->renderPage($page);
    $data = self::responseData($response);
    $content = \json_encode($data['content'], JSON_THROW_ON_ERROR);

    self::assertTrue($data['route']['managedByCanvas']);
    self::assertSame(3, \substr_count($content, '"element":"js-canvas-headless-test"'));
    $before = \strpos($content, 'Before page content');
    $page_content = \strpos($content, 'Stored component heading');
    $after = \strpos($content, 'After page content');
    self::assertNotFalse($before);
    self::assertNotFalse($page_content);
    self::assertNotFalse($after);
    self::assertTrue($before < $page_content);
    self::assertTrue($page_content < $after);
    self::assertStringNotContainsString('canvas-preview-content-region', $content);
    // The #main-content anchor placeholder is a coupled-rendering concern,
    // resolved by a #post_render callback that only the display variant adds.
    // Headless rendering shares renderComponentTree() but not that callback, so
    // it must never emit the unresolved placeholder.
    // @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant::resolveMainContentAnchor()
    self::assertStringNotContainsString('canvas-main-content-anchor', $content);
    self::assertContains(
      'config:canvas.page_variant.headless',
      $response->getCacheableMetadata()->getCacheTags(),
    );
    self::assertContains(
      'config:canvas.settings',
      $response->getCacheableMetadata()->getCacheTags(),
    );

    $json_response = $this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: 'json-render',
    );
    $json_data = self::responseData($json_response);
    self::assertTrue($json_data['route']['managedByCanvas']);
    $components = \array_filter(
      $json_data['content']['elements'],
      static fn (array $element): bool => $element['type'] === self::COMPONENT_ID,
    );
    self::assertSame(
      ['Before page content', 'Stored component heading', 'After page content'],
      \array_values(\array_map(static fn (array $element): string => $element['props']['heading'], $components)),
    );

    // The editor preview composes both a pending page variant selection and
    // that newly selected variant's own auto-saved component tree.
    $selected = $this->createPageVariant(
      'selected_in_preview',
      'Published selected chrome',
      'After selected page content',
    );
    $selected_id = $selected->id();
    \assert(\is_string($selected_id));
    $draft = clone $selected;
    $draft_tree = $draft->getComponentTree()->getValue();
    $draft_tree[0]['inputs']['heading'] = 'Draft page chrome';
    $draft->setComponentTree($draft_tree);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $page_draft = clone $page;
    $page_draft->set('page_variant', $selected_id);
    $this->container->get(AutoSaveManager::class)->saveEntity($page_draft);

    // The page variant selector is private preview context. A normal request
    // cannot use it to render a config entity draft.
    $public_variant_preview = $this->renderContentPath(
      '/page/' . $page->id(),
      [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id],
    );
    $public_variant_preview_content = \json_encode(
      self::responseData($public_variant_preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Before page content', $public_variant_preview_content);
    self::assertStringNotContainsString('Draft page chrome', $public_variant_preview_content);

    /** @var \Drupal\user\UserInterface $restricted_user */
    $restricted_user = $this->createUser(['access content']);
    $this->setCurrentAccount($this->createTokenAccount(
      with_preview_scope: TRUE,
      user: $restricted_user,
    ));
    try {
      $this->renderContentPath(
        '/page/' . $page->id(),
        [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id],
      );
      self::fail('A preview token must not expose page variants its user cannot view.');
    }
    catch (CacheableAccessDeniedHttpException $exception) {
      self::assertContains('oauth2_scopes', $exception->getCacheContexts());
      self::assertContains('user.permissions', $exception->getCacheContexts());
    }

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    // Editing a page variant previews that variant's own auto-saved tree. It
    // does not require a canonical URL or inject the routed entity's content.
    $variant_preview = $this->renderContentPath(
      '/page/' . $page->id(),
      [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id],
      capabilities: 'json-render',
    );
    $variant_preview_data = self::responseData($variant_preview);
    $variant_preview_content = \json_encode(
      $variant_preview_data['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertTrue($variant_preview_data['route']['managedByCanvas']);
    self::assertStringContainsString('Draft page chrome', $variant_preview_content);
    self::assertStringContainsString('canvas-marker', $variant_preview_content);
    self::assertStringContainsString('canvas--page-content-marker-placeholder', $variant_preview_content);
    self::assertStringNotContainsString('Stored component heading', $variant_preview_content);
    self::assertStringNotContainsString('Published selected chrome', $variant_preview_content);
    $marker_elements = \array_filter(
      $variant_preview_data['content']['elements'],
      static fn (array $element): bool => $element['type'] === CanvasContentSerializer::MARKER_ELEMENT,
    );
    self::assertCount(1, $marker_elements);
    $marker_uuid = \array_key_first($marker_elements);
    self::assertIsString($marker_uuid);
    self::assertSame(['markerId' => Marker::PAGE_CONTENT_LOCAL_ID], $marker_elements[$marker_uuid]['props']);
    self::assertSame(2, \substr_count($variant_preview_content, $marker_uuid));

    $legacy_variant_preview = $this->renderContentPath(
      '/page/' . $page->id(),
      [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id],
      capabilities: '',
    );
    $legacy_variant_preview_content = \json_encode(
      self::responseData($legacy_variant_preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringNotContainsString('canvas-marker', $legacy_variant_preview_content);
    self::assertStringContainsString('canvas--page-content-marker-placeholder', $legacy_variant_preview_content);
    self::assertSame(1, \substr_count($legacy_variant_preview_content, 'canvas-start-'));
    self::assertStringNotContainsString('drupal-library-', $legacy_variant_preview_content);
    self::assertSame(1, \substr_count($legacy_variant_preview_content, 'canvas-end-'));

    // An explicit variant can render its saved tree without draft components
    // or the editor-only marker placeholder.
    $stored_variant_preview = $this->renderContentPath(
      '/page/' . $page->id(),
      [
        CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id,
        CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true',
      ],
    );
    $stored_variant_content = \json_encode(self::responseData($stored_variant_preview)['content'], JSON_THROW_ON_ERROR);
    self::assertStringContainsString('Published selected chrome', $stored_variant_content);
    self::assertStringNotContainsString('Draft page chrome', $stored_variant_content);
    self::assertStringNotContainsString('Stored component heading', $stored_variant_content);
    self::assertStringNotContainsString('canvas--page-content-marker-placeholder', $stored_variant_content);
    self::assertNotContains(AutoSaveManager::CACHE_TAG, $stored_variant_preview->getCacheableMetadata()->getCacheTags());

    // A page variant has no canonical URL, so its frontend entry URI is the
    // site root. Detached preview routing must not inherit the front page's
    // format requirement.
    $this->config('system.site')
      ->set('page.front', '/canvas-headless-test/html-only')
      ->save();
    $front_page_preview = $this->renderContentPath(
      '/',
      [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => $selected_id],
    );
    $front_page_preview_data = self::responseData($front_page_preview);
    self::assertSame(200, $front_page_preview->getStatusCode());
    self::assertSame('canvas_headless.content', $front_page_preview_data['route']['name']);
    self::assertSame('/', $front_page_preview_data['route']['requestUri']);
    self::assertTrue($front_page_preview_data['route']['managedByCanvas']);
    self::assertStringContainsString(
      'Draft page chrome',
      \json_encode($front_page_preview_data['content'], JSON_THROW_ON_ERROR),
    );

    $empty_page = Page::create([
      'title' => 'Empty page',
      'owner' => $this->editor->id(),
      'status' => TRUE,
      'components' => [],
    ]);
    self::assertEntityIsValid($empty_page);
    $empty_page->save();
    $empty_preview = $this->renderPage($empty_page);
    $empty_preview_content = \json_encode(
      self::responseData($empty_preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    $before = \strpos($empty_preview_content, 'Before page content');
    $content_region = \strpos($empty_preview_content, 'canvas-preview-content-region');
    $after = \strpos($empty_preview_content, 'After page content');
    self::assertNotFalse($before);
    self::assertNotFalse($content_region);
    self::assertNotFalse($after);
    self::assertTrue($before < $content_region);
    self::assertTrue($content_region < $after);

    $preview = $this->renderPage($page);
    $preview_content = \json_encode(self::responseData($preview)['content'], JSON_THROW_ON_ERROR);
    self::assertStringContainsString('Draft page chrome', $preview_content);
    self::assertStringNotContainsString('Before page content', $preview_content);
    self::assertStringNotContainsString('Published selected chrome', $preview_content);
    self::assertStringContainsString('canvas-preview-content-region', $preview_content);
    self::assertContains(
      AutoSaveManager::CACHE_TAG,
      $preview->getCacheableMetadata()->getCacheTags(),
    );

    $stored = $this->renderContentPath('/page/' . $page->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    $stored_content = \json_encode(self::responseData($stored)['content'], JSON_THROW_ON_ERROR);
    self::assertStringContainsString('Before page content', $stored_content);
    self::assertStringNotContainsString('Draft page chrome', $stored_content);
    self::assertStringNotContainsString('canvas-preview-content-region', $stored_content);
    self::assertNotContains(AutoSaveManager::CACHE_TAG, $stored->getCacheableMetadata()->getCacheTags());

    // A content template's selection overrides the site default, including
    // an auto-saved template selection during a draft preview.
    $node = Node::create([
      'type' => 'article',
      'title' => 'Content template page variant',
      'uid' => $this->editor->id(),
      'status' => TRUE,
    ]);
    $node->save();
    $this->setCurrentAccount($this->editor);

    $response = $this->renderContentPath('/node/' . $node->id());
    $data = self::responseData($response);
    self::assertFalse($data['route']['managedByCanvas']);
    self::assertNull($data['content']);

    $template_variant = $this->createPageVariant(
      'content_template',
      'Published template chrome',
      'After published template content',
    );
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $template = ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => 'Published template content'],
        ],
      ],
      'page_variant' => $template_variant->id(),
      'status' => TRUE,
    ]);
    self::assertEntityIsValid($template);
    $template->save();

    $response = $this->renderContentPath('/node/' . $node->id());
    $content = \json_encode(
      self::responseData($response)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Published template chrome', $content);
    self::assertStringContainsString('Published template content', $content);
    self::assertStringNotContainsString('Before page content', $content);

    $template_draft = clone $template;
    $template_draft->set('page_variant', $selected_id);
    $template_draft_tree = $template_draft->getComponentTree()->getValue();
    $template_draft_tree[0]['inputs']['heading'] = 'Draft template content';
    $template_draft->setComponentTree($template_draft_tree);
    $this->container->get(AutoSaveManager::class)->saveEntity($template_draft);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    $preview = $this->renderContentPath('/node/' . $node->id());
    $preview_content = \json_encode(
      self::responseData($preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Draft page chrome', $preview_content);
    self::assertStringContainsString('Draft template content', $preview_content);
    self::assertStringNotContainsString('Published template chrome', $preview_content);
    self::assertStringNotContainsString('Published template content', $preview_content);
  }

  /**
   * Tests that routed content renders after a page variant without a marker.
   *
   * @see \Drupal\canvas\Plugin\DisplayVariant\CanvasPageVariant::appendMissedMainContent()
   */
  public function testPageVariantWithoutMarkerResponse(): void {
    $logger = new TestLogger();
    $this->container->get(LoggerChannelFactoryInterface::class)
      ->get('canvas')
      ->addLogger($logger);
    $variant = $this->createPageVariant(
      'no_marker',
      'Before page content',
      'After page content',
    );
    // Remove the marker through raw config storage: a validated save, and the
    // config schema check in tests, would reject it.
    $config_storage = $this->container->get(StorageCacheInterface::class);
    $raw = $config_storage->read('canvas.page_variant.no_marker');
    self::assertIsArray($raw);
    $raw['component_tree'] = \array_filter(
      $raw['component_tree'],
      static fn (array $item): bool => $item['component_id'] !== Marker::PAGE_CONTENT_COMPONENT_ID,
    );
    $config_storage->write('canvas.page_variant.no_marker', $raw);
    $this->container->get(ConfigFactoryInterface::class)->reset('canvas.page_variant.no_marker');
    $this->container->get(EntityTypeManagerInterface::class)->getStorage(PageVariant::ENTITY_TYPE_ID)->resetCache();
    $this->config('canvas.settings')
      ->set(PageVariant::DEFAULT_SETTING, $variant->id())
      ->save();

    $page = $this->createPage();
    $this->setCurrentAccount($this->editor);
    $response = $this->renderContentPath(
      '/page/' . $page->id(),
      capabilities: 'json-render',
    );
    $data = self::responseData($response);
    self::assertTrue($data['route']['managedByCanvas']);
    $components = \array_filter(
      $data['content']['elements'],
      static fn (array $element): bool => $element['type'] === self::COMPONENT_ID,
    );
    self::assertSame(
      ['Before page content', 'After page content', 'Stored component heading'],
      \array_values(\array_map(static fn (array $element): string => $element['props']['heading'], $components)),
    );
    self::assertTrue($logger->hasRecordThatPasses(
      static fn (array $record): bool => ($record['context']['%variant'] ?? NULL) === 'no_marker',
      RfcLogLevel::WARNING,
    ));

    // In preview, the appended content keeps its content region wrapper, so
    // SDK renderers still find the editable region.
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $preview_content = \json_encode(
      self::responseData($this->renderPage($page))['content'],
      JSON_THROW_ON_ERROR,
    );
    $after = \strpos($preview_content, 'After page content');
    $content_region = \strpos($preview_content, 'canvas-preview-content-region');
    $page_content = \strpos($preview_content, 'Stored component heading');
    self::assertNotFalse($after);
    self::assertNotFalse($content_region);
    self::assertNotFalse($page_content);
    self::assertTrue($after < $content_region);
    self::assertTrue($content_region < $page_content);
  }

  /**
   * Tests that headless ignores a theme-backed page variant.
   */
  public function testThemePageVariantResponse(): void {
    $this->config('system.theme')->set('default', 'stark')->save();
    $this->container->get(ModuleInstallerInterface::class)
      ->install(['canvas_page_template_component']);

    $theme_template = Component::load('theme_page_template.stark');
    self::assertInstanceOf(Component::class, $theme_template);
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);

    $template_uuid = $this->container->get('uuid')->generate();
    $variant = PageVariant::create([
      'id' => 'theme_stark',
      'label' => 'Stark theme',
      'component_tree' => [
        [
          'uuid' => $template_uuid,
          'component_id' => $theme_template->id(),
          'component_version' => $theme_template->getActiveVersion(),
          'inputs' => [],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'parent_uuid' => $template_uuid,
          'slot' => 'header',
          'inputs' => ['heading' => 'Theme header'],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $marker->id(),
          'component_version' => $marker->getActiveVersion(),
          'parent_uuid' => $template_uuid,
          'slot' => 'content',
          'inputs' => [],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'parent_uuid' => $template_uuid,
          'slot' => 'footer',
          'inputs' => ['heading' => 'Theme footer'],
        ],
      ],
    ]);
    self::assertEntityIsValid($variant);
    $variant->save();
    $this->config('canvas.settings')
      ->set(PageVariant::DEFAULT_SETTING, $variant->id())
      ->save();

    $this->setCurrentAccount($this->editor);
    $response = $this->renderPage($this->createPage());
    $data = self::responseData($response);
    $content = \json_encode($data['content'], JSON_THROW_ON_ERROR);
    self::assertTrue($data['route']['managedByCanvas']);
    self::assertSame('js-canvas-headless-test', $data['content']['element']);
    self::assertStringContainsString('Stored component heading', $content);
    self::assertStringNotContainsString('Theme header', $content);
    self::assertStringNotContainsString('Theme footer', $content);
    self::assertContains(
      'config:canvas.page_variant.theme_stark',
      $response->getCacheableMetadata()->getCacheTags(),
    );
    self::assertContains(
      'config:canvas.settings',
      $response->getCacheableMetadata()->getCacheTags(),
    );

    $node = Node::create([
      'type' => 'article',
      'title' => 'Drupal-owned main content',
      'uid' => $this->editor->id(),
      'status' => TRUE,
    ]);
    $node->save();
    $response = $this->renderContentPath('/node/' . $node->id());
    $data = self::responseData($response);
    self::assertNull($data['content']);
    self::assertFalse($data['route']['managedByCanvas']);
    self::assertNotContains(
      'config:canvas.page_variant.theme_stark',
      $response->getCacheableMetadata()->getCacheTags(),
    );
    self::assertContains(
      'config:canvas.settings',
      $response->getCacheableMetadata()->getCacheTags(),
    );

    // Compatibility is based on the valid auto-saved variant during preview,
    // rather than on the published variant that contains the theme template.
    $draft_source = $this->createPageVariant(
      'headless_draft_source',
      'Draft headless chrome',
      'After draft headless content',
    );
    $draft = clone $variant;
    $draft->setComponentTree($draft_source->getComponentTree()->getValue());
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    $preview = $this->renderPage($this->createPage());
    $preview_data = self::responseData($preview);
    $preview_content = \json_encode(
      $preview_data['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertTrue($preview_data['route']['managedByCanvas']);
    self::assertStringContainsString('Draft headless chrome', $preview_content);
    self::assertStringContainsString('Stored component heading', $preview_content);
    self::assertStringNotContainsString('Theme header', $preview_content);
  }

  /**
   * Tests rendering one external component with its resolved defaults.
   */
  public function testExternalComponentPreview(): void {
    $page = $this->createPage();
    $page_uri = '/page/' . $page->id() . '?' . http_build_query([
      CanvasContentApiRequest::COMPONENT_PREVIEW_QUERY => 'route-owned-value',
    ]);
    $component_preview_context = [
      CanvasContentApiRequest::COMPONENT_PREVIEW_QUERY => self::COMPONENT_ID,
      // Component previews attached to a page variant carry that editor's
      // context too. The requested component must still win.
      CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => 'must_not_win',
    ];

    // The API selector is inert outside an authenticated headless preview.
    $this->setCurrentAccount($this->editor);
    $stored_content = \json_encode(
      self::responseData($this->renderContentPath($page_uri, $component_preview_context))['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Stored component heading', $stored_content);

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    // A route-owned componentId query parameter must not select a preview.
    $route_content = \json_encode(
      self::responseData($this->renderContentPath($page_uri))['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Stored component heading', $route_content);

    $response = $this->renderContentPath($page_uri, $component_preview_context);
    $data = self::responseData($response);
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);

    self::assertSame('js-canvas-headless-test', $data['content']['element']);
    self::assertSame('Example heading', $data['content']['props']['heading']);
    self::assertSame($component->uuid(), $data['content']['props']['canvasUuid']);
    self::assertTrue($data['route']['managedByCanvas']);
    self::assertSame($page_uri, $data['route']['requestUri']);
    self::assertContains(
      'config:canvas.component.' . self::COMPONENT_ID,
      $response->getCacheableMetadata()->getCacheTags(),
    );
    self::assertContains(
      'url.query_args:' . CanvasContentApiRequest::API_QUERY_PARAMETERS_KEY,
      $response->getCacheableMetadata()->getCacheContexts(),
    );

    // External component defaults come from saved metadata in either mode.
    $stored_response = $this->renderContentPath($page_uri, $component_preview_context + [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    self::assertSame($data['content'], self::responseData($stored_response)['content']);
    self::assertNotContains(AutoSaveManager::CACHE_TAG, $stored_response->getCacheableMetadata()->getCacheTags());
  }

  /**
   * Tests rendering a pattern from its auto-save or its saved tree.
   */
  public function testPatternPreview(): void {
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $tree = static fn (string $heading): array => [
      [
        'uuid' => '5f3c1d0e-7a2b-4c8d-9e6f-1a2b3c4d5e6f',
        'component_id' => $component->id(),
        'component_version' => $component->getActiveVersion(),
        'inputs' => ['heading' => $heading],
      ],
    ];
    $pattern = Pattern::create([
      'id' => 'cards',
      'label' => 'Cards',
      'component_tree' => $tree('Saved pattern heading'),
    ]);
    self::assertEntityIsValid($pattern);
    $pattern->save();
    $draft = Pattern::load('cards');
    self::assertInstanceOf(Pattern::class, $draft);
    $draft->set('component_tree', $tree('Draft pattern heading'));
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $page_uri = '/page/' . $this->createPage()->id();
    $pattern_preview_context = [
      CanvasContentApiRequest::PATTERN_PREVIEW_QUERY => 'cards',
    ];

    // The selector is inert outside an authenticated headless preview.
    $this->setCurrentAccount($this->editor);
    $inert_content = \json_encode(
      self::responseData($this->renderContentPath($page_uri, $pattern_preview_context))['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringNotContainsString('pattern heading', $inert_content);

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    foreach ([
      // The pattern editor renders the auto-save.
      [$pattern_preview_context, 'Draft pattern heading', TRUE],
      // Library previews render the saved pattern, which inserting it copies.
      [
        $pattern_preview_context + [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true'],
        'Saved pattern heading',
        FALSE,
      ],
    ] as [$preview_context, $heading, $uses_auto_save]) {
      $response = $this->renderContentPath($page_uri, $preview_context);
      $data = self::responseData($response);
      self::assertSame('js-canvas-headless-test', $data['content']['element']);
      self::assertSame($heading, $data['content']['props']['heading']);
      self::assertSame('5f3c1d0e-7a2b-4c8d-9e6f-1a2b3c4d5e6f', $data['content']['props']['canvasUuid']);
      self::assertTrue($data['route']['managedByCanvas']);
      $cacheability = $response->getCacheableMetadata();
      self::assertContains('config:canvas.pattern.cards', $cacheability->getCacheTags());
      self::assertSame($uses_auto_save, \in_array(AutoSaveManager::CACHE_TAG, $cacheability->getCacheTags(), TRUE));
      self::assertContains(
        'url.query_args:' . CanvasContentApiRequest::API_QUERY_PARAMETERS_KEY,
        $cacheability->getCacheContexts(),
      );
    }

    $this->expectException(NotFoundHttpException::class);
    $this->expectExceptionMessage('The pattern does not exist.');
    $this->renderContentPath($page_uri, [
      CanvasContentApiRequest::PATTERN_PREVIEW_QUERY => 'missing',
    ]);
  }

  /**
   * Tests that pattern previews render upgraded component instances.
   *
   * Inserting a pattern copies its component instances updated to the active
   * component versions, so its previews must render the same inputs, without
   * changing the stored pattern, its auto-save, or a language override.
   * Patterns do not support translations, but their config may still have a
   * language override, which the default-language preview must not touch.
   *
   * @see \Drupal\canvas\Controller\ApiConfigControllers::normalize()
   * @see \Drupal\canvas\Entity\StagedLanguageConfigOverride
   */
  #[DataProvider('providerPatternPreviewLanguageOverride')]
  public function testPatternPreviewRendersUpgradedComponentInstances(bool $with_language_override): void {
    $tags_component = JavaScriptComponent::create([
      'machineName' => 'canvas_headless_tags',
      'name' => 'Canvas Headless tags',
      'status' => TRUE,
      'type' => 'external',
      'props' => [
        'tags' => [
          'type' => 'array',
          'title' => 'Tags',
          'items' => ['type' => 'string'],
          'maxItems' => 3,
          'examples' => [['Alpha', 'Beta', 'Gamma']],
        ],
      ],
      'required' => [],
      'slots' => [],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($tags_component);
    $tags_component->save();
    $component = Component::load('js.canvas_headless_tags');
    self::assertInstanceOf(Component::class, $component);
    $original_version = $component->getActiveVersion();
    $tree = static fn (array $tags): array => [
      [
        'uuid' => '6a1f0c2e-8b3d-4e5f-9a7b-2c4d6e8f0a1b',
        'component_id' => 'js.canvas_headless_tags',
        'component_version' => $original_version,
        'inputs' => ['tags' => $tags],
      ],
    ];
    $pattern = Pattern::create([
      'id' => 'tags',
      'label' => 'Tags',
      'component_tree' => $tree(['Alpha', 'Beta', 'Gamma']),
    ]);
    self::assertEntityIsValid($pattern);
    $pattern->save();
    $draft = Pattern::load('tags');
    self::assertInstanceOf(Pattern::class, $draft);
    $draft->set('component_tree', $tree(['Delta', 'Epsilon', 'Zeta']));
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    $auto_save_manager->saveEntity($draft);
    $stored_tree = Pattern::load('tags')?->get('component_tree');
    $stored_auto_save = $auto_save_manager->getAutoSaveEntity($draft)->entity;
    self::assertInstanceOf(Pattern::class, $stored_auto_save);
    $stored_auto_save_tree = $stored_auto_save->get('component_tree');

    // Tightening maxItems is a compatible change: instances are truncated.
    $props = $tags_component->getProps();
    self::assertIsArray($props);
    $props['tags']['maxItems'] = 2;
    $props['tags']['examples'] = [['Alpha', 'Beta']];
    $tags_component->setProps($props)->save();
    $component = Component::load('js.canvas_headless_tags');
    self::assertInstanceOf(Component::class, $component);
    self::assertNotSame($original_version, $component->getActiveVersion());

    // Inserting the pattern copies the upgraded saved instances.
    $saved_tree = Pattern::load('tags')?->getComponentTree();
    self::assertNotNull($saved_tree);
    $this->container->get(ComponentSourceManager::class)->updateComponentInstances($saved_tree);
    self::assertSameInputs(['tags' => ['Alpha', 'Beta']], $saved_tree->get(0)?->getInputs());

    $language_override = NULL;
    if ($with_language_override) {
      ConfigurableLanguage::createFromLangcode('fr')->save();
      $language_manager = $this->container->get(LanguageManagerInterface::class);
      self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
      $language_override = $language_manager->getLanguageConfigOverride('fr', 'canvas.pattern.tags');
      $language_override
        ->set('component_tree.6a1f0c2e-8b3d-4e5f-9a7b-2c4d6e8f0a1b.inputs.tags', ['Un', 'Deux', 'Trois'])
        ->save();
    }
    $stored_language_override = $language_override?->get();

    $page_uri = '/page/' . $this->createPage()->id();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    foreach ([
      // Library thumbnails render what inserting the pattern copies.
      [[CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true'], ['Alpha', 'Beta']],
      // The pattern editor renders its upgraded auto-save.
      [[], ['Delta', 'Epsilon']],
    ] as [$preview_context, $expected_tags]) {
      $response = $this->renderContentPath($page_uri, [
        CanvasContentApiRequest::PATTERN_PREVIEW_QUERY => 'tags',
      ] + $preview_context);
      $data = self::responseData($response);
      self::assertSame('js-canvas-headless-tags', $data['content']['element']);
      self::assertSame($expected_tags, $data['content']['props']['tags']);
      self::assertContains('config:canvas.component.js.canvas_headless_tags', $response->getCacheableMetadata()->getCacheTags());
    }

    // Previews never persist the upgrade.
    self::assertSame($stored_tree, Pattern::load('tags')?->get('component_tree'));
    $auto_save = $auto_save_manager->getAutoSaveEntity($draft)->entity;
    self::assertInstanceOf(Pattern::class, $auto_save);
    self::assertSame($stored_auto_save_tree, $auto_save->get('component_tree'));
    if ($with_language_override) {
      $language_manager = $this->container->get(LanguageManagerInterface::class);
      self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
      self::assertSame(
        $stored_language_override,
        $language_manager->getLanguageConfigOverride('fr', 'canvas.pattern.tags')->get(),
      );
    }
  }

  /**
   * Provides pattern preview cases without and with a language override.
   *
   * @return array<string, array{bool}>
   *   Whether the pattern config has a French language override.
   */
  public static function providerPatternPreviewLanguageOverride(): array {
    return [
      'no language override' => [FALSE],
      'French language override' => [TRUE],
    ];
  }

  /**
   * Tests SDC, block, and local JavaScript component rendering.
   */
  public function testCanvasContentResponseForOtherComponentTypes(): void {
    $this->config('system.site')
      ->set('name', 'Canvas Headless block test')
      ->set('slogan', 'Rendered by a block component')
      ->save();
    $this->generateComponentConfig();
    $local_component = JavaScriptComponent::create([
      'machineName' => 'canvas_headless_local_test',
      'name' => 'Canvas Headless local test',
      'status' => TRUE,
      'props' => [
        'heading' => [
          'type' => 'string',
          'title' => 'Heading',
          'examples' => ['Example heading'],
        ],
      ],
      'required' => [],
      'slots' => [],
      'js' => [
        'original' => 'console.log("Canvas Headless local test component")',
        'compiled' => 'console.log("Canvas Headless local test component")',
      ],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    self::assertEntityIsValid($local_component);
    $local_component->save();

    $page = Page::create([
      'title' => 'Other component types',
      'owner' => $this->editor->id(),
      'status' => TRUE,
      'components' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'inputs' => ['heading' => 'Rendered by an SDC'],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => 'sdc.canvas_test_sdc.crash',
          'inputs' => ['crash' => TRUE],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => 'block.system_branding_block',
          'inputs' => [
            'use_site_logo' => FALSE,
            'use_site_name' => TRUE,
            'use_site_slogan' => TRUE,
            'label_display' => '0',
            'label' => '',
          ],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => self::LOCAL_COMPONENT_ID,
          'inputs' => ['heading' => 'Rendered by a local JavaScript component'],
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    $this->setCurrentAccount($this->editor);

    $response = $this->renderPage($page);
    $content = \json_encode(self::responseData($response)['content'], JSON_THROW_ON_ERROR);

    self::assertSame(200, $response->getStatusCode());
    self::assertStringContainsString('Rendered by an SDC', $content);
    self::assertStringContainsString('Canvas Headless block test', $content);
    self::assertStringContainsString('Rendered by a block component', $content);
    self::assertStringContainsString('Rendered by a local JavaScript component', $content);
    self::assertStringContainsString('Oops, something went wrong!', $content);
    self::assertSame(3, \substr_count($content, '"element":"drupal-markup"'));
    self::assertSame(1, \substr_count($content, '"element":"js-canvas-headless-local-test"'));

    // Exclusion also reaches local JavaScript components nested in an explicit
    // page variant, rather than only choosing the variant's saved tree.
    $variant = $this->createPageVariant('local_components', 'Header', 'Footer');
    $local_component_config = Component::load(self::LOCAL_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $local_component_config);
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);
    $variant->setComponentTree([
      [
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => $local_component_config->id(),
        'component_version' => $local_component_config->getActiveVersion(),
        'inputs' => ['heading' => 'Rendered by a local JavaScript component'],
      ],
      [
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => $marker->id(),
        'component_version' => $marker->getActiveVersion(),
        'inputs' => [],
      ],
    ]);
    self::assertEntityIsValid($variant);
    $variant->save();
    $local_draft = clone $local_component;
    $local_draft->set('props', []);
    $this->container->get(AutoSaveManager::class)->saveEntity($local_draft);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    foreach (['false', 'true'] as $exclude_auto_save) {
      $response = $this->renderContentPath('/', [
        CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => 'local_components',
        CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => $exclude_auto_save,
      ]);
      $content = \json_encode(self::responseData($response)['content'], JSON_THROW_ON_ERROR);
      self::assertStringContainsString('"element":"js-canvas-headless-local-test"', $content);
      if ($exclude_auto_save === 'true') {
        self::assertStringContainsString('Rendered by a local JavaScript component', $content);
        self::assertNotContains(AutoSaveManager::CACHE_TAG, $response->getCacheableMetadata()->getCacheTags());
      }
      else {
        self::assertStringNotContainsString('Rendered by a local JavaScript component', $content);
        self::assertContains(AutoSaveManager::CACHE_TAG, $response->getCacheableMetadata()->getCacheTags());
      }
    }
  }

  /**
   * Tests the translations of the rendered code components' strings.
   */
  #[DataProvider('providerContentFormats')]
  public function testCodeComponentTranslations(?string $capabilities): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')
      ->set('url.prefixes', ['en' => '', 'fr' => 'fr'])
      ->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setSetting('locale_custom_strings_fr', [
      '' => [
        'Hello @name' => 'Bonjour @name',
        'Read more' => 'Lire la suite',
        "1 file\x03@count files" => "1 fichier\x03@count fichiers",
        'Not rendered' => 'Pas rendu',
        'Draft greeting' => 'Salut brouillon',
        'External greeting' => 'Salut externe',
      ],
    ]);
    $hook = "import { useTranslation } from 'drupal-canvas/react';";
    // The strings as the code editor and the Canvas CLI find them.
    $create = static fn (string $id, array $strings, array $imports = []) => JavaScriptComponent::create([
      'machineName' => $id,
      'name' => $id,
      'status' => TRUE,
      'props' => [],
      'required' => [],
      'slots' => [],
      'js' => ['original' => $hook, 'compiled' => $hook],
      'css' => ['original' => '', 'compiled' => ''],
      'translatableStrings' => $strings,
      'dataDependencies' => [],
      'dependencies' => ['enforced' => ['config' => $imports]],
    ]);
    $button = $create('canvas_headless_translated_button', [['source' => 'Read more']]);
    $button->save();
    $greeting = $create('canvas_headless_translated', [
      ['source' => '1 file', 'plural' => '@count files'],
      ['source' => 'Hello @name'],
    ], [$button->getConfigDependencyName()]);
    $greeting->save();
    $create('canvas_headless_not_rendered', [['source' => 'Not rendered']])->save();
    // The strings that the external application's build found.
    $external = JavaScriptComponent::load('canvas_headless_test');
    self::assertInstanceOf(JavaScriptComponent::class, $external);
    $external->set('translatableStrings', [['source' => 'External greeting']])->save();
    $page = Page::create([
      'title' => 'Translated components',
      'owner' => $this->editor->id(),
      'status' => TRUE,
      'components' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => 'js.canvas_headless_translated',
          'inputs' => [],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => self::COMPONENT_ID,
          'inputs' => ['heading' => 'External'],
        ],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    $this->setCurrentAccount($this->editor);

    // Only the rendered components and the components they import.
    $response = $this->renderContentPath('/fr/page/' . $page->id(), capabilities: $capabilities);
    self::assertEquals([
      'strings' => [
        '' => [
          'Hello @name' => 'Bonjour @name',
          "1 file\x03@count files" => "1 fichier\x03@count fichiers",
          'Read more' => 'Lire la suite',
          'External greeting' => 'Salut externe',
        ],
      ],
    ], self::responseData($response)['context']['translations']);
    $cacheability = $response->getCacheableMetadata();
    self::assertContains('languages:language_interface', $cacheability->getCacheContexts());
    self::assertContains('locale', $cacheability->getCacheTags());

    // Previews read the auto-saved versions that they render.
    $draft = clone $greeting;
    $draft->set('translatableStrings', [['source' => 'Draft greeting']]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    foreach (['false', 'true'] as $exclude_auto_save) {
      $strings = self::responseData($this->renderContentPath('/fr/page/' . $page->id(), [
        CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => $exclude_auto_save,
      ], $capabilities))['context']['translations']['strings'][''];
      self::assertSame($exclude_auto_save === 'false', isset($strings['Draft greeting']));
      self::assertSame($exclude_auto_save === 'true', isset($strings['Hello @name']));
      self::assertSame('Lire la suite', $strings['Read more']);
    }
    $this->setCurrentAccount($this->editor);

    // No translations: no key, as for Drupal-rendered pages.
    self::assertArrayNotHasKey('translations', self::responseData($this->renderContentPath('/page/' . $page->id(), capabilities: $capabilities))['context']);
    $page->set('components', [
      [
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => self::COMPONENT_ID,
        'inputs' => ['heading' => 'External'],
      ],
    ])->save();
    $external->set('translatableStrings', NULL)->save();
    self::assertArrayNotHasKey('translations', self::responseData($this->renderContentPath('/fr/page/' . $page->id(), capabilities: $capabilities))['context']);
  }

  /**
   * Provides legacy and json-render content response formats.
   */
  public static function providerContentFormats(): array {
    return [
      'legacy' => [NULL],
      'json-render' => ['json-render'],
    ];
  }

  /**
   * Tests routed content rendered by an enabled content template.
   */
  public function testCanvasContentTemplateResponse(): void {
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $node = Node::create([
      'type' => 'article',
      'title' => 'Template-backed content',
      'uid' => $this->editor->id(),
      'status' => TRUE,
    ]);
    $node->save();
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => 'Published template heading'],
        ],
      ],
      'status' => TRUE,
    ]);
    $template->save();
    ContentTemplate::create([
      'id' => 'node.article.teaser',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'teaser',
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => 'Teaser template heading'],
        ],
      ],
      'status' => TRUE,
    ])->save();
    $this->setCurrentAccount($this->editor);

    $response = $this->renderContentPath('/node/' . $node->id());
    $data = self::responseData($response);
    $content = \json_encode($data['content'], JSON_THROW_ON_ERROR);

    self::assertSame(200, $response->getStatusCode());
    self::assertSame('js-canvas-headless-test', $data['content']['element']);
    self::assertTrue($data['route']['managedByCanvas']);
    self::assertStringContainsString('Published template heading', $content);
    self::assertContains(
      'config:canvas.content_template.node.article.full',
      $response->getCacheableMetadata()->getCacheTags(),
    );

    $template->disable()->save();
    $without_canvas_content = $this->renderContentPath('/node/' . $node->id());
    $without_canvas_content_data = self::responseData($without_canvas_content);
    self::assertSame(200, $without_canvas_content->getStatusCode());
    self::assertNull($without_canvas_content_data['content']);
    self::assertFalse($without_canvas_content_data['route']['managedByCanvas']);
    self::assertSame('Template-backed content', $without_canvas_content_data['head']['title']);
    self::assertSame(
      '/node/' . $node->id(),
      $without_canvas_content_data['route']['requestUri'],
    );
    self::assertContains(
      'config:canvas.content_template.node.article.full',
      $without_canvas_content->getCacheableMetadata()->getCacheTags(),
    );

    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $page_variant = $this->createPageVariant(
      'teaser_default',
      'Page chrome must not wrap teasers',
      'After page content',
    );
    $this->config('canvas.settings')
      ->set(PageVariant::DEFAULT_SETTING, $page_variant->id())
      ->save();
    $teaser_preview = $this->renderContentPath(
      '/node/' . $node->id(),
      ['viewMode' => 'teaser'],
    );
    $teaser_preview_content = \json_encode(
      self::responseData($teaser_preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertStringContainsString('Teaser template heading', $teaser_preview_content);
    self::assertStringNotContainsString('Page chrome must not wrap teasers', $teaser_preview_content);
    self::assertContains(
      'url.query_args:' . CanvasContentApiRequest::API_QUERY_PARAMETERS_KEY,
      $teaser_preview->getCacheableMetadata()->getCacheContexts(),
    );
    $this->config('canvas.settings')
      ->set(PageVariant::DEFAULT_SETTING, NULL)
      ->save();
    $stored_preview = $this->renderContentPath('/node/' . $node->id());
    $stored_preview_content = \json_encode(
      self::responseData($stored_preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertSame(200, $stored_preview->getStatusCode());
    self::assertStringContainsString('Published template heading', $stored_preview_content);
    self::assertContains(
      AutoSaveManager::CACHE_TAG,
      $stored_preview->getCacheableMetadata()->getCacheTags(),
    );

    $draft = clone $template;
    $draft_tree = $draft->getComponentTree()->getValue();
    $draft_tree[0]['inputs']['heading'] = 'Draft template heading';
    $draft->setComponentTree($draft_tree);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);

    $preview = $this->renderContentPath('/node/' . $node->id());
    $preview_content = \json_encode(
      self::responseData($preview)['content'],
      JSON_THROW_ON_ERROR,
    );
    self::assertSame(200, $preview->getStatusCode());
    self::assertStringContainsString('Draft template heading', $preview_content);
    self::assertStringNotContainsString('Published template heading', $preview_content);
    self::assertContains(
      AutoSaveManager::CACHE_TAG,
      $preview->getCacheableMetadata()->getCacheTags(),
    );

    $stored = $this->renderContentPath('/node/' . $node->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    self::assertNull(self::responseData($stored)['content']);
    $template->enable()->save();
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $stored = $this->renderContentPath('/node/' . $node->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    $stored_content = \json_encode(self::responseData($stored)['content'], JSON_THROW_ON_ERROR);
    self::assertStringContainsString('Published template heading', $stored_content);
    self::assertStringNotContainsString('Draft template heading', $stored_content);
    self::assertNotContains(AutoSaveManager::CACHE_TAG, $stored->getCacheableMetadata()->getCacheTags());

    $draft->setComponentTree([]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $empty_preview = $this->renderContentPath('/node/' . $node->id());
    $empty_preview_data = self::responseData($empty_preview);
    self::assertSame(200, $empty_preview->getStatusCode());
    self::assertNull($empty_preview_data['content']);
    self::assertTrue($empty_preview_data['route']['managedByCanvas']);
  }

  /**
   * Tests exact revisions of different entity types through the content API.
   */
  public function testEntityRevisions(): void {
    /** @var \Drupal\user\UserInterface $editor */
    $editor = $this->createUser(['access content', 'view all revisions']);
    $this->setCurrentAccount($editor);
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [[
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => $component->id(),
        'component_version' => $component->getActiveVersion(),
        'inputs' => ['heading' => ['sourceType' => 'entity-field', 'expression' => 'ℹ︎␜entity:node:article␝title␞␟value']],
      ],
      ],
      'status' => TRUE,
    ])->save();
    $node = Node::create(['type' => 'article', 'title' => 'First revision', 'uid' => $editor->id(), 'status' => TRUE]);
    $node->save();
    $first_revision = $node->getRevisionId();
    $node->setNewRevision(TRUE);
    $node->setTitle('Current revision');
    $node->save();

    $template_draft = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template_draft);
    $template_draft->setComponentTree([]);
    $this->container->get(AutoSaveManager::class)->saveEntity($template_draft);
    $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID)->resetCache();

    // An unrelated Canvas auto-save must not replace either selected source.
    $auto_save = clone $node;
    $auto_save->setTitle('Canvas auto-save');
    $this->container->get(AutoSaveManager::class)->saveEntity($auto_save);
    $this->setCurrentAccount($this->createTokenAccount(TRUE, $editor));
    $response = $this->renderContentPath('/node/' . $node->id() . '/revisions/' . $first_revision . '/view', [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'false']);
    $data = self::responseData($response);
    self::assertStringContainsString('First revision', \json_encode($data['content'], JSON_THROW_ON_ERROR));
    self::assertSame('First revision', $data['head']['title']);
    self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());

    /** @var \Drupal\user\UserInterface $reader */
    $reader = $this->createUser(['access content']);
    $this->setCurrentAccount($this->createTokenAccount(TRUE, $reader));
    try {
      $this->renderContentPath('/node/' . $node->id() . '/revisions/' . $first_revision . '/view');
      self::fail('Viewing a revision requires revision permissions.');
    }
    catch (CacheableAccessDeniedHttpException) {
    }

    // Latest moderated drafts add a form with an array of theme suggestions.
    $this->enableModules(['workflows', 'content_moderation']);
    $this->installEntitySchema('content_moderation_state');
    $this->addEntityTypeAndBundleToWorkflow($this->createEditorialWorkflow(), 'node', 'article');
    $this->container->get(RouteBuilderInterface::class)->rebuild();
    /** @var \Drupal\user\UserInterface $moderator */
    $moderator = $this->createUser([
      'access content',
      'view all revisions',
      'view latest version',
      'view any unpublished content',
      'use editorial transition publish',
    ]);
    $this->setCurrentAccount($moderator);
    $moderated_node = Node::create([
      'type' => 'article',
      'title' => 'Published moderated content',
      'uid' => $moderator->id(),
      'moderation_state' => 'published',
    ]);
    $moderated_node->save();
    $moderated_node->setNewRevision(TRUE);
    $moderated_node->setTitle('Latest moderated draft');
    $moderated_node->set('moderation_state', 'draft');
    $moderated_node->save();
    $moderator_token = $this->createTokenAccount(TRUE, $moderator);
    $this->setCurrentAccount($moderator_token);
    self::assertFalse($moderator_token->hasPermission('use editorial transition publish'));
    foreach ([
      '/node/' . $moderated_node->id() . '/latest',
      '/node/' . $moderated_node->id() . '/revisions/' . $moderated_node->getRevisionId() . '/view',
    ] as $path) {
      $response = $this->renderContentPath($path);
      $data = self::responseData($response);
      self::assertSame(200, $response->getStatusCode());
      self::assertTrue($data['route']['managedByCanvas']);
      self::assertSame('Latest moderated draft', $data['head']['title']);
      self::assertStringContainsString('Latest moderated draft', \json_encode($data['content'], JSON_THROW_ON_ERROR));
      self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
    }
    $response = $this->renderContentPath('/node/' . $moderated_node->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    $data = self::responseData($response);
    self::assertSame('Published moderated content', $data['head']['title']);
    self::assertStringContainsString('Published moderated content', \json_encode($data['content'], JSON_THROW_ON_ERROR));
    self::assertStringNotContainsString('Latest moderated draft', \json_encode($data['content'], JSON_THROW_ON_ERROR));

    // A second entity type exercises core's generic revision route provider.
    $this->enableModules(['taxonomy', 'canvas_headless_test']);
    $this->installEntitySchema('taxonomy_term');
    $this->installConfig(['taxonomy']);
    Vocabulary::create(['vid' => 'topics', 'name' => 'Topics'])->save();
    $this->container->get(RouteBuilderInterface::class)->rebuild();
    /** @var \Drupal\user\UserInterface $term_editor */
    $term_editor = $this->createUser(['access content', 'view term revisions in topics']);
    $this->setCurrentAccount($term_editor);
    ContentTemplate::create([
      'id' => 'taxonomy_term.topics.full',
      'content_entity_type_id' => 'taxonomy_term',
      'content_entity_type_bundle' => 'topics',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [[
        'uuid' => $this->container->get('uuid')->generate(),
        'component_id' => $component->id(),
        'component_version' => $component->getActiveVersion(),
        'inputs' => ['heading' => ['sourceType' => 'entity-field', 'expression' => 'ℹ︎␜entity:taxonomy_term:topics␝name␞␟value']],
      ],
      ],
      'status' => TRUE,
    ])->save();
    $term = Term::create(['vid' => 'topics', 'name' => 'Unpublished term revision', 'status' => FALSE]);
    $term->save();
    $term_revision = $term->getRevisionId();
    $term->setNewRevision(TRUE);
    $term->setName('Current term');
    $term->setPublished()->save();
    $term_auto_save = clone $term;
    $term_auto_save->setName('Canvas term auto-save');
    $this->container->get(AutoSaveManager::class)->saveEntity($term_auto_save);
    $term_token = $this->createTokenAccount(TRUE, $term_editor);
    $this->setCurrentAccount($term_token);
    self::assertTrue($term_token->hasPermission('view term revisions in topics'));
    self::assertFalse($term_token->hasPermission('administer taxonomy'));
    $path = '/taxonomy/term/' . $term->id() . '/revision/' . $term_revision . '/view';
    $response = $this->renderContentPath($path);
    $data = self::responseData($response);
    self::assertTrue($data['route']['managedByCanvas']);
    self::assertSame('Unpublished term revision', $data['head']['title']);
    self::assertStringContainsString('Unpublished term revision', \json_encode($data['content'], JSON_THROW_ON_ERROR));
    self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
    $this->setCurrentAccount($this->createTokenAccount(TRUE, $reader));
    try {
      $this->renderContentPath('/taxonomy/term/' . $term->id() . '/revision/' . $term_revision . '/view');
      self::fail('Revision permissions are required for non-node entities too.');
    }
    catch (CacheableAccessDeniedHttpException) {
    }
  }

  /**
   * Tests private unsaved form previews with language and Metatag support.
   */
  #[DataProvider('entityPreviewLanguages')]
  public function testEntityPreviews(bool $multilingual, bool $metatag): void {
    if ($metatag) {
      $this->enableModules(['token', 'metatag']);
      $this->installConfig(['metatag']);
      $this->config('system.site')->set('name', 'Preview site')->save();
    }
    if ($multilingual) {
      ConfigurableLanguage::createFromLangcode('fr')->save();
      $this->config('language.negotiation')
        ->set('url.prefixes', ['en' => '', 'fr' => 'fr'])
        ->save();
      $this->container->get('kernel')->rebuildContainer();
    }
    /** @var \Drupal\user\UserInterface $editor */
    $editor = $this->createUser(['access content', 'create article content', 'edit any article content', 'view all revisions']);
    $this->setCurrentAccount($editor);
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    foreach (['full', 'teaser'] as $view_mode) {
      ContentTemplate::create([
        'id' => 'node.article.' . $view_mode,
        'content_entity_type_id' => 'node',
        'content_entity_type_bundle' => 'article',
        'content_entity_type_view_mode' => $view_mode,
        'component_tree' => [[
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => ['sourceType' => 'entity-field', 'expression' => 'ℹ︎␜entity:node:article␝title␞␟value']],
        ],
        ],
        'status' => TRUE,
      ])->save();
    }
    $node = Node::create(['type' => 'article', 'title' => 'First revision', 'uid' => $editor->id(), 'status' => TRUE]);
    $node->save();

    $template_draft = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template_draft);
    $template_draft->setComponentTree([]);
    $this->container->get(AutoSaveManager::class)->saveEntity($template_draft);
    $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID)->resetCache();

    // An unrelated Canvas auto-save must not replace either selected source.
    $auto_save = clone $node;
    $auto_save->setTitle('Canvas auto-save');
    $this->container->get(AutoSaveManager::class)->saveEntity($auto_save);
    $node->setTitle('Unsaved form title');
    $node->setUnpublished();
    $form = $this->container->get(EntityTypeManagerInterface::class)->getFormObject('node', 'default')->setEntity($node);
    $this->container->get(PrivateTempStoreFactory::class)->get('node_preview')->set((string) $node->uuid(), (new FormState())->setFormObject($form));
    $account = $this->createTokenAccount(TRUE, $editor);
    $this->setCurrentAccount($account);
    self::assertFalse($account->hasPermission('edit any article content'));
    foreach (['full', 'teaser'] as $view_mode) {
      $response = $this->renderContentPath('/node/preview/' . $node->uuid() . '/' . $view_mode, [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'false']);
      $data = self::responseData($response);
      self::assertTrue($data['route']['managedByCanvas']);
      self::assertStringContainsString('Unsaved form title', \json_encode($data['content'], JSON_THROW_ON_ERROR));
      self::assertSame($metatag ? 'Unsaved form title | Preview site' : 'Unsaved form title', $data['head']['title']);
      self::assertSame($multilingual ? ['en', 'fr'] : [], array_column($data['route']['translations'], 'langcode'));
      self::assertSame($multilingual ? ['/node/' . $node->id(), '/fr/node/' . $node->id()] : [], array_column($data['route']['translations'], 'url'));
      self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
      self::assertSame($account, $this->container->get(AccountProxyInterface::class)->getAccount());
    }
    $this->setCurrentAccount($editor);
    $new_node = Node::create(['type' => 'article', 'title' => 'New unsaved node', 'uid' => $editor->id()]);
    self::assertNull($new_node->id());
    $form = $this->container->get(EntityTypeManagerInterface::class)->getFormObject('node', 'default')->setEntity($new_node);
    $this->container->get(PrivateTempStoreFactory::class)->get('node_preview')->set((string) $new_node->uuid(), (new FormState())->setFormObject($form));
    $this->setCurrentAccount($account);
    foreach ($multilingual ? ['en' => '', 'fr' => '/fr'] : ['en' => ''] as $langcode => $prefix) {
      $response = $this->renderContentPath($prefix . '/node/preview/' . $new_node->uuid() . '/full');
      self::assertSame(200, $response->getStatusCode());
      $data = self::responseData($response);
      self::assertTrue($data['route']['managedByCanvas']);
      self::assertStringContainsString('New unsaved node', \json_encode($data['content'], JSON_THROW_ON_ERROR));
      self::assertSame(['title' => 'New unsaved node'], $data['head']);
      self::assertSame('New unsaved node', $data['context']['page']['pageTitle']);
      self::assertSame($new_node->uuid(), $data['context']['page']['mainEntity']['uuid']);
      self::assertSame([], $data['context']['page']['mainEntity']['translations']);
      self::assertSame($langcode, $data['route']['negotiatedLanguage']);
      self::assertSame([], $data['route']['translations']);
      self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
    }

    // A page variant alone does not make Drupal-rendered entity content
    // available through the Canvas content API.
    $template = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    $template->delete();
    $this->createPageVariant('headless', 'Before page content', 'After page content');
    $this->config('canvas.settings')->set('default_page_variant', 'headless')->save();
    $response = $this->renderContentPath('/node/preview/' . $node->uuid() . '/full');
    $data = self::responseData($response);
    self::assertNull($data['content']);
    self::assertFalse($data['route']['managedByCanvas']);
    self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());

    // Owning a private preview does not grant create/update access.
    /** @var \Drupal\user\UserInterface $reader */
    $reader = $this->createUser(['access content']);
    $this->setCurrentAccount($reader);
    foreach ([$node, $new_node] as $denied_node) {
      $form = $this->container->get(EntityTypeManagerInterface::class)->getFormObject('node', 'default')->setEntity($denied_node);
      $this->container->get(PrivateTempStoreFactory::class)->get('node_preview')->set((string) $denied_node->uuid(), (new FormState())->setFormObject($form));
    }
    $reader_token = $this->createTokenAccount(TRUE, $reader);
    $this->setCurrentAccount($reader_token);
    self::assertFalse($reader_token->hasPermission('view all revisions'));
    self::assertFalse($reader_token->hasPermission('view article revisions'));
    self::assertFalse($reader_token->hasPermission('administer nodes'));
    foreach ([
      '/node/preview/' . $node->uuid() . '/full',
      '/node/preview/' . $new_node->uuid() . '/full',
    ] as $denied_path) {
      try {
        $denied_response = $this->renderContentPath($denied_path);
        self::assertSame(403, $denied_response->getStatusCode(), $denied_path . ': ' . $denied_response->getContent());
      }
      catch (CacheableAccessDeniedHttpException) {
        self::assertSame($reader_token, $this->container->get(AccountProxyInterface::class)->getAccount());
      }
    }

    // A different editor cannot read another user's private form preview.
    $this->setCurrentAccount($this->createTokenAccount(TRUE));
    $this->expectException(ParamNotConvertedException::class);
    $this->renderContentPath('/node/preview/' . $new_node->uuid() . '/full');
  }

  /**
   * Provides preview configurations with optional languages and Metatag.
   */
  public static function entityPreviewLanguages(): iterable {
    yield 'monolingual' => [FALSE, FALSE];
    yield 'multilingual' => [TRUE, FALSE];
    yield 'monolingual with Metatag' => [FALSE, TRUE];
    yield 'multilingual with Metatag' => [TRUE, TRUE];
  }

  /**
   * Tests inbound aliases while retaining the requested frontend URI.
   */
  public function testCanvasContentAlias(): void {
    $page = $this->createPage();
    PathAlias::create([
      'path' => '/page/' . $page->id(),
      'alias' => '/about',
      'langcode' => 'en',
    ])->save();
    $this->setCurrentAccount($this->editor);

    $response = $this->renderContentPath('/about');
    $data = self::responseData($response);

    self::assertSame('/about', $data['route']['requestUri']);
    self::assertSame(['canvas_page' => (string) $page->id()], $data['route']['params']);
    self::assertContains('route_match', $response->getCacheableMetadata()->getCacheTags());
  }

  /**
   * Tests validation and rejection of non-content paths.
   */
  public function testCanvasContentPathValidation(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    $missing_path = $this->request(
      Request::create('/canvas/content-api'),
    );
    self::assertSame(400, $missing_path->getStatusCode());
    self::assertSame(
      'application/problem+json',
      $missing_path->headers->get('Content-Type'),
    );
    self::assertSame([
      'type' => 'about:blank',
      'title' => 'Bad Request',
      'status' => 400,
      'detail' => 'The requestUri query parameter must be a site-relative URI without a fragment.',
    ], self::decodeResponse($missing_path));

    $without_entity = $this->renderContentPath('/user/login');
    self::assertSame(200, $without_entity->getStatusCode());
    self::assertSame([
      'content' => NULL,
      'head' => ['title' => 'Log in'],
      'route' => [
        'name' => 'user.login',
        'requestUri' => '/user/login',
        'params' => [],
        'managedByCanvas' => FALSE,
        'entity' => NULL,
        'negotiatedLanguage' => 'en',
        'translations' => [],
      ],
      // Routes without a primary entity still carry page and site context.
      'context' => [
        'page' => [
          'pageTitle' => 'Log in',
          'breadcrumbs' => [],
          'mainEntity' => NULL,
        ],
        'site' => [
          'branding' => [
            'homeUrl' => '/user/login',
            'siteName' => '',
            'siteSlogan' => '',
          ],
          'baseUrl' => 'http://localhost',
          'themeAssets' => [
            'logo' => ['url' => 'http://localhost/core/themes/stark/logo.svg'],
            'favicon' => ['url' => 'http://localhost/core/misc/favicon.ico', 'mimeType' => 'image/vnd.microsoft.icon'],
          ],
          'langcode' => 'en',
        ],
      ],
    ], self::responseData($without_entity));

    $node = Node::create([
      'type' => 'article',
      'title' => 'Not rendered by Canvas',
      'uid' => $this->editor->id(),
      'status' => TRUE,
    ]);
    $node->save();
    $this->setCurrentAccount($this->editor);

    $without_canvas_content = $this->renderContentPath('/node/' . $node->id());
    $without_canvas_content_data = self::responseData($without_canvas_content);
    self::assertSame(200, $without_canvas_content->getStatusCode());
    self::assertNull($without_canvas_content_data['content']);
    self::assertFalse($without_canvas_content_data['route']['managedByCanvas']);
    self::assertSame('Not rendered by Canvas', $without_canvas_content_data['head']['title']);
    self::assertSame('entity.node.canonical', $without_canvas_content_data['route']['name']);
    self::assertSame(
      [
        'entityType' => 'node',
        'bundle' => 'article',
        'id' => (string) $node->id(),
        'uuid' => $node->uuid(),
        'langcode' => 'en',
      ],
      $without_canvas_content_data['route']['entity'],
    );
    self::assertContains(
      'config:content_template_list',
      $without_canvas_content->getCacheableMetadata()->getCacheTags(),
    );
    self::assertContains(
      'node:' . $node->id(),
      $without_canvas_content->getCacheableMetadata()->getCacheTags(),
    );
  }

  /**
   * Tests that Drupal's target route access is enforced before rendering.
   */
  public function testCanvasContentRouteAccess(): void {
    $page = $this->createPage();
    $page->set('status', FALSE)->save();
    $this->setCurrentAccount(new AnonymousUserSession());

    try {
      $this->renderPage($page);
      self::fail('An inaccessible routed entity must not render.');
    }
    catch (CacheableAccessDeniedHttpException $exception) {
      self::assertContains('user.permissions', $exception->getCacheContexts());
    }

    /** @var \Drupal\user\UserInterface $author */
    $author = $this->createUser(['access content', 'view own unpublished content']);
    $node = Node::create(['type' => 'article', 'title' => 'Private stored title', 'uid' => $author->id(), 'status' => FALSE]);
    $node->save();
    $this->setCurrentAccount($this->createTokenAccount(TRUE, $author));
    $result = $this->renderContentPath('/node/' . $node->id(), [CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true']);
    self::assertSame('Private stored title', self::responseData($result)['head']['title']);
  }

  /**
   * Tests that scoped previews render auto-saved fields and component trees.
   */
  public function testPreviewRendersAutoSaveAndCacheability(): void {
    $page = $this->createPage();
    $draft_components = [[
      'uuid' => self::COMPONENT_UUID,
      'component_id' => self::COMPONENT_ID,
      'inputs' => ['heading' => 'Draft component heading'],
    ],
    ];
    $this->saveAutoSave($page, 'Auto-saved title', $draft_components);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    $result = $this->renderPage($page);
    $data = self::responseData($result);

    self::assertSame('Auto-saved title', $data['head']['title']);
    $content = \json_encode($data['content'], JSON_THROW_ON_ERROR);
    self::assertStringContainsString('Draft component heading', $content);
    self::assertStringNotContainsString('Stored component heading', $content);
    self::assertContains(AutoSaveManager::CACHE_TAG, $result->getCacheableMetadata()->getCacheTags());
    self::assertContains('canvas_page_view', $result->getCacheableMetadata()->getCacheTags());
    self::assertContains('oauth2_scopes', $result->getCacheableMetadata()->getCacheContexts());
    self::assertContains('user.permissions', $result->getCacheableMetadata()->getCacheContexts());
  }

  /**
   * Tests preview cacheability before the first auto-save is created.
   */
  public function testPreviewWithoutAutoSaveRendersStoredEntity(): void {
    $page = $this->createPage();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    $result = $this->renderPage($page);

    self::assertSame('Stored title', self::responseData($result)['head']['title']);
    self::assertContains(AutoSaveManager::CACHE_TAG, $result->getCacheableMetadata()->getCacheTags());
    self::assertContains('oauth2_scopes', $result->getCacheableMetadata()->getCacheContexts());
  }

  /**
   * Tests that an inaccessible auto-save produces a cacheable denial.
   */
  public function testInaccessibleAutoSaveIsDenied(): void {
    $page = $this->createPage();
    $draft = clone $page;
    $draft->set('status', FALSE);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    try {
      $this->renderPage($page);
      self::fail('An inaccessible auto-save must not render stored content.');
    }
    catch (CacheableAccessDeniedHttpException $exception) {
      self::assertContains(AutoSaveManager::CACHE_TAG, $exception->getCacheTags());
      self::assertContains('oauth2_scopes', $exception->getCacheContexts());
      self::assertContains('user.permissions', $exception->getCacheContexts());
    }
  }

  /**
   * Tests translated routes render the corresponding translation auto-save.
   */
  #[DataProvider('previewLanguageNegotiationCases')]
  public function testPreviewRendersTranslatedAutoSave(string $path_prefix, bool $session): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $page_fr = $page->addTranslation('fr', [
      'title' => 'Stored French title',
      'components' => $page->get('components')->getValue(),
      'status' => TRUE,
    ]);
    $page_fr->save();

    $page->set('title', 'English auto-save');
    $this->container->get(AutoSaveManager::class)->saveEntity($page);
    $page_fr->set('title', 'French draft title');
    $this->container->get(AutoSaveManager::class)->saveEntity($page_fr);
    $this->config('language.negotiation')
      ->set('url.prefixes', ['en' => '', 'fr' => 'fr'])
      ->save();
    if ($session) {
      $this->config('language.negotiation')->set('session.parameter', 'content_language')->save();
      $this->config('language.types')
        ->set('negotiation.language_content.enabled', ['language-session' => -10, 'language-selected' => 12])
        ->set('negotiation.language_interface.enabled', ['language-session' => -10, 'language-selected' => 12])
        ->save();
    }
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    $response = $this->renderContentPath($path_prefix . '/page/' . $page->id(), ['language' => 'fr']);
    $data = self::responseData($response);

    self::assertSame('French draft title', $data['head']['title']);
    self::assertSame(
      'fr',
      $data['route']['entity']['langcode'],
    );
    // The context follows the selected translation's auto-save too.
    self::assertSame('French draft title', $data['context']['page']['pageTitle']);
    self::assertSame('fr', $data['context']['page']['mainEntity']['requestedLanguage']);
    self::assertSame('fr', $data['context']['page']['mainEntity']['renderedLanguage']);
    // The site language follows the negotiated language, so Headless formats
    // dates like Drupal-rendered pages do.
    self::assertSame('fr', $data['context']['site']['langcode']);
  }

  /**
   * Tests draft trees plus translation overrides for both template kinds.
   */
  #[DataProvider('previewLanguageNegotiationCases')]
  public function testTranslatedTemplateDrafts(string $path_prefix, bool $session): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => 'en', 'fr' => 'fr'])->save();
    if ($session) {
      $this->config('language.negotiation')->set('session.parameter', 'content_language')->save();
      $this->config('language.types')
        ->set('negotiation.language_content.enabled', ['language-session' => -10, 'language-selected' => 12])
        ->set('negotiation.language_interface.enabled', ['language-session' => -10, 'language-selected' => 12])->save();
    }
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
    $variant = $this->createPageVariant('translated', 'Stored chrome', 'Stored footer');
    $tree = $variant->getComponentTree()->getValue();
    $tree[2]['inputs']['heading'] = 'Draft footer';
    $variant->setComponentTree($tree);
    $this->container->get(AutoSaveManager::class)->saveEntity($variant);
    $language_manager->getLanguageConfigOverride('fr', $variant->getConfigDependencyName())
      ->set('component_tree', [$tree[0]['uuid'] => ['inputs' => ['heading' => 'French chrome']]])->save();
    $this->config('canvas.settings')->set(PageVariant::DEFAULT_SETTING, $variant->id())->save();

    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [$tree[0]],
      'status' => TRUE,
    ]);
    $template->save();
    $dynamic = $tree[0];
    $dynamic['uuid'] = $this->container->get('uuid')->generate();
    $dynamic['inputs']['heading'] = [
      'sourceType' => 'entity-field',
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $template->setComponentTree([$tree[0], $tree[2], $dynamic]);
    $this->container->get(AutoSaveManager::class)->saveEntity($template);
    $language_manager->getLanguageConfigOverride('fr', $template->getConfigDependencyName())
      ->set('component_tree', [$tree[0]['uuid'] => ['inputs' => ['heading' => 'French template']]])->save();
    $node = Node::create(['type' => 'article', 'title' => 'English article', 'status' => TRUE]);
    $node->addTranslation('fr', ['title' => 'French article', 'status' => TRUE]);
    $node->save();
    $page = $this->createPage();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));

    foreach ([
      ['/page/' . $page->id(), [], 'Stored component heading'],
      ['/node/' . $node->id(), ['viewMode' => 'full'], 'French template'],
      ['/', ['pageVariant' => 'translated'], 'French chrome'],
      ['/unroutable', ['pageVariant' => 'translated'], 'French chrome'],
      ['/en/unroutable', ['pageVariant' => 'translated'], 'French chrome'],
    ] as [$path, $context, $expected]) {
      $data = self::responseData($this->renderContentPath($path_prefix . $path, ['language' => 'fr'] + $context));
      $content = json_encode($data['content'], JSON_THROW_ON_ERROR);
      self::assertStringContainsString($expected, $content);
      self::assertStringContainsString('French chrome', $content);
      self::assertStringContainsString('Draft footer', $content);
      self::assertStringNotContainsString('Stored footer', $content);
      if ($path === '/node/' . $node->id()) {
        self::assertSame('French article', $data['head']['title']);
        self::assertStringContainsString('French article', $content);
      }
    }

    $language_manager = $this->container->get(LanguageManagerInterface::class);
    self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
    $translation_draft = StagedLanguageConfigOverride::fromLanguageConfigOverride($language_manager->getLanguageConfigOverride('fr', $variant->getConfigDependencyName()));
    $translation_draft->setData('component_tree', [$tree[0]['uuid'] => ['inputs' => ['heading' => 'Draft French chrome']]]);
    $translation_draft->save();
    foreach ([
      ['/unroutable', [CanvasContentApiRequest::PAGE_VARIANT_PREVIEW_QUERY => 'translated']],
      ['/page/' . $page->id(), []],
    ] as [$path, $context]) {
      $stored_variant = $this->renderContentPath($path_prefix . $path, $context + [
        'language' => 'fr',
        CanvasContentApiRequest::EXCLUDE_AUTO_SAVE_QUERY => 'true',
      ]);
      $stored_content = json_encode(self::responseData($stored_variant)['content'], JSON_THROW_ON_ERROR);
      self::assertStringContainsString('French chrome', $stored_content);
      self::assertStringContainsString('Stored footer', $stored_content);
      self::assertStringNotContainsString('Draft footer', $stored_content);
      self::assertStringNotContainsString('Draft French chrome', $stored_content);
      self::assertNotContains(AutoSaveManager::CACHE_TAG, $stored_variant->getCacheableMetadata()->getCacheTags());

      $draft_variant = $this->renderContentPath($path_prefix . $path, $context + ['language' => 'fr']);
      $draft_content = json_encode(self::responseData($draft_variant)['content'], JSON_THROW_ON_ERROR);
      self::assertStringContainsString('Draft French chrome', $draft_content);
      self::assertStringContainsString('Draft footer', $draft_content);
    }
  }

  /**
   * Tests aliases, missing languages, access, and cacheable translation links.
   */
  public function testTranslationLinks(): void {
    $this->installConfig(['user']);
    $role = Role::load('anonymous');
    self::assertInstanceOf(Role::class, $role);
    $this->grantPermissions($role, ['access content']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    ConfigurableLanguage::createFromLangcode('de')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $this->config('language.negotiation')
      ->set('url.prefixes', ['en' => '', 'fr' => 'fr', 'de' => 'de'])
      ->set('session.parameter', 'locale')->save();
    foreach (['en' => '/hello', 'fr' => '/bonjour'] as $langcode => $alias) {
      PathAlias::create(['path' => '/page/' . $page->id(), 'alias' => $alias, 'langcode' => $langcode])->save();
    }
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount(new AnonymousUserSession());
    // Session negotiation is disabled: its configured selector is unrelated
    // query data here and must not be rewritten.
    $response = $this->renderContentPath('/fr/bonjour?locale=fr');
    $route = self::responseData($response)['route'];
    self::assertSame('fr', $route['negotiatedLanguage']);
    self::assertSame([
      ['langcode' => 'en', 'name' => 'English', 'nativeName' => 'English', 'url' => '/hello?locale=fr', 'translationAvailable' => TRUE, 'current' => FALSE, 'external' => FALSE],
      ['langcode' => 'fr', 'name' => 'French', 'nativeName' => 'Français', 'url' => '/fr/bonjour?locale=fr', 'translationAvailable' => TRUE, 'current' => TRUE, 'external' => FALSE],
      ['langcode' => 'de', 'name' => 'German', 'nativeName' => 'Deutsch', 'url' => '/de/page/' . $page->id() . '?locale=fr', 'translationAvailable' => FALSE, 'current' => FALSE, 'external' => FALSE],
    ], $route['translations']);
    foreach ($route['translations'] as $translation) {
      if ($translation['translationAvailable']) {
        $target = self::responseData($this->renderContentPath($translation['url']))['route'];
        self::assertSame($translation['langcode'], $target['entity']['langcode']);
      }
    }
    self::assertContains('languages:language_interface', $response->getCacheableMetadata()->getCacheContexts());
    self::assertContains('config:language.entity.fr', $response->getCacheableMetadata()->getCacheTags());
    self::assertContains('languages:language_content', $response->getCacheableMetadata()->getCacheContexts());
    foreach (['config:configurable_language_list', 'config:language.types', 'config:language.negotiation'] as $tag) {
      self::assertContains($tag, $response->getCacheableMetadata()->getCacheTags());
    }
    $fallback = self::responseData($this->renderContentPath('/de/page/' . $page->id()))['route'];
    self::assertSame('de', $fallback['negotiatedLanguage']);
    self::assertSame('en', $fallback['entity']['langcode']);
    self::assertFalse($fallback['translations'][0]['current']);
    self::assertTrue($fallback['translations'][2]['current']);
    self::assertFalse($fallback['translations'][2]['translationAvailable']);
    self::assertCount(3, $fallback['translations']);
    self::assertSame([], array_filter($fallback['translations'], static fn (array $entry): bool => $entry['translationAvailable'] && $entry['current']));

    $page->getTranslation('fr')->set('status', FALSE)->save();
    $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler('canvas_page')->resetCache();
    $response = $this->renderContentPath('/hello');
    $entries = self::responseData($response)['route']['translations'];
    self::assertSame(['en', 'fr', 'de'], array_column($entries, 'langcode'));
    self::assertSame([TRUE, FALSE, FALSE], array_column($entries, 'translationAvailable'));
    // Keep the established language-specific fallback URL, even when denied.
    self::assertSame('/fr/bonjour', $entries[1]['url']);
    // Availability is not a route-access bypass: this established fallback URL
    // still resolves to the denied translation, rather than viewable English.
    try {
      $this->renderContentPath($entries[1]['url']);
      self::fail('An unavailable link must not bypass translation access.');
    }
    catch (CacheableAccessDeniedHttpException $exception) {
      self::assertContains('user.permissions', $exception->getCacheContexts());
    }
    self::assertContains('user.permissions', $response->getCacheableMetadata()->getCacheContexts());
    self::assertContains('canvas_page:' . $page->id(), $response->getCacheableMetadata()->getCacheTags());
    $editor = $this->createUser(['access content', Page::EDIT_PERMISSION]);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE, user: $editor));
    $preview = self::responseData($this->renderContentPath('/hello'))['route'];
    self::assertSame(['en', 'fr', 'de'], array_column($preview['translations'], 'langcode'));
    self::assertSame([TRUE, TRUE, FALSE], array_column($preview['translations'], 'translationAvailable'));
  }

  /**
   * Compares real API outputs while their request context is still active.
   */
  #[DataProvider('translationContractCases')]
  public function testTranslationContractParity(string $requested, bool $french_published, bool $preview): void {
    $this->installConfig(['user']);
    $role = Role::load('anonymous');
    self::assertInstanceOf(Role::class, $role);
    $this->grantPermissions($role, ['access content']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    ConfigurableLanguage::createFromLangcode('de')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr', 'de' => 'de'])->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => $french_published])->save();
    $editor = $this->createUser(['access content', Page::EDIT_PERMISSION]);
    $this->container->get('kernel')->rebuildContainer();
    $account = $preview ? $this->createTokenAccount(with_preview_scope: TRUE, user: $editor) : new AnonymousUserSession();
    $this->setCurrentAccount($account);

    $captured = [];
    $listener = function (ResponseEvent $event) use (&$captured, $account): void {
      if (!$event->isMainRequest() || !$event->getRequest()->attributes->has(CanvasContentApiRequest::REQUESTED_URI_ATTRIBUTE)) {
        return;
      }
      // Calling the provider after renderContentPath() would instead see the
      // restored test request. Capture it here, on the actual routed request.
      self::assertSame($event->getRequest(), $this->container->get(RequestStack::class)->getCurrentRequest());
      self::assertSame($account, $this->container->get(AccountProxyInterface::class)->getAccount());
      $captured[] = $this->container->get(CodeComponentDataProvider::class)->getCanvasDataMainEntityV0();
    };
    $dispatcher = $this->container->get(EventDispatcherInterface::class);
    $dispatcher->addListener(KernelEvents::RESPONSE, $listener);
    try {
      // No auto-saves: only access differs between public and preview cases.
      $response = $this->renderContentPath(($requested === 'en' ? '' : '/' . $requested) . '/page/' . $page->id());
    }
    finally {
      $dispatcher->removeListener(KernelEvents::RESPONSE, $listener);
    }
    self::assertSame(200, $response->getStatusCode());
    self::assertCount(1, $captured);
    $main_entity = $captured[0][CodeComponentDataProvider::V0]['mainEntity'];
    $route = self::responseData($response)['route'];
    self::assertSame($requested, $route['negotiatedLanguage']);
    self::assertSame($requested === 'de' ? 'en' : $requested, $route['entity']['langcode']);
    self::assertSame($main_entity['uuid'], $route['entity']['uuid']);
    self::assertSame($main_entity['requestedLanguage'], $route['negotiatedLanguage']);
    self::assertSame($main_entity['renderedLanguage'], $route['entity']['langcode']);
    self::assertSame(['en', 'fr', 'de'], array_column($route['translations'], 'langcode'));
    self::assertSame([TRUE, $french_published || $preview, FALSE], array_column($route['translations'], 'translationAvailable'));

    // Strip only the deliberate URL differences, not an allowlist of shared
    // fields: unexpected fields, types, and ordering must fail this comparison.
    $headless_entries = \array_map(static function (array $entry): array {
      unset($entry['url'], $entry['external']);
      return $entry;
    }, $route['translations']);
    $component_entries = \array_map(static function (array $entry): array {
      unset($entry['url']);
      return $entry;
    }, $main_entity['translations']);
    self::assertSame($component_entries, $headless_entries);
  }

  /**
   * Provides available, missing, denied and preview-accessible translations.
   */
  public static function translationContractCases(): iterable {
    yield 'available requested' => ['fr', TRUE, FALSE];
    yield 'missing requested with fallback' => ['de', TRUE, FALSE];
    yield 'denied for public' => ['en', FALSE, FALSE];
    yield 'viewable in authorized preview' => ['en', FALSE, TRUE];
  }

  /**
   * Tests language names follow interface-language configuration overrides.
   */
  public function testTranslationLinkNames(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    self::assertInstanceOf(ConfigurableLanguageManagerInterface::class, $language_manager);
    $language_manager->getLanguageConfigOverride('fr', 'language.entity.en')->set('label', 'Anglais')->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    foreach (['' => 'English', '/fr' => 'Anglais'] as $prefix => $name) {
      $response = $this->renderContentPath($prefix . '/page/' . $page->id());
      $entries = self::responseData($response)['route']['translations'];
      self::assertSame($name, $entries[0]['name']);
      self::assertSame('English', $entries[0]['nativeName']);
      self::assertContains('languages:language_interface', $response->getCacheableMetadata()->getCacheContexts());
      self::assertContains('config:language.entity.en', $response->getCacheableMetadata()->getCacheTags());
    }
  }

  /**
   * Tests session negotiation URIs are explicit and do not expose preview data.
   */
  public function testQueryTranslationLinks(): void {
    $this->installConfig(['user']);
    $role = Role::load('anonymous');
    self::assertInstanceOf(Role::class, $role);
    $this->grantPermissions($role, ['access content']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $this->config('language.types')
      ->set('negotiation.language_interface.enabled', ['language-session' => 0, 'language-selected' => 1])
      ->save();
    $this->config('language.negotiation')->set('session.parameter', 'locale')->save();
    $this->container->get('kernel')->rebuildContainer();
    foreach ([new AnonymousUserSession(), $this->createTokenAccount(with_preview_scope: TRUE)] as $account) {
      $this->setCurrentAccount($account);
      $path = '/page/' . $page->id();
      $route = self::responseData($this->renderContentPath($path . '?locale=fr', ['viewMode' => 'full']))['route'];
      self::assertSame('fr', $route['negotiatedLanguage']);
      self::assertSame([
        ['langcode' => 'en', 'name' => 'English', 'nativeName' => 'English', 'url' => $path . '?locale=en', 'translationAvailable' => TRUE, 'current' => FALSE, 'external' => FALSE],
        ['langcode' => 'fr', 'name' => 'French', 'nativeName' => 'Français', 'url' => $path . '?locale=fr', 'translationAvailable' => TRUE, 'current' => TRUE, 'external' => FALSE],
      ], $route['translations']);
      foreach ($route['translations'] as $translation) {
        $target = self::responseData($this->renderContentPath($translation['url']))['route'];
        self::assertSame($translation['langcode'], $target['entity']['langcode']);
      }
    }
  }

  /**
   * A configured but absent translation falls back; unknown languages do not.
   */
  public function testPreviewLanguageFallbackAndValidation(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $page = $this->createPage();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->editor);
    $data = self::responseData($this->renderContentPath('/page/' . $page->id(), ['language' => 'unknown']));
    self::assertSame('en', $data['route']['entity']['langcode']);
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $data = self::responseData($this->renderContentPath('/page/' . $page->id(), ['language' => 'fr']));
    self::assertSame('en', $data['route']['entity']['langcode']);
    self::assertSame('Stored title', $data['head']['title']);
    $this->expectException(NotFoundHttpException::class);
    $this->renderContentPath('/page/' . $page->id(), ['language' => 'unknown']);
  }

  /**
   * Access is checked on the requested translation, including its auto-save.
   */
  #[DataProvider('inaccessibleTranslationCases')]
  public function testInaccessiblePreviewTranslation(bool $draft): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $page = $this->createPage();
    $translation = $page->addTranslation('fr', ['title' => 'Private French title', 'status' => $draft]);
    $page->save();
    if ($draft) {
      $translation->set('status', FALSE);
      $this->container->get(AutoSaveManager::class)->saveEntity($translation);
    }
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $this->expectException(AccessDeniedHttpException::class);
    $this->renderContentPath('/page/' . $page->id(), ['language' => 'fr']);
  }

  public static function inaccessibleTranslationCases(): iterable {
    yield 'stored translation' => [FALSE];
    yield 'auto-saved translation' => [TRUE];
  }

  /**
   * Transport redirects retain context and queries without duplicating the base.
   */
  #[DataProvider('previewInstallationBases')]
  public function testLanguageRedirectAliasesAndBasePath(string $base, string $script): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => 'en', 'fr' => 'fr'])->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French alias page', 'status' => TRUE]);
    $page->save();
    foreach (['en' => '/english-page', 'fr' => '/page-francaise'] as $langcode => $alias) {
      PathAlias::create(['path' => '/page/' . $page->id(), 'alias' => $alias, 'langcode' => $langcode])->save();
    }
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $server = ['SCRIPT_NAME' => $script, 'SCRIPT_FILENAME' => '/var/www' . $script];
    $context = ['language' => 'fr', 'viewMode' => 'full'];
    $request = Request::create($base . '/canvas/content-api?' . http_build_query([
      'requestUri' => '/en/english-page?language=route-owned&viewMode=route-owned&filter%5Btag%5D=one&destination=/user/login',
      ...$context,
    ]), server: $server);
    $response = $this->request($request);
    self::assertInstanceOf(PreviewLanguageRedirectResponse::class, $response);
    self::assertSame(302, $response->getStatusCode());
    self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
    self::assertTrue($response->headers->hasCacheControlDirective('no-store'));
    self::assertStringStartsWith($base . '/canvas/content-api?', $response->getTargetUrl());
    $redirect_request = Request::create($response->getTargetUrl(), server: $server);
    $redirect_query = $redirect_request->query->all();
    $redirected_uri = $redirect_request->query->getString('requestUri');
    self::assertSame('fr', $redirect_query['language']);
    self::assertSame('full', $redirect_query['viewMode']);
    self::assertSame('1', $redirect_query[CanvasContentApiRequest::LANGUAGE_REDIRECT_QUERY]);
    self::assertSame('/fr/page-francaise', parse_url($redirected_uri, PHP_URL_PATH));
    parse_str((string) parse_url($redirected_uri, PHP_URL_QUERY), $route_query);
    self::assertSame(['language' => 'route-owned', 'viewMode' => 'route-owned', 'filter' => ['tag' => 'one'], 'destination' => '/user/login'], $route_query);
    $result = $this->request($redirect_request);
    self::assertInstanceOf(CacheableJsonResponse::class, $result);
    self::assertSame('French alias page', self::responseData($result)['head']['title']);
  }

  public static function previewInstallationBases(): iterable {
    yield 'root' => ['', '/index.php'];
    yield 'subdirectory' => ['/drupal', '/drupal/index.php'];
    yield 'front controller' => ['/drupal/index.php', '/drupal/index.php'];
  }

  /**
   * A site that cannot negotiate the hint must not redirect indefinitely.
   */
  public function testLanguageRedirectStopsAfterOneHop(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.types')
      ->set('negotiation.language_content.enabled', ['language-selected' => 12])
      ->set('negotiation.language_interface.enabled', ['language-selected' => 12])->save();
    $page = $this->createPage();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $this->expectException(NotFoundHttpException::class);
    $this->expectExceptionMessage('The requested preview language could not be negotiated.');
    $this->renderContentPath('/page/' . $page->id(), ['language' => 'fr']);
  }

  /**
   * Domain negotiation must not send the preview credential to another host.
   */
  public function testLanguageRedirectRejectsForeignOrigin(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.source', 'domain')
      ->set('url.domains', ['en' => 'localhost', 'fr' => 'french.example'])->save();
    $page = $this->createPage();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $this->expectException(NotFoundHttpException::class);
    $this->expectExceptionMessage('Cross-domain preview language negotiation is not supported.');
    $this->renderContentPath('/page/' . $page->id(), ['language' => 'fr']);
  }

  public static function previewLanguageNegotiationCases(): iterable {
    yield 'prefix' => ['', FALSE];
    yield 'already prefixed' => ['/fr', FALSE];
    yield 'session' => ['', TRUE];
  }

  /**
   * Tests switch links follow configured content negotiation precedence.
   */
  #[DataProvider('languageSwitchPrecedence')]
  public function testContentLanguageSwitchPrecedence(bool $session_first): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $this->config('language.types')
      ->set('configurable', ['language_interface', 'language_content'])
      ->set('negotiation.language_content.enabled', $session_first
        ? ['language-session' => 0, 'language-interface' => 1]
        : ['language-interface' => 0, 'language-session' => 1])
      ->set('negotiation.language_interface.enabled', ['language-url' => 0, 'language-selected' => 1])
      ->save();
    $this->config('language.negotiation')
      ->set('url.prefixes', ['en' => '', 'fr' => 'fr'])
      ->set('session.parameter', 'locale')->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    // Make the two methods disagree, so their order determines the language.
    $path = '/page/' . $page->id();
    $route = self::responseData($this->renderContentPath('/fr' . $path . '?locale=en'))['route'];
    self::assertSame($session_first ? 'en' : 'fr', $route['negotiatedLanguage']);
    self::assertSame($session_first ? 'en' : 'fr', $route['entity']['langcode']);
    self::assertSame([
      ['langcode' => 'en', 'name' => 'English', 'nativeName' => 'English', 'url' => $path . '?locale=en', 'translationAvailable' => TRUE, 'current' => $session_first, 'external' => FALSE],
      ['langcode' => 'fr', 'name' => 'French', 'nativeName' => 'Français', 'url' => '/fr' . $path . '?locale=fr', 'translationAvailable' => TRUE, 'current' => !$session_first, 'external' => FALSE],
    ], $route['translations']);
    foreach ($route['translations'] as $translation) {
      $target = self::responseData($this->renderContentPath($translation['url']))['route'];
      self::assertSame($translation['langcode'], $target['entity']['langcode']);
    }
  }

  /**
   * Provides both orderings of content session negotiation and UI delegation.
   */
  public static function languageSwitchPrecedence(): iterable {
    yield 'session before interface' => [TRUE];
    yield 'interface before session' => [FALSE];
  }

  /**
   * Tests mixed URL/session negotiation links round-trip without session state.
   */
  #[DataProvider('mixedLanguageNegotiation')]
  public function testMixedLanguageTranslationLinks(bool $session_first, bool $delegate, bool $preview): void {
    $this->installConfig(['user']);
    $role = Role::load('anonymous');
    self::assertInstanceOf(Role::class, $role);
    $this->grantPermissions($role, ['access content']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    ConfigurableLanguage::createFromLangcode('de')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $methods = $session_first
      ? ['language-session' => 0, 'language-url' => 1, 'language-selected' => 2]
      : ['language-url' => 0, 'language-session' => 1, 'language-selected' => 2];
    $this->config('language.types')
      ->set('configurable', ['language_interface', 'language_content'])
      ->set('negotiation.language_content.enabled', $delegate ? ['language-interface' => 0] : $methods)
      ->set('negotiation.language_interface.enabled', $delegate ? $methods : ['language-url' => 0, 'language-selected' => 1])
      ->save();
    $this->config('language.negotiation')
      ->set('url.prefixes', ['en' => '', 'fr' => 'fr', 'de' => 'de'])
      ->set('session.parameter', 'locale')->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($preview ? $this->createTokenAccount(with_preview_scope: TRUE) : new AnonymousUserSession());
    $path = '/page/' . $page->id();
    foreach ([
      [$path, 'en', 'en'],
      [$path . '?locale=fr', 'fr', 'fr'],
      ['/fr' . $path . '?locale=en', $session_first ? 'en' : 'fr', $session_first ? 'en' : 'fr'],
      [$path . '?locale=de', 'de', 'en'],
    ] as [$uri, $negotiated, $rendered]) {
      $uri .= str_contains($uri, '?') ? '&campaign=test' : '?campaign=test';
      $route = self::responseData($this->renderContentPath($uri, ['viewMode' => 'full']))['route'];
      self::assertSame($negotiated, $route['negotiatedLanguage']);
      self::assertSame($rendered, $route['entity']['langcode']);
      self::assertSame(['en', 'fr', 'de'], array_column($route['translations'], 'langcode'));
      foreach ($route['translations'] as $translation) {
        $langcode = $translation['langcode'];
        self::assertSame($langcode === $negotiated, $translation['current']);
        self::assertSame($langcode !== 'de', $translation['translationAvailable']);
        self::assertFalse($translation['external']);
        self::assertSame(($langcode === 'en' ? '' : '/' . $langcode) . $path, parse_url($translation['url'], PHP_URL_PATH));
        $query_string = parse_url($translation['url'], PHP_URL_QUERY);
        self::assertIsString($query_string);
        parse_str($query_string, $query);
        self::assertEquals(['locale' => $langcode, 'campaign' => 'test'], $query);
        $target = self::responseData($this->renderContentPath($translation['url']))['route'];
        self::assertSame($langcode, $target['negotiatedLanguage']);
        self::assertSame($langcode === 'de' ? 'en' : $langcode, $target['entity']['langcode']);
      }
    }
  }

  /**
   * Provides both priorities, content/UI negotiation, and public/preview access.
   */
  public static function mixedLanguageNegotiation(): iterable {
    foreach ([FALSE, TRUE] as $session_first) {
      foreach ([FALSE, TRUE] as $delegate) {
        foreach ([FALSE, TRUE] as $preview) {
          yield ($session_first ? 'session first' : 'URL first') . ', ' . ($delegate ? 'interface' : 'content') . ', ' . ($preview ? 'preview' : 'anonymous') => [$session_first, $delegate, $preview];
        }
      }
    }
  }

  /**
   * Tests domain URLs are retained and explicitly flagged as external.
   */
  public function testDomainTranslationLinks(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $this->config('language.negotiation')
      ->set('url.source', 'domain')
      ->set('url.domains', ['en' => 'localhost', 'fr' => 'fr.example.com'])
      ->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $route = self::responseData($this->renderPage($page))['route'];
    self::assertSame([
      ['langcode' => 'en', 'name' => 'English', 'nativeName' => 'English', 'url' => '/page/' . $page->id(), 'translationAvailable' => TRUE, 'current' => TRUE, 'external' => FALSE],
      ['langcode' => 'fr', 'name' => 'French', 'nativeName' => 'Français', 'url' => 'http://fr.example.com/page/' . $page->id(), 'translationAvailable' => TRUE, 'current' => FALSE, 'external' => TRUE],
    ], $route['translations']);
  }

  /**
   * Tests generated translation URIs exclude the Drupal installation path.
   */
  public function testTranslationLinksInSubdirectory(): void {
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $page = $this->createPage();
    $page->addTranslation('fr', ['title' => 'French', 'status' => TRUE])->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->setCurrentAccount($this->createTokenAccount(with_preview_scope: TRUE));
    $request = Request::create(
      'http://localhost/drupal/canvas/content-api?' . http_build_query(['requestUri' => '/fr/page/' . $page->id()]),
      server: [
        'SCRIPT_NAME' => '/drupal/index.php',
        'SCRIPT_FILENAME' => '/var/www/drupal/index.php',
        'PHP_SELF' => '/drupal/index.php',
      ],
    );
    $response = $this->request($request);
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    $route = self::responseData($response)['route'];
    self::assertSame([
      ['langcode' => 'en', 'name' => 'English', 'nativeName' => 'English', 'url' => '/page/' . $page->id(), 'translationAvailable' => TRUE, 'current' => FALSE, 'external' => FALSE],
      ['langcode' => 'fr', 'name' => 'French', 'nativeName' => 'Français', 'url' => '/fr/page/' . $page->id(), 'translationAvailable' => TRUE, 'current' => TRUE, 'external' => FALSE],
    ], $route['translations']);
  }

  /**
   * Creates a stored page with a component distinguishable from its draft.
   */
  private function createPage(): Page {
    $page = Page::create([
      'title' => 'Stored title',
      'owner' => $this->editor->id(),
      'status' => TRUE,
      'components' => [[
        'uuid' => self::COMPONENT_UUID,
        'component_id' => self::COMPONENT_ID,
        'inputs' => ['heading' => 'Stored component heading'],
      ],
      ],
    ]);
    self::assertEntityIsValid($page);
    $page->save();
    return $page;
  }

  /**
   * Creates a page variant with distinguishable chrome around its marker.
   */
  private function createPageVariant(
    string $id,
    string $before_heading,
    string $after_heading,
  ): PageVariant {
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    $marker = Component::load(Marker::PAGE_CONTENT_COMPONENT_ID);
    self::assertInstanceOf(Component::class, $marker);
    $variant = PageVariant::create([
      'id' => $id,
      'label' => $id,
      'component_tree' => [
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => $before_heading],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $marker->id(),
          'component_version' => $marker->getActiveVersion(),
          'inputs' => [],
        ],
        [
          'uuid' => $this->container->get('uuid')->generate(),
          'component_id' => $component->id(),
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => $after_heading],
        ],
      ],
    ]);
    self::assertEntityIsValid($variant);
    $variant->save();
    return $variant;
  }

  /**
   * Stores an auto-save without changing the persisted page.
   */
  private function saveAutoSave(Page $page, string $title, ?array $components = NULL): void {
    $draft = clone $page;
    $draft->set('title', $title);
    if ($components !== NULL) {
      $draft->set('components', $components);
    }
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
  }

  /**
   * Creates a user-bound OAuth account, optionally carrying the preview scope.
   */
  private function createTokenAccount(bool $with_preview_scope, ?UserInterface $user = NULL): TokenAuthUser {
    $user ??= $this->editor;
    $token = Oauth2Token::create([
      'bundle' => 'access_token',
      'auth_user_id' => $user->id(),
      'client' => $this->consumer->id(),
      'scopes' => $with_preview_scope
        ? [['scope_id' => PreviewAssertionGrant::SCOPE]]
        : [],
      'value' => $this->randomMachineName(),
    ]);
    return new TokenAuthUser(
      $this->container->get(PermissionCheckerInterface::class),
      $token,
      $this->container->get(HttpMessageFactoryInterface::class),
      $this->container->get(RequestStack::class),
    );
  }

  /**
   * Sets the account used by content rendering and entity access checks.
   */
  private function setCurrentAccount(AccountInterface $account): void {
    $this->container->get(AccountProxyInterface::class)->setAccount($account);
  }

  /**
   * Renders a page through the public kernel boundary.
   */
  private function renderPage(Page $page): CacheableJsonResponse {
    return $this->renderContentPath('/page/' . $page->id());
  }

  /**
   * Renders a routed entity through the public kernel boundary.
   *
   * @param array{viewMode?: string, componentId?: string, pageVariant?: string, pattern?: string, excludeAutoSave?: string} $preview_context
   *   Optional editor preview context.
   * @param string|null $capabilities
   *   Optional comma-separated client capability tokens.
   */
  private function renderContentPath(string $request_uri, array $preview_context = [], ?string $capabilities = NULL): CacheableJsonResponse {
    $request = Request::create(
      '/canvas/content-api?' . http_build_query([
        'requestUri' => $request_uri,
        ...$preview_context,
      ]),
    );
    if ($capabilities !== NULL) {
      $request->headers->set(
        CanvasClientCapabilities::CAPABILITIES_HEADER,
        $capabilities,
      );
    }
    $response = $this->request($request);
    if ($response instanceof PreviewLanguageRedirectResponse) {
      self::assertSame(0, $response->getCacheableMetadata()->getCacheMaxAge());
      self::assertTrue($response->headers->hasCacheControlDirective('no-store'));
      self::assertStringStartsWith('/canvas/content-api?', $response->getTargetUrl());
      $redirect_request = Request::create($response->getTargetUrl());
      if ($capabilities !== NULL) {
        $redirect_request->headers->set(
          CanvasClientCapabilities::CAPABILITIES_HEADER,
          $capabilities,
        );
      }
      $response = $this->request($redirect_request);
    }
    self::assertInstanceOf(CacheableJsonResponse::class, $response);
    return $response;
  }

  /**
   * Decodes a rendered-content response.
   */
  private static function responseData(CacheableJsonResponse $response): array {
    $data = \json_decode((string) $response->getContent(), TRUE, flags: JSON_THROW_ON_ERROR);
    \assert(\is_array($data));
    return $data;
  }

}
