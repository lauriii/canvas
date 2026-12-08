<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\EditModeVisibilityInterface;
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
 */
#[CoversClass(Component::class)]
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

  private function patchComponent(bool $hidden): array {
    $url = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Component::ENTITY_TYPE_ID,
      'canvas_config_entity' => self::COMPONENT_ID,
    ])->toString();
    $request = Request::create($url, method: 'PATCH', content: \json_encode([EditModeVisibilityInterface::CLIENT_SIDE_KEY => $hidden], JSON_THROW_ON_ERROR));
    $request->headers->set('Content-Type', 'application/json');
    $response = $this->request($request);
    self::assertSame(200, $response->getStatusCode());
    return self::decodeResponse($response);
  }

  private function listComponents(): array {
    return self::decodeResponse($this->request(Request::create('/canvas/api/v0/config/component')));
  }

  /**
   * The setting is optional, unversioned, and changeable via the HTTP API.
   */
  public function testHideAndShow(): void {
    $this->setUpUser(Component::ADMIN_PERMISSION);
    $component = self::loadComponent();
    $original_versions = $component->getVersions();
    $original_active_version = $component->getActiveVersion();

    // Offered in Edit mode by default, and not stored.
    self::assertFalse($component->isHiddenInEditMode());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $component->toArray());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.component.' . self::COMPONENT_ID)->getRawData());
    self::assertFalse($this->listComponents()[self::COMPONENT_ID][EditModeVisibilityInterface::CLIENT_SIDE_KEY]);

    // Hide it.
    $body = $this->patchComponent(TRUE);
    self::assertSame(self::COMPONENT_ID, $body['id']);
    self::assertTrue($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    $component = self::loadComponent();
    self::assertTrue($component->isHiddenInEditMode());
    self::assertTrue($this->config('canvas.component.' . self::COMPONENT_ID)->get(EditModeVisibilityInterface::PROPERTY));
    self::assertCount(0, $component->getTypedData()->validate());
    // It is not versioned: no new version was created.
    self::assertSame($original_versions, $component->getVersions());
    self::assertSame($original_active_version, $component->getActiveVersion());
    self::assertTrue($this->listComponents()[self::COMPONENT_ID][EditModeVisibilityInterface::CLIENT_SIDE_KEY]);

    // Discovering components again keeps the choice.
    $this->generateComponentConfig();
    self::assertTrue(self::loadComponent()->isHiddenInEditMode());

    // Show it again: the key is no longer stored.
    $body = $this->patchComponent(FALSE);
    self::assertFalse($body[EditModeVisibilityInterface::CLIENT_SIDE_KEY]);
    $component = self::loadComponent();
    self::assertFalse($component->isHiddenInEditMode());
    self::assertArrayNotHasKey(EditModeVisibilityInterface::PROPERTY, $this->config('canvas.component.' . self::COMPONENT_ID)->getRawData());
    self::assertSame($original_versions, $component->getVersions());
  }

  /**
   * Only users who may administer components may change the setting.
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
    self::assertFalse(self::loadComponent()->isHiddenInEditMode());
  }

}
