<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\Controller\ApiUiContentTemplateControllers;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\Core\Cache\CacheableJsonResponse;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Tests counting the content entities a content template applies to.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversMethod(ApiUiContentTemplateControllers::class, 'countContentEntities')]
final class ApiUiContentTemplateUsageTest extends CanvasKernelTestBase {

  use OpenApiSpecTrait;
  use RequestTrait;
  use UserCreationTrait;

  private const string URL = '/canvas/api/v0/ui/content_template/usage/%s/%s';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'node',
    'field',
    'text',
  ];

  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('node');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['node']);

    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    NodeType::create(['type' => 'page', 'name' => 'Basic page'])->save();
    NodeType::create(['type' => 'event', 'name' => 'Event'])->save();
    foreach (['article', 'article', 'page'] as $index => $type) {
      Node::create([
        'type' => $type,
        'title' => "Node $index",
        'status' => 1,
      ])->save();
    }
    // An article the current user may not view: the template renders for it
    // too, so it is counted.
    Node::create([
      'type' => 'article',
      'title' => 'Unpublished article',
      'status' => 0,
    ])->save();
  }

  public function testCount(): void {
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION, 'access content']);

    // Several entities: the plural.
    $response = $this->request(Request::create(\sprintf(self::URL, 'node', 'article')));
    self::assertSame(200, $response->getStatusCode());
    $data = self::decodeResponse($response);
    self::assertSame(['count' => 3, 'label' => 'Article content items'], $data);
    $this->assertDataCompliesWithApiSpecification($data, 'ContentTemplateUsage');
    // A new article must update the count, which does not depend on what the
    // user may view.
    \assert($response instanceof CacheableJsonResponse);
    self::assertContains('node_list:article', $response->getCacheableMetadata()->getCacheTags());
    self::assertNotContains('user', $response->getCacheableMetadata()->getCacheContexts());

    // One entity: the singular.
    $response = $this->request(Request::create(\sprintf(self::URL, 'node', 'page')));
    self::assertSame(['count' => 1, 'label' => 'Basic page content item'], self::decodeResponse($response));

    // No entity yet: the plural.
    $response = $this->request(Request::create(\sprintf(self::URL, 'node', 'event')));
    self::assertSame(['count' => 0, 'label' => 'Event content items'], self::decodeResponse($response));
  }

  public function testCountUsers(): void {
    // The anonymous user is never rendered, so it is not counted.
    User::create(['uid' => 0, 'name' => ''])->save();
    $this->createUser();
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION]);

    $response = $this->request(Request::create(\sprintf(self::URL, 'user', 'user')));
    self::assertSame(200, $response->getStatusCode());
    self::assertSame(['count' => 2, 'label' => 'users'], self::decodeResponse($response));
  }

  public function testUnknownBundle(): void {
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION, 'access content']);
    $this->expectException(NotFoundHttpException::class);
    $this->expectExceptionMessage('The `node` content entity type does not have a `blog` bundle.');
    $this->request(Request::create(\sprintf(self::URL, 'node', 'blog')));
  }

  public function testUnsupportedEntityType(): void {
    $this->setUpCurrentUser([], [ContentTemplate::ADMIN_PERMISSION, 'access content']);
    $this->expectException(NotFoundHttpException::class);
    $this->expectExceptionMessage('The `path_alias` entity type does not support content templates.');
    $this->request(Request::create(\sprintf(self::URL, 'path_alias', 'path_alias')));
  }

  public function testAccessDenied(): void {
    // Content templates can't be created without the permission.
    $this->setUpCurrentUser([], ['access content']);
    $this->expectException(AccessDeniedHttpException::class);
    $this->request(Request::create(\sprintf(self::URL, 'node', 'article')));
  }

}
