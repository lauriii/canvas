<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\EventSubscriber;

use Drupal\canvas\Editor\RefusalCode;
use Drupal\canvas\EventSubscriber\ApiExceptionSubscriber;
use Drupal\canvas\Exception\RefusalException;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Http\Exception\CacheableAccessDeniedHttpException;
use Drupal\Core\Routing\RouteMatch;
use Drupal\Core\Url;
use Drupal\Tests\canvas\Doubles\TestVerboseException;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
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
    /** @var \Throwable $exception */
    $exception = new $exception_class(...$exception_arguments);
    [$status, $content] = $this->handle($exception);
    self::assertEquals(500, $status, 'Response status code is 500.');
    self::assertArrayHasKey('message', $content, 'Response contains correct message.');
    self::assertSame($expected_message, $content['message'], 'Response message is correct.');
  }

  /**
   * Tests the response for a refusal.
   */
  public function testRefusalResponse(): void {
    // The default detail, and no links without a URL.
    self::assertSame([409, ['errors' => [['detail' => RefusalCode::RegionsNoLongerEditable->message(), 'code' => 'regions_no_longer_editable']]]], $this->handle(
      new RefusalException(409, RefusalCode::RegionsNoLongerEditable),
    ));

    // A given detail, and an `about` link with a URL.
    [$status, $content] = $this->handle(
      new RefusalException(403, RefusalCode::TranslationStructureLocked, 'The structure of the slot field can only be changed in the default translation.', Url::fromUri('base:/about-translations')),
    );
    self::assertSame(403, $status);
    self::assertSame('The structure of the slot field can only be changed in the default translation.', $content['errors'][0]['detail']);
    self::assertSame('translation_structure_locked', $content['errors'][0]['code']);
    self::assertStringEndsWith('/about-translations', $content['errors'][0]['links']['about']['href']);

    // A route access check's denial whose reason is a refusal's message.
    self::assertSame([403, ['errors' => [['detail' => RefusalCode::NoEditableTree->message(), 'code' => 'no_editable_tree']]]], $this->handle(
      new CacheableAccessDeniedHttpException(new CacheableMetadata(), RefusalCode::NoEditableTree->message()),
    ));

    // Any other denial keeps its plain-string error.
    self::assertSame([403, ['errors' => ['Some other reason.']]], $this->handle(
      new CacheableAccessDeniedHttpException(new CacheableMetadata(), 'Some other reason.'),
    ));
  }

  /**
   * Lets the subscriber handle an exception on a Canvas API route.
   *
   * @param \Throwable $exception
   *   The exception.
   *
   * @return array{0: int, 1: array<mixed>}
   *   The response status code and decoded JSON content.
   */
  private function handle(\Throwable $exception): array {
    $sut = new ApiExceptionSubscriber(
      new RouteMatch('canvas.api.test', new Route('/test-path')),
      \Drupal::service(ConfigFactoryInterface::class),
      User::create(),
    );
    $event = new ExceptionEvent(
      $this->container->get(HttpKernelInterface::class),
      new Request(),
      HttpKernelInterface::MAIN_REQUEST,
      $exception,
    );

    // Exercise the SUT.
    $sut->onException($event);

    $response = $event->getResponse();
    \assert($response instanceof Response);
    $content = $response->getContent();
    \assert(\is_string($content));
    return [$response->getStatusCode(), json_decode($content, TRUE, 512, JSON_THROW_ON_ERROR)];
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

}
