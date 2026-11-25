<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\Controller\ApiContentControllers;
use Drupal\canvas\Controller\ApiTranslationControllers;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\EventSubscriber\WorkspaceRequestSubscriber;
use Drupal\canvas\Exception\Workspace\WorkspaceEntityLockedException;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\CoversMethod;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests the Live deletes: a page, and one of its translations.
 *
 * Both run outside the active workspace, since core has no staged deletion.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[CoversMethod(ApiContentControllers::class, 'delete')]
#[CoversMethod(ApiTranslationControllers::class, 'delete')]
class ApiContentControllersDeleteTest extends CanvasKernelTestBase {

  use UserCreationTrait;
  use RequestTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas_test_page',
    'field',
    'language',
    'content_translation',
  ];

  private WorkspaceManagerInterface $workspaceManager;

  private AutoSaveManager $autoSaveManager;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('canvas_page');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['system', 'field', 'filter', 'path_alias', 'language']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    // Let requests target the `fr` translation through a URL prefix. The
    // container must be rebuilt so the URL language negotiator picks up the
    // prefixes, and the router before setUpCurrentUser() generates URLs.
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->container->get(RouteBuilderInterface::class)->rebuild();

    $this->setUpCurrentUser([], [
      'access content',
      Page::EDIT_PERMISSION,
      Page::DELETE_PERMISSION,
      'view any workspace',
      'edit any workspace',
    ]);
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $this->workspaceManager = $this->container->get(WorkspaceManagerInterface::class);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    \assert($auto_save_manager instanceof AutoSaveManager);
    $this->autoSaveManager = $auto_save_manager;
  }

  /**
   * Creates a Live page with a French translation.
   */
  private static function createTranslatedPage(): Page {
    $page = Page::create(['title' => 'Live title', 'status' => TRUE, 'components' => []]);
    $page->addTranslation('fr', ['title' => 'Titre', 'status' => TRUE]);
    $page->save();
    return $page;
  }

  /**
   * Stages a title change for the page in a workspace.
   */
  private function stageTitle(string $workspace_id, Page $page, string $title): void {
    $auto_save_manager = $this->autoSaveManager;
    $this->workspaceManager->executeInWorkspace($workspace_id, static function () use ($page, $title, $auto_save_manager): void {
      $draft = clone $page;
      $draft->set('title', $title);
      $auto_save_manager->saveEntity($draft);
    });
  }

  private function deletePage(Page $page): Response {
    return $this->request($this->withWorkspaceHeader(Request::create(\sprintf('/canvas/api/v0/content/canvas_page/%d', $page->id()), 'DELETE')));
  }

  private function deleteFrenchTranslation(Page $page): Response {
    return $this->request($this->withWorkspaceHeader(Request::create(\sprintf('/fr/canvas/api/v0/content/canvas_page/%d/translations', $page->id()), 'DELETE')));
  }

  /**
   * Names the active workspace, or Live, in the X-Canvas-Workspace header.
   */
  private function withWorkspaceHeader(Request $request): Request {
    $request->headers->set(WorkspaceRequestSubscriber::HEADER, (string) ($this->workspaceManager->getActiveWorkspace()?->id() ?? WorkspaceRequestSubscriber::LIVE));
    return $request;
  }

  /**
   * The page as Live has it, read outside any workspace.
   */
  private function livePage(Page $page): ?Page {
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $id = (string) $page->id();
    $live = $this->workspaceManager->executeOutsideWorkspace(static function () use ($storage, $id): ?Page {
      $storage->resetCache([$id]);
      $live = $storage->loadUnchanged($id);
      return $live instanceof Page ? $live : NULL;
    });
    return $live;
  }

  /**
   * The page as a workspace's staged revision has it.
   */
  private function stagedPage(string $workspace_id, Page $page): Page {
    $storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID);
    $id = (string) $page->id();
    $staged = $this->workspaceManager->executeInWorkspace($workspace_id, static function () use ($storage, $id): Page {
      $storage->resetCache([$id]);
      $staged = $storage->load($id);
      self::assertInstanceOf(Page::class, $staged);
      return $staged;
    });
    return $staged;
  }

  /**
   * @return string[]
   */
  private function pendingKeys(string $workspace_id): array {
    $auto_save_manager = $this->autoSaveManager;
    return \array_map(\strval(...), \array_keys($this->workspaceManager->executeInWorkspace($workspace_id, static fn (): array => $auto_save_manager->getAllAutoSaveList(with_entities: FALSE, with_conflicts: FALSE))));
  }

  /**
   * Both Live deletes refuse a page another workspace owns.
   *
   * The page delete would throw away that workspace's staged work; the
   * translation delete would be undone by its publish.
   *
   * @see \Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave::assertNotLockedInAnotherWorkspace()
   */
  public function testDeletesRefuseAPageLockedInAnotherWorkspace(): void {
    $page = self::createTranslatedPage();
    $this->stageTitle('campaign', $page, 'Campaign title');
    $id = (int) $page->id();

    // From Live (Main), the campaign owns the page.
    $deletes = [
      'page delete' => $this->deletePage(...),
      'translation delete' => $this->deleteFrenchTranslation(...),
    ];
    foreach ($deletes as $label => $delete) {
      try {
        $delete($page);
        self::fail("The $label must be refused while another workspace owns the page.");
      }
      catch (WorkspaceEntityLockedException $e) {
        self::assertSame('campaign', $e->workspaceId);
        self::assertSame('Campaign', $e->workspaceLabel);
      }
    }
    $live = $this->livePage($page);
    self::assertInstanceOf(Page::class, $live);
    self::assertTrue($live->hasTranslation('fr'));
    self::assertSame(["campaign:canvas_page:$id:en"], $this->pendingKeys('campaign'), 'The owner keeps its draft.');

    // From the owning workspace the delete goes through and leaves no rows
    // behind in it.
    $store = $this->container->get(AutoSaveFallbackStore::class);
    self::assertNotSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($page)));
    $response = $this->workspaceManager->executeInWorkspace('campaign', fn (): Response => $this->deletePage($page));
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    self::assertNull($this->livePage($page));
    self::assertSame([], $store->getMetadata('campaign', AutoSaveFallbackStore::targetKey($page)));
    self::assertSame([], $this->pendingKeys('campaign'));
  }

  /**
   * The translation delete always removes the translation from Live.
   *
   * Route upcasting inside a workspace yields the staged revision; saving
   * that outside the workspace would only update the pending revision and
   * leave Live's translation in place until publish.
   */
  public function testTranslationDeleteTargetsLive(): void {
    $page = self::createTranslatedPage();
    $this->stageTitle('campaign', $page, 'Campaign title');
    $id = (int) $page->id();
    // The staged French copy equals Live's, so only the English draft lists.
    self::assertSame(["campaign:canvas_page:$id:en"], $this->pendingKeys('campaign'));

    $response = $this->workspaceManager->executeInWorkspace('campaign', fn (): Response => $this->deleteFrenchTranslation($page));
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());

    $live = $this->livePage($page);
    self::assertInstanceOf(Page::class, $live);
    self::assertFalse($live->hasTranslation('fr'), 'Live lost the translation.');
    self::assertSame('Live title', $live->label(), 'Live keeps its title.');
    $staged = $this->stagedPage('campaign', $page);
    self::assertFalse($staged->hasTranslation('fr'), 'The staged revision lost it too.');
    self::assertSame('Campaign title', $staged->label(), 'The staged title is still pending.');
    self::assertSame(["campaign:canvas_page:$id:en"], $this->pendingKeys('campaign'));

    // Deleting the default translation is refused.
    $response = $this->request(Request::create(\sprintf('/canvas/api/v0/content/canvas_page/%d/translations', $id), 'DELETE'));
    self::assertSame(Response::HTTP_BAD_REQUEST, $response->getStatusCode());
  }

  /**
   * A translation that only exists in the workspace's draft is discarded.
   *
   * No Live save fires hook_entity_translation_delete() for it.
   */
  public function testTranslationDeleteOfAWorkspaceOnlyTranslation(): void {
    $page = Page::create(['title' => 'Live title', 'status' => TRUE, 'components' => []]);
    $page->save();
    $id = (int) $page->id();
    $auto_save_manager = $this->autoSaveManager;
    $this->workspaceManager->executeInWorkspace('campaign', static function () use ($page, $auto_save_manager): void {
      $draft = clone $page;
      $draft->addTranslation('fr', ['title' => 'Titre', 'status' => TRUE]);
      $auto_save_manager->saveEntity($draft->getTranslation('fr'));
    });
    self::assertTrue($this->stagedPage('campaign', $page)->hasTranslation('fr'));
    self::assertContains("campaign:canvas_page:$id:fr", $this->pendingKeys('campaign'));

    $response = $this->workspaceManager->executeInWorkspace('campaign', fn (): Response => $this->deleteFrenchTranslation($page));
    self::assertSame(Response::HTTP_NO_CONTENT, $response->getStatusCode());
    self::assertFalse($this->stagedPage('campaign', $page)->hasTranslation('fr'));
    self::assertNotContains("campaign:canvas_page:$id:fr", $this->pendingKeys('campaign'));
    $live = $this->livePage($page);
    self::assertInstanceOf(Page::class, $live);
    self::assertFalse($live->hasTranslation('fr'));
  }

}
