<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\EditModeDefaultEnum;
use Drupal\canvas\Entity\EditModeVisibility;
use Drupal\canvas\Entity\EditModeVisibilityInterface;
use Drupal\canvas\Entity\EditModeVisibilityOriginEnum;
use Drupal\canvas\Entity\Folder;
use Drupal\canvas\Entity\Pattern;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Url;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\RequestTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

/**
 * Tests hiding a Component in the UI's Edit mode: the Edit-mode kit.
 *
 * @see \Drupal\Tests\canvas\Kernel\PatternLayoutTest::testHideInEditModeWithPendingDraft()
 * @see \Drupal\Tests\canvas_page_template_component\Kernel\PageTemplateComponentTest
 */
#[CoversClass(Component::class)]
#[CoversClass(EditModeVisibility::class)]
#[CoversClass(Folder::class)]
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class ComponentEditModeVisibilityTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use RequestTrait;
  use UserCreationTrait;

  private const string COMPONENT_ID = 'sdc.canvas_test_sdc.heading';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->generateComponentConfig();
    // User 1 bypasses permission checks: create it, so the users the tests set
    // up do not.
    $this->createUser();
  }

  /**
   * Sets a current user with the given permissions.
   *
   * The Patterns permission grants access to the Canvas UI, which the
   * component list requires.
   */
  private function setUpUser(string ...$permissions): void {
    $user = $this->createUser([Pattern::ADMIN_PERMISSION, ...$permissions]);
    \assert($user instanceof AccountInterface);
    $this->setCurrentUser($user);
  }

  private static function loadComponent(): Component {
    \Drupal::entityTypeManager()->getStorage(Component::ENTITY_TYPE_ID)->resetCache([self::COMPONENT_ID]);
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    return $component;
  }

  private function patchComponent(?bool $hidden, string $id = self::COMPONENT_ID): array {
    $url = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Component::ENTITY_TYPE_ID,
      'canvas_config_entity' => $id,
    ])->toString();
    $request = Request::create($url, method: 'PATCH', content: \json_encode([EditModeVisibilityInterface::CLIENT_SIDE_KEY => $hidden], JSON_THROW_ON_ERROR));
    $request->headers->set('Content-Type', 'application/json');
    $response = $this->request($request);
    self::assertSame(200, $response->getStatusCode());
    return self::decodeResponse($response);
  }

  private function patchFolder(Folder $folder, ?bool $hidden): array {
    $url = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Folder::ENTITY_TYPE_ID,
      'canvas_config_entity' => $folder->id(),
    ])->toString();
    // A Folder PATCH requires its name, weight and items, as the UI sends.
    $values = $folder->normalizeForClientSide()->values;
    $content = [
      'name' => $values['name'],
      'weight' => $values['weight'],
      'items' => $values['items'],
      EditModeVisibilityInterface::CLIENT_SIDE_KEY => $hidden,
    ];
    $request = Request::create($url, method: 'PATCH', content: \json_encode($content, JSON_THROW_ON_ERROR));
    $request->headers->set('Content-Type', 'application/json');
    $response = $this->request($request);
    self::assertSame(200, $response->getStatusCode());
    return self::decodeResponse($response);
  }

  private static function loadFolderOf(string $component_id): Folder {
    $folder = Folder::loadByItemAndConfigEntityTypeId($component_id, Component::ENTITY_TYPE_ID);
    self::assertInstanceOf(Folder::class, $folder);
    return $folder;
  }

  /**
   * Asserts the resolved visibility of a Component in the list response.
   */
  private function assertListedVisibility(string $component_id, ?bool $own, bool $hidden, EditModeVisibilityOriginEnum $from, EditModeDefaultEnum $default): void {
    $listed = $this->listComponents()[$component_id];
    self::assertSame($own, $listed[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    self::assertSame([
      'hidden' => $hidden,
      'from' => $from->value,
      'default' => $default->value,
    ], $listed[EditModeVisibility::CLIENT_SIDE_KEY]);
  }

  private function listComponents(): array {
    return self::decodeResponse($this->request(Request::create('/canvas/api/v0/config/component')));
  }

  private function listFolders(): array {
    return self::decodeResponse($this->request(Request::create('/canvas/api/v0/config/folder')));
  }

  /**
   * The setting is optional, unversioned, and changeable via the HTTP API.
   */
  public function testHideAndShow(): void {
    $this->setUpUser(Component::ADMIN_PERMISSION);
    $component = self::loadComponent();
    $original_versions = $component->getVersions();
    $original_active_version = $component->getActiveVersion();

    // Follows its Folder by default, and not stored.
    self::assertNull($component->getHiddenInEditMode());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $component->toArray());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.component.' . self::COMPONENT_ID)->getRawData());
    $this->assertListedVisibility(self::COMPONENT_ID, NULL, FALSE, EditModeVisibilityOriginEnum::Default, EditModeDefaultEnum::Shown);

    // Hide it.
    $body = $this->patchComponent(TRUE);
    self::assertSame(self::COMPONENT_ID, $body['id']);
    self::assertTrue($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    self::assertTrue($body[EditModeVisibility::CLIENT_SIDE_KEY]['hidden']);
    $component = self::loadComponent();
    self::assertTrue($component->getHiddenInEditMode());
    self::assertTrue($this->config('canvas.component.' . self::COMPONENT_ID)->get(EditModeVisibilityInterface::PROPERTY));
    self::assertCount(0, $component->getTypedData()->validate());
    // It is not versioned: no new version was created.
    self::assertSame($original_versions, $component->getVersions());
    self::assertSame($original_active_version, $component->getActiveVersion());
    $this->assertListedVisibility(self::COMPONENT_ID, TRUE, TRUE, EditModeVisibilityOriginEnum::Item, EditModeDefaultEnum::Shown);

    // Discovering components again keeps the choice.
    $this->generateComponentConfig();
    self::assertTrue(self::loadComponent()->getHiddenInEditMode());

    // Show it: FALSE is stored too, so it can be shown in a hidden Folder.
    $body = $this->patchComponent(FALSE);
    self::assertFalse($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    $component = self::loadComponent();
    self::assertFalse($component->getHiddenInEditMode());
    self::assertFalse($this->config('canvas.component.' . self::COMPONENT_ID)->get(EditModeVisibilityInterface::PROPERTY));
    self::assertCount(0, $component->getTypedData()->validate());
    $this->assertListedVisibility(self::COMPONENT_ID, FALSE, FALSE, EditModeVisibilityOriginEnum::Item, EditModeDefaultEnum::Shown);

    // Follow its Folder again: the key is no longer stored.
    $body = $this->patchComponent(NULL);
    self::assertNull($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    $component = self::loadComponent();
    self::assertNull($component->getHiddenInEditMode());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.component.' . self::COMPONENT_ID)->getRawData());
    self::assertSame($original_versions, $component->getVersions());
  }

  /**
   * Visibility resolves from the item, then its Folder, then its source.
   */
  public function testResolution(): void {
    $this->setUpUser(Component::ADMIN_PERMISSION, Folder::ADMIN_PERMISSION);

    // Core's "System" blocks are hidden by default; other blocks are shown.
    $system_block = 'block.system_messages_block';
    self::assertSame(EditModeDefaultEnum::Hidden, Component::load($system_block)?->getDefaultEditModeVisibility());
    $this->assertListedVisibility($system_block, NULL, TRUE, EditModeVisibilityOriginEnum::Default, EditModeDefaultEnum::Hidden);
    $menu_block = 'block.system_menu_block.main';
    self::assertSame(EditModeDefaultEnum::Shown, Component::load($menu_block)?->getDefaultEditModeVisibility());
    $this->assertListedVisibility($menu_block, NULL, FALSE, EditModeVisibilityOriginEnum::Default, EditModeDefaultEnum::Shown);
    // An item can be shown against its source default.
    $this->patchComponent(FALSE, $system_block);
    $this->assertListedVisibility($system_block, FALSE, FALSE, EditModeVisibilityOriginEnum::Item, EditModeDefaultEnum::Hidden);

    // A Folder's setting applies to its items that have none of their own.
    $folder = self::loadFolderOf(self::COMPONENT_ID);
    self::assertNull($folder->getHiddenInEditMode());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.folder.' . $folder->id())->getRawData());
    $body = $this->patchFolder($folder, TRUE);
    self::assertTrue($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    $folder = self::loadFolderOf(self::COMPONENT_ID);
    self::assertTrue($folder->getHiddenInEditMode());
    self::assertTrue($this->config('canvas.folder.' . $folder->id())->get(EditModeVisibilityInterface::PROPERTY));
    self::assertCount(0, $folder->getTypedData()->validate());
    $this->assertListedVisibility(self::COMPONENT_ID, NULL, TRUE, EditModeVisibilityOriginEnum::Folder, EditModeDefaultEnum::Shown);
    self::assertTrue($this->listFolders()[$folder->id()][EditModeVisibilityInterface::CLIENT_SIDE_KEY]);

    // The item's own setting wins over its Folder's.
    $this->patchComponent(FALSE);
    $this->assertListedVisibility(self::COMPONENT_ID, FALSE, FALSE, EditModeVisibilityOriginEnum::Item, EditModeDefaultEnum::Shown);
    $this->patchComponent(NULL);
    $this->assertListedVisibility(self::COMPONENT_ID, NULL, TRUE, EditModeVisibilityOriginEnum::Folder, EditModeDefaultEnum::Shown);

    // A Folder can also show items that are hidden by default.
    $this->patchComponent(NULL, $system_block);
    $system_folder = self::loadFolderOf($system_block);
    $this->patchFolder($system_folder, FALSE);
    self::assertFalse($this->config('canvas.folder.' . $system_folder->id())->get(EditModeVisibilityInterface::PROPERTY));
    $this->assertListedVisibility($system_block, NULL, FALSE, EditModeVisibilityOriginEnum::Folder, EditModeDefaultEnum::Hidden);

    // Without a Folder setting, items follow their source default again.
    $this->patchFolder($folder, NULL);
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.folder.' . $folder->id())->getRawData());
    $this->assertListedVisibility(self::COMPONENT_ID, NULL, FALSE, EditModeVisibilityOriginEnum::Default, EditModeDefaultEnum::Shown);

    // Components that only make sense in page templates are never offered,
    // whatever the item or its Folder says.
    self::assertSame(
      ['hidden' => TRUE, 'from' => 'default', 'default' => 'never'],
      EditModeVisibility::resolve(FALSE, FALSE, EditModeDefaultEnum::Never)->toClientSide(),
    );
    $this->installConfig(['canvas']);
    $marker = Component::load('marker.page_content');
    self::assertInstanceOf(Component::class, $marker);
    self::assertSame(EditModeDefaultEnum::Never, $marker->getDefaultEditModeVisibility());
    $marker->setHiddenInEditMode(FALSE);
    self::assertTrue($marker->resolveEditModeVisibility()->hidden);
  }

  /**
   * Only users who may administer components may change an item's setting.
   *
   * Only users who may administer folders may change a Folder's.
   */
  public function testAccess(): void {
    $this->setUpUser();
    try {
      $this->patchComponent(TRUE);
      $this->fail('Expected an access denied exception.');
    }
    catch (AccessDeniedHttpException) {
      // Expected.
    }
    self::assertNull(self::loadComponent()->getHiddenInEditMode());

    $this->setUpUser(Component::ADMIN_PERMISSION);
    try {
      $this->patchFolder(self::loadFolderOf(self::COMPONENT_ID), TRUE);
      $this->fail('Expected an access denied exception.');
    }
    catch (AccessDeniedHttpException) {
      // Expected.
    }
    self::assertNull(self::loadFolderOf(self::COMPONENT_ID)->getHiddenInEditMode());
  }

}
