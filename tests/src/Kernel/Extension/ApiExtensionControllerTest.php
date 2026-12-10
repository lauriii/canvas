<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Extension;

use Drupal\canvas\Entity\Page;
use Drupal\canvas\Extension\CanvasExtensionTypeEnum;
use Drupal\Core\Cache\Cache;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\CreateTestJsComponentTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\system\Functional\Cache\AssertPageCacheContextsAndTagsTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversFunction;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;

#[Group('canvas')]
#[CoversFunction('ApiExtensionControllers::list')]
#[RunTestsInSeparateProcesses]
class ApiExtensionControllerTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use OpenApiSpecTrait;
  use AssertPageCacheContextsAndTagsTrait;
  use CreateTestJsComponentTrait;
  use UserCreationTrait;
  use RequestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_extension',
    'canvas_test_extension_multiple',
    'canvas_test_extension_page',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    // Uninstalling a module triggers user_data cleanup, which needs this table.
    $this->installSchema('user', ['users_data']);
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema(Page::ENTITY_TYPE_ID);

    $user = $this->createUser();
    \assert($user instanceof AccountInterface);
    $this->setCurrentUser($user);
  }

  public function testList(): void {
    $module_location = $this->getModulePath('canvas_test_extension');

    $response = $this->request(Request::create('/canvas/api/v0/extensions'));
    $this->assertEquals(200, $response->getStatusCode(), 'Response status code is 200 OK');
    \assert($response instanceof CacheableJsonResponse);
    $this->assertSame([
      'user.permissions',
    ], $response->getCacheableMetadata()->getCacheContexts());
    // Installing or uninstalling a module changes which extensions exist, so
    // the response must be invalidated when the module list changes.
    $this->assertSame([
      'config:core.extension',
      'http_response',
    ], $response->getCacheableMetadata()->getCacheTags());
    $this->assertSame(Cache::PERMANENT, $response->getCacheableMetadata()->getCacheMaxAge());

    $json = static::decodeResponse($response);
    self::assertCount(5, $json);
    self::assertArrayHasKey('canvas_test_extension', $json);
    self::assertArrayHasKey('canvas_test_extension_multiple', $json);
    self::assertArrayHasKey('canvas_test_yet_another_extension', $json);
    self::assertArrayHasKey('canvas_test_page', $json);
    self::assertArrayHasKey('canvas_test_page_no_permissions', $json);

    $canvas_extension = $json['canvas_test_extension'];
    self::assertSame('canvas_test_extension', $canvas_extension['id']);
    self::assertSame('Canvas Test Extension', $canvas_extension['name']);
    self::assertSame('Demonstrates what a Canvas extension can do', $canvas_extension['description']);
    self::assertSame('/' . $module_location . '/index.html', $canvas_extension['url']);
    self::assertSame('/' . $module_location . '/icon.svg', $canvas_extension['icon']);
    self::assertSame(CanvasExtensionTypeEnum::Canvas->value, $canvas_extension['type']);
    // The modes default from the type, or are declared.
    self::assertSame(['edit'], $canvas_extension['modes']);
    self::assertSame(['build'], $json['canvas_test_extension_multiple']['modes']);
    self::assertSame(['edit', 'build'], $json['canvas_test_yet_another_extension']['modes']);
    self::assertSame('1.0', $canvas_extension['api_version']);

    // Assert we don't expose the security permissions, that's a security risk.
    self::assertArrayNotHasKey('permissions', $canvas_extension);

    // Verify the page extension is returned with the correct type.
    $page_extension = $json['canvas_test_page'];
    self::assertSame('canvas_test_page', $page_extension['id']);
    self::assertSame('Test Page Extension', $page_extension['name']);
    self::assertSame(CanvasExtensionTypeEnum::Page->value, $page_extension['type']);
    self::assertArrayNotHasKey('permissions', $page_extension);
  }

  /**
   * Changing the module list updates the list of extensions.
   *
   * The response is tagged with config:core.extension, so it is invalidated
   * when a module providing extensions is installed or uninstalled.
   */
  public function testListReactsToModuleListChange(): void {
    $response = $this->request(Request::create('/canvas/api/v0/extensions'));
    \assert($response instanceof CacheableJsonResponse);
    self::assertContains('config:core.extension', $response->getCacheableMetadata()->getCacheTags());
    self::assertArrayHasKey('canvas_test_page', static::decodeResponse($response));

    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_test_extension_page']);

    $response = $this->request(Request::create('/canvas/api/v0/extensions'));
    self::assertArrayNotHasKey('canvas_test_page', static::decodeResponse($response));
  }

}
