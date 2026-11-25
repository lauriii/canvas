<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\AutoSaveFallbackStore;
use Drupal\canvas\Entity\AutoSaveDraftMarker;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\EventSubscriber\AutoSave\AutoSaveWorkspacePublishSubscriber;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Url;
use Drupal\user\Entity\User;
use Drupal\workspaces\Entity\Workspace;
use Drupal\workspaces\WorkspaceManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;

/**
 * Core's Workspaces UI lists and counts Canvas config drafts.
 *
 * The drafts live in the fallback store; their tracked markers are what core
 * sees. Publishing them is refused outside Canvas.
 *
 * @see \Drupal\canvas\AutoSave\Workspace\AutoSaveDraftMarkerManager
 * @see \Drupal\workspaces\Form\WorkspacePublishForm
 * @see \Drupal\workspaces\WorkspaceViewBuilder
 * @see \Drupal\workspaces\Form\WorkspaceDeleteForm
 */
#[Group('canvas')]
#[Group('canvas_auto_save')]
final class WorkspacesUiDraftListingTest extends FunctionalTestBase {

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas',
    'workspaces_ui',
  ];

  public function testConfigDraftIsListedAndPublishOutsideCanvasIsRefused(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $component = JavaScriptComponent::create([
      'machineName' => 'hero',
      'name' => 'Hero',
      'status' => TRUE,
      'props' => [],
      'slots' => [],
      'js' => ['original' => 'console.log("live")', 'compiled' => 'console.log("live")'],
      'css' => ['original' => '', 'compiled' => ''],
      'dataDependencies' => [],
    ]);
    $component->save();
    $manager = $this->container->get(AutoSaveManager::class);
    \assert($manager instanceof AutoSaveManager);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($component, $manager): void {
      $draft = clone $component;
      $draft->set('js', ['original' => 'console.log("draft")', 'compiled' => 'console.log("draft")']);
      $manager->saveEntity($draft);
    });
    $store = $this->container->get(AutoSaveFallbackStore::class);
    \assert($store instanceof AutoSaveFallbackStore);
    self::assertCount(1, $store->getAllDrafts('campaign'));
    self::assertCount(1, $this->markerIds('campaign'));

    $admin = $this->drupalCreateUser([
      'administer workspaces',
      'view any workspace',
      'edit any workspace',
      'delete any workspace',
      // The publish checks update access on every draft as the current user.
      JavaScriptComponent::ADMIN_PERMISSION,
    ]);
    self::assertInstanceOf(User::class, $admin);
    $this->drupalLogin($admin);
    $assert = $this->assertSession();

    // The workspace page.
    $this->drupalGet(Url::fromRoute('entity.workspace.canonical', ['workspace' => 'campaign']));
    $assert->statusCodeEquals(200);
    $assert->pageTextNotContains('This workspace has no changes.');
    $assert->pageTextContains('1 Canvas draft');
    $assert->elementTextContains('css', 'table', 'Hero');

    // The delete form names what would be lost.
    $this->drupalGet(Url::fromRoute('entity.workspace.delete_form', ['workspace' => 'campaign']));
    $assert->statusCodeEquals(200);
    $assert->pageTextContains('1 Canvas draft revision.');

    // The publish form counts the draft and offers to publish it.
    $publish_url = Url::fromRoute('entity.workspace.publish_form', ['workspace' => 'campaign'], [
      'query' => ['destination' => Url::fromRoute('entity.workspace.collection')->toString()],
    ]);
    $this->drupalGet($publish_url);
    $assert->statusCodeEquals(200);
    $assert->pageTextNotContains('There are no changes that can be published');
    $assert->pageTextContains('There is 1 item that can be published from Campaign to Live');
    $assert->pageTextContains('1 Canvas draft');
    $button = $assert->buttonExists('Publish 1 item to Live');
    self::assertFalse($button->hasAttribute('disabled'));

    // Core's form does not publish through Canvas, so a workspace holding a
    // config draft is refused and keeps everything.
    $this->submitForm([], 'Publish 1 item to Live');
    $assert->statusCodeEquals(200);
    $assert->pageTextContains((string) AutoSaveWorkspacePublishSubscriber::configDraftsOutsideTransactionReason());
    $assert->pageTextNotContains('Successful publication.');
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage(JavaScriptComponent::ENTITY_TYPE_ID)->loadUnchanged('hero');
    self::assertInstanceOf(JavaScriptComponent::class, $live);
    self::assertSame('console.log("live")', $live->get('js')['original']);
    self::assertCount(1, $store->getAllDrafts('campaign'));
    self::assertCount(1, $this->markerIds('campaign'));
  }

  /**
   * The publish form names the invalid item and its violation.
   *
   * @see \Drupal\canvas\Exception\Workspace\WorkspacePublishValidationException
   */
  public function testPublishFormShowsInvalidDraftViolation(): void {
    Workspace::create(['id' => 'campaign', 'label' => 'Campaign'])->save();
    $page = Page::create(['title' => 'Live page', 'status' => TRUE, 'components' => []]);
    $page->save();
    $titled = Page::create(['title' => 'Summer sale', 'status' => TRUE, 'components' => []]);
    $titled->save();
    $manager = $this->container->get(AutoSaveManager::class);
    \assert($manager instanceof AutoSaveManager);
    $this->container->get(WorkspaceManagerInterface::class)->executeInWorkspace('campaign', static function () use ($page, $titled, $manager): void {
      // An editor most likely cannot reach a page with no title: the editor
      // form records a violation instead. An empty title is a sure way to
      // fail validation at publish, and the recorded violation is what the
      // editor leaves behind.
      $draft = clone $page;
      $draft->set('title', '');
      $manager->saveEntityFormViolations($draft, new ConstraintViolationList([
        new ConstraintViolation('Title field is required.', NULL, [], NULL, 'title.0.value', NULL),
      ]));
      $manager->saveEntity($draft);
      // A titled page, so the message shows an item label.
      $titled_draft = clone $titled;
      $manager->saveEntityFormViolations($titled_draft, new ConstraintViolationList([
        new ConstraintViolation('The description is too long.', NULL, [], NULL, 'description.0.value', NULL),
      ]));
      $manager->saveEntity($titled_draft);
    });

    $admin = $this->drupalCreateUser([
      'administer workspaces',
      'view any workspace',
      'edit any workspace',
      Page::EDIT_PERMISSION,
    ]);
    self::assertInstanceOf(User::class, $admin);
    $this->drupalLogin($admin);
    $assert = $this->assertSession();

    $this->drupalGet(Url::fromRoute('entity.workspace.publish_form', ['workspace' => 'campaign']));
    $assert->statusCodeEquals(200);
    $this->submitForm([], 'Publish 2 items to Live');
    $assert->statusCodeEquals(200);
    $assert->pageTextContains('The workspace cannot be published because some of its items are invalid.');
    $assert->pageTextContains('title.0.value: Title field is required.');
    $assert->pageTextContains('Summer sale: description.0.value: The description is too long.');
    $assert->pageTextNotContains('Publication failed. All errors have been logged.');
    $assert->pageTextNotContains('Successful publication.');
    $live = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged((string) $page->id());
    self::assertInstanceOf(Page::class, $live);
    self::assertSame('Live page', $live->label(), 'Live is untouched.');
  }

  /**
   * @return list<string>
   */
  private function markerIds(string $workspace_id): array {
    $ids = $this->container->get(EntityTypeManagerInterface::class)->getStorage(AutoSaveDraftMarker::ENTITY_TYPE_ID)
      ->getQuery()
      ->accessCheck(FALSE)
      ->condition('draft_workspace', $workspace_id)
      ->execute();
    return \array_values(\array_map('strval', $ids));
  }

}
