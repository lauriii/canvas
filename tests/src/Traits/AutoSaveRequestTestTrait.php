<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Traits;

use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Controller\ApiAutoSaveController;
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
    $response = $this->makePublishAllRequest();
    self::assertEquals(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    $json = json_decode((string) $response->getContent(), TRUE);
    self::assertEquals(['message' => 'No items to publish.'], $json);
  }

  /**
   * Publishes the staging workspace the way the UI does after a review.
   *
   * Both body fields are required by the endpoint.
   *
   * @param string[]|null $pending_changes
   *   The reviewed changes as auto-save key => data_hash. NULL reviews the
   *   current pending list, so everything pending is published.
   * @param string|null $workspace_id
   *   The workspace to name in the body. NULL names the staging workspace.
   */
  protected function makePublishAllRequest(?array $pending_changes = NULL, ?string $workspace_id = NULL): JsonResponse {
    if (\is_null($pending_changes)) {
      $pending_changes = \array_map(static fn (array $entry): string => $entry['data_hash'], $this->getAutoSaveStatesFromServer());
    }
    $workspace_auto_save = \Drupal::service(WorkspaceAutoSave::class);
    \assert($workspace_auto_save instanceof WorkspaceAutoSave);
    $request = Request::create(
      Url::fromRoute('canvas.api.auto-save.post')->toString(),
      'POST',
      content: (string) json_encode([
        'workspace' => $workspace_id ?? $workspace_auto_save->getStagingWorkspaceId(),
        // An empty list must encode as a JSON object.
        'pendingChanges' => (object) $pending_changes,
      ]),
    );
    $request->headers->set('Content-Type', 'application/json');
    $response = $this->request($request);
    \assert($response instanceof JsonResponse);
    return $response;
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
