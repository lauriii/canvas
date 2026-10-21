<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiAutoSaveController;
use Drupal\Core\Entity\ContentEntityTypeInterface;
use Drupal\Core\Url;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

trait AutoSaveRequestTestTrait {

  protected function getAutoSaveStatesFromServer(): array {
    $auto_save_controller = \Drupal::service(ApiAutoSaveController::class);
    $response = $auto_save_controller->get();
    \assert($response instanceof JsonResponse);
    $content = $response->getContent();
    \assert(\is_string($content));
    $response_body = json_decode($content, TRUE);
    \assert(\array_key_exists('data', $response_body));
    return $response_body['data'];
  }

  protected function assertNoAutoSaveData(): void {
    $response = $this->makePublishAllRequest([]);
    self::assertEquals(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    $json = json_decode((string) $response->getContent(), TRUE);
    self::assertEquals(['message' => 'No items to publish.'], $json);
  }

  protected function makePublishAllRequest(?array $data = NULL): JsonResponse {
    if (\is_null($data)) {
      $data = $this->getAutoSaveStatesFromServer();
    }
    if ($data !== []) {
      // @todo Workspaces PR 7a: Remove this skip when the workspace publish replaces the 1.x per-item post(). https://git.drupalcode.org/project/canvas/-/work_items/3592187
      self::skipIfPerItemPublishWouldHitWorkspaceLock();
    }
    $request = Request::create(
      Url::fromRoute('canvas.api.auto-save.post')->toString(),
      'POST',
      content: (string) json_encode($data),
    );
    $request->headers->set('Content-Type', 'application/json');
    $response = $this->request($request);
    \assert($response instanceof JsonResponse);
    return $response;
  }

  /**
   * Skips the test when the 1.x per-item publish cannot succeed.
   *
   * A content draft is a pending revision tracked in the Main workspace. The
   * 1.x ApiAutoSaveController::post() saves it to Live outside that workspace,
   * which core's EntityWorkspaceConflict constraint refuses with a 422.
   *
   * @todo Workspaces PR 7a: Remove this method with its only call in makePublishAllRequest() when the workspace publish replaces the 1.x per-item post(). https://git.drupalcode.org/project/canvas/-/work_items/3592187
   */
  protected static function skipIfPerItemPublishWouldHitWorkspaceLock(): void {
    $auto_save_manager = \Drupal::service(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $entity_type_manager = \Drupal::entityTypeManager();
    foreach ($auto_save_manager->getAllAutoSaveList(FALSE, FALSE) as $entry) {
      if ($entity_type_manager->getDefinition($entry['entity_type']) instanceof ContentEntityTypeInterface) {
        self::markTestSkipped('The 1.x per-item publish of a content draft is refused by the workspace lock until Workspaces PR 7a.');
      }
    }
  }

  protected function assertRequestAutoSaveConflict(Request $request): void {
    try {
      $this->request($request);
      $this->fail('Expected exception');
    }
    catch (ConflictHttpException $exception) {
      self::assertSame('You do not have the latest changes, please refresh your browser.', $exception->getMessage());
    }
  }

}
