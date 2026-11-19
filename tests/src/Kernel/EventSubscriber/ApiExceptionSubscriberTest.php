<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\canvas\EventSubscriber\ApiExceptionSubscriber;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Routing\RouteMatch;
use Drupal\Tests\canvas\Doubles\TestVerboseException;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Routing\Route;

/**
 * Tests Api Exception Subscriber.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
class ApiExceptionSubscriberTest extends CanvasKernelTestBase {

  /**
   * Tests the response for an HTTP 500 error.
   */
  #[DataProvider('providerTest500Response')]
  public function test500Response(string $exception_class, array $exception_arguments, string $expected_message): void {
    $sut = new ApiExceptionSubscriber(
      new RouteMatch('canvas.api.test', new Route('/test-path')),
      \Drupal::service(ConfigFactoryInterface::class),
      User::create(),
    );

    $http_kernel = $this->container->get(HttpKernelInterface::class);
    /** @var \Throwable $exception */
    $exception = new $exception_class(...$exception_arguments);
    $event = new ExceptionEvent(
      $http_kernel,
      new Request(),
      HttpKernelInterface::MAIN_REQUEST,
      $exception,
    );

    // Exercise the SUT.
    $sut->onException($event);

    // Assert on the response.
    $response = $event->getResponse();
    \assert($response instanceof Response);
    $content = $response->getContent();
    \assert(\is_string($content));
    $content = json_decode($content, TRUE, 512, JSON_THROW_ON_ERROR);
    self::assertEquals(500, $response->getStatusCode(), 'Response status code is 500.');
    self::assertArrayHasKey('message', $content, 'Response contains correct message.');
    self::assertSame($expected_message, $content['message'], 'Response message is correct.');
  }

  public static function providerTest500Response(): array {
    return [
      [
        'exception_class' => \Exception::class,
        'exception_arguments' => ['Basic message.'],
        'expected_message' => 'Basic message.',
      ],
      [
        'exception_class' => TestVerboseException::class,
        'exception_arguments' => ['Basic message.', 'Verbose message.'],
        'expected_message' => 'Verbose message.',
      ],
    ];
  }

  /**
   * Tests that optional sub-module API routes get JSON error responses too.
   */
  #[DataProvider('providerSubModuleApiRoutes')]
  public function testSubModuleApiRouteErrorsAreJson(string $route_name, bool $expects_json): void {
    $sut = new ApiExceptionSubscriber(
      new RouteMatch($route_name, new Route('/test-path')),
      \Drupal::service(ConfigFactoryInterface::class),
      User::create(),
    );
    $event = new ExceptionEvent(
      $this->container->get(HttpKernelInterface::class),
      new Request(),
      HttpKernelInterface::MAIN_REQUEST,
      new ConflictHttpException('The "approve" transition does not apply to the "draft" state.'),
    );

    $sut->onException($event);

    $response = $event->getResponse();
    if (!$expects_json) {
      self::assertNull($response, 'Other routes are left to Drupal.');
      return;
    }
    \assert($response instanceof Response);
    self::assertSame(409, $response->getStatusCode());
    self::assertSame(
      ['errors' => ['The "approve" transition does not apply to the "draft" state.']],
      json_decode((string) $response->getContent(), TRUE, 512, JSON_THROW_ON_ERROR),
    );
  }

  public static function providerSubModuleApiRoutes(): array {
    return [
      'core Canvas API route' => ['canvas.api.workspaces.activate', TRUE],
      'canvas_workflows status route' => ['canvas_workflows.api.workspaces.status', TRUE],
      'canvas_workflows schedule route' => ['canvas_workflows.api.workspaces.schedule', TRUE],
      'canvas_workflows unschedule route' => ['canvas_workflows.api.workspaces.unschedule', TRUE],
      'unrelated route' => ['system.admin', FALSE],
    ];
  }

}
