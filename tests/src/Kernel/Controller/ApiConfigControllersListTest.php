<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\Controller\ApiConfigControllers;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\Core\Cache\CacheableResponseInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;

/**
 * Tests the ApiConfigControllers::list() method.
 */
#[RunTestsInSeparateProcesses]
#[CoversClass(ApiConfigControllers::class)]
#[Group('canvas')]
final class ApiConfigControllersListTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use RequestTrait;
  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_access',
    'canvas_test_sdc',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->generateComponentConfig();
    $this->setUpCurrentUser(['uid' => 2], [Pattern::ADMIN_PERMISSION]);
  }

  /**
   * Tests that the list varies by the cacheability of entity access.
   */
  public function testListIncludesAccessCacheability(): void {
    self::assertNotNull(Component::load('sdc.canvas_test_sdc.heading'));

    $stock_response = $this->request(Request::create('/canvas/api/v0/config/component'));
    self::assertSame(200, $stock_response->getStatusCode());
    self::assertInstanceOf(CacheableResponseInterface::class, $stock_response);
    self::assertArrayHasKey('sdc.canvas_test_sdc.heading', self::decodeResponse($stock_response));
    // Without the access hook's cacheability, the list's cacheability is the
    // same as before the access result's cacheability was kept.
    // @see \Drupal\Tests\canvas\Functional\CanvasConfigEntityHttpApiTest::assertExposedCodeComponents()
    $stock_cacheability = $stock_response->getCacheableMetadata();
    self::assertEqualsCanonicalizing([
      'languages:language_interface',
      'route.menu_active_trails:footer',
      'route.menu_active_trails:main',
      'theme',
      'user.permissions',
    ], $stock_cacheability->getCacheContexts());
    self::assertEqualsCanonicalizing([
      'component_plugins',
      'config:component_list',
      'config:core.extension',
      'config:filter.format.canvas_html_block',
      'config:system.menu.footer',
      'config:system.menu.main',
      'config:system.site',
      'config:system.theme',
      'http_response',
    ], $stock_cacheability->getCacheTags());

    // Make the access hook vary view access of Canvas config entities by role,
    // without changing the outcome.
    $key_value = $this->container->get('keyvalue')->get('canvas_test_access');
    $key_value->set('config_entity_view_cache_contexts', ['user.roles']);
    $key_value->set('config_entity_view_cache_tags', ['canvas_test_access_tag']);
    $this->container->get(EntityTypeManagerInterface::class)
      ->getAccessControlHandler(Component::ENTITY_TYPE_ID)
      ->resetCache();

    $response = $this->request(Request::create('/canvas/api/v0/config/component'));
    self::assertSame(200, $response->getStatusCode());
    self::assertInstanceOf(CacheableResponseInterface::class, $response);
    self::assertSame(\array_keys(self::decodeResponse($stock_response)), \array_keys(self::decodeResponse($response)));
    $cacheability = $response->getCacheableMetadata();
    // Exactly the access hook's cacheability is added, and nothing else.
    self::assertEqualsCanonicalizing(
      [...$stock_cacheability->getCacheContexts(), 'user.roles'],
      $cacheability->getCacheContexts(),
    );
    self::assertEqualsCanonicalizing(
      [...$stock_cacheability->getCacheTags(), 'canvas_test_access_tag'],
      $cacheability->getCacheTags(),
    );
  }

}
