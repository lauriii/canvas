<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Traits;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\Page;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

/**
 * Requests to a page's history, for kernel tests.
 *
 * @see \Drupal\canvas\Controller\ApiContentRevisionControllers
 */
trait PageHistoryTestTrait {

  use RequestTrait;

  /**
   * GETs a URL as the current user and decodes the JSON response.
   *
   * @return array<string, mixed>
   *   The decoded response.
   */
  private function getJson(string $url): array {
    $response = $this->request(Request::create($url));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    return self::decodeResponse($response);
  }

  /**
   * Builds a request restoring a revision of a page.
   *
   * @param int|string $page_id
   *   The page ID.
   * @param int $revision_id
   *   The revision to restore.
   * @param array<string, mixed>|null $auto_saves
   *   The client's auto-saves, or NULL for those the server expects.
   * @param string $client_instance_id
   *   The client instance ID.
   * @param string $prefix
   *   A language path prefix, such as '/fr', or ''.
   */
  private function restoreRequest(int|string $page_id, int $revision_id, ?array $auto_saves = NULL, string $client_instance_id = 'test-client', string $prefix = ''): Request {
    if ($auto_saves === NULL) {
      $auto_saves = $this->expectedAutoSaves($page_id, $prefix === '' ? NULL : \ltrim($prefix, '/'));
    }
    $request = Request::create(
      "$prefix/canvas/api/v0/content/canvas_page/$page_id/revisions/$revision_id/restore",
      'POST',
      content: \json_encode(['autoSaves' => $auto_saves, 'clientInstanceId' => $client_instance_id], \JSON_THROW_ON_ERROR),
    );
    $request->headers->set('Content-Type', 'application/json');
    return $request;
  }

  /**
   * Restores a revision of a page, and decodes the JSON response.
   *
   * @return array<string, mixed>
   *   The decoded response.
   */
  private function restore(int|string $page_id, int $revision_id, ?array $auto_saves = NULL, string $prefix = ''): array {
    $response = $this->request($this->restoreRequest($page_id, $revision_id, $auto_saves, prefix: $prefix));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    return self::decodeResponse($response);
  }

  /**
   * The auto-saves the server expects a client to hold for a page's layout.
   *
   * @return array<string, array{autoSaveStartingPoint: int|string|null, hash: string|null}>
   *   The auto-saves, keyed by auto-save key.
   */
  private function expectedAutoSaves(int|string $page_id, ?string $langcode = NULL): array {
    $page = $this->storedPage($page_id);
    if ($langcode !== NULL) {
      $page = $page->getTranslation($langcode);
    }
    $manager = $this->container->get(AutoSaveManager::class);
    return [AutoSaveManager::getAutoSaveKey($page) => $manager->getClientAutoSaveData($page)];
  }

  /**
   * The status code of a request, whether it returns or throws.
   */
  private function statusOf(Request|string $request, string $method = 'GET'): int {
    try {
      return $this->request(\is_string($request) ? Request::create($request, $method) : $request)->getStatusCode();
    }
    catch (HttpExceptionInterface $e) {
      return $e->getStatusCode();
    }
  }

  /**
   * The page as stored, without drafts.
   */
  private function storedPage(int|string $page_id = 1): Page {
    $page = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged($page_id);
    \assert($page instanceof Page);
    return $page;
  }

  /**
   * The auto-save manager.
   */
  private function autoSaveManager(): AutoSaveManager {
    return $this->container->get(AutoSaveManager::class);
  }

}
