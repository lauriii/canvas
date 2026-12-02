<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Hook\FieldUiHooks;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\Component\Render\MarkupInterface;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\Display\EntityViewDisplayInterface;
use Drupal\Core\Entity\EntityFormInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Messenger\MessengerInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\StringTranslation\TranslationInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests the FieldUiHooks for canvas CTA display logic.
 */
#[Group('canvas')]
#[CoversClass(FieldUiHooks::class)]
#[RunTestsInSeparateProcesses]
final class FieldUiHooksTest extends CanvasKernelTestBase {

  use ContentTypeCreationTrait;
  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'node',
    'field',
  ];

  /**
   * The entity type manager service.
   */
  private EntityTypeManagerInterface $entityTypeManager;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('node');
    $this->installConfig(['node']);
    // Create user 1, which has special admin privileges that could interfere
    // with access tests.
    // @todo Remove in https://www.drupal.org/node/540008.
    $this->createUser();
    $this->entityTypeManager = $this->container->get(EntityTypeManagerInterface::class);
  }

  /**
   * Tests the canvas CTA display on entity view display edit form.
   *
   * @param array<int, string> $permissions
   *   The permissions to assign to the test user.
   * @param bool $cta_should_exist
   *   Whether the CTA message should be displayed.
   * @param string $entity_type
   *   The content entity type ID (e.g., 'node').
   * @param string $bundle
   *   The content entity bundle (e.g., 'article').
   * @param bool $create_template
   *   Whether to create a content template.
   * @param string $view_mode
   *   The view mode of the display being edited.
   */
  #[DataProvider('viewDisplayEditFormAlterDataProvider')]
  public function testEntityViewDisplayEditFormAlter(
    array $permissions,
    bool $cta_should_exist,
    string $entity_type,
    string $bundle,
    bool $create_template,
    string $view_mode,
  ): void {
    if ($entity_type === 'node') {
      $this->createContentType(['type' => $bundle]);
    }
    if ($create_template) {
      $this->createContentTemplate($entity_type, $bundle, 'full');
    }

    $user = $this->createUser($permissions);
    self::assertInstanceOf(AccountInterface::class, $user);
    $this->setCurrentUser($user);

    $form = [];
    $form_state = $this->createMock(FormStateInterface::class);
    $form_object = $this->createMock(EntityFormInterface::class);
    $messenger = $this->createMock(MessengerInterface::class);
    $view_display = $this->createMock(EntityViewDisplayInterface::class);
    $view_display->method('getTargetEntityTypeId')->willReturn($entity_type);
    $view_display->method('getTargetBundle')->willReturn($bundle);
    $view_display->method('getMode')->willReturn($view_mode);

    if ($cta_should_exist) {
      $messenger->expects($this->once())
        ->method('addMessage')
        ->with(
          $this->callback(function ($message): bool {
            self::assertIsArray($message);
            $required_keys = ['#theme', '#icon', '#title', '#description', '#url', '#link_title'];
            foreach ($required_keys as $key) {
              self::assertArrayHasKey($key, $message);
            }
            $expected_text = [
              '#title' => 'New: Design with Drupal Canvas',
              '#link_title' => 'Create with Canvas',
            ];
            foreach ($expected_text as $key => $title) {
              self::assertInstanceOf(MarkupInterface::class, $message[$key]);
              self::assertSame($title, (string) $message[$key]);
            }
            return TRUE;
          }),
          $this->callback(function ($type): bool {
            self::assertSame('canvas_cta', $type);
            return TRUE;
          })
        );
    }
    else {
      $messenger->expects($this->never())
        ->method('addMessage');
    }

    $form_object->method('getEntity')
      ->willReturn($view_display);
    $form_state->method('getFormObject')
      ->willReturn($form_object);

    $field_ui_hooks = new FieldUiHooks(
      $messenger,
      $this->container->get(EntityTypeManagerInterface::class),
      $this->container->get(TranslationInterface::class),
    );
    $field_ui_hooks->formEntityViewDisplayEditFormAlter($form, $form_state);
  }

  /**
   * Data provider for testEntityViewDisplayEditFormAlter.
   *
   * @return array<string, array<string, mixed>>
   *   Test cases with permissions, expected CTA display, and entity parameters.
   */
  public static function viewDisplayEditFormAlterDataProvider(): array {
    return [
      'permission with template not present' => [
        'permissions' => [ContentTemplate::ADMIN_PERMISSION],
        'cta_should_exist' => TRUE,
        'create_template' => FALSE,
        'entity_type' => 'node',
        'bundle' => 'article',
        'view_mode' => 'default',
      ],
      'permission with at-least one template present' => [
        'permissions' => [ContentTemplate::ADMIN_PERMISSION],
        'cta_should_exist' => FALSE,
        'create_template' => TRUE,
        'entity_type' => 'node',
        'bundle' => 'article',
        'view_mode' => 'default',
      ],
      // The CTA is shown on the form of every view mode, not only the default.
      'permission with template not present, non-default view mode' => [
        'permissions' => [ContentTemplate::ADMIN_PERMISSION],
        'cta_should_exist' => TRUE,
        'create_template' => FALSE,
        'entity_type' => 'node',
        'bundle' => 'article',
        'view_mode' => 'teaser',
      ],
      'permission with template not present, bundleless entity type' => [
        'permissions' => [ContentTemplate::ADMIN_PERMISSION],
        'cta_should_exist' => TRUE,
        'create_template' => FALSE,
        'entity_type' => 'user',
        'bundle' => 'user',
        'view_mode' => 'default',
      ],
      // `path_alias` has no `field_ui_base_route`, so it cannot have templates.
      'permission but entity type does not support templates' => [
        'permissions' => [ContentTemplate::ADMIN_PERMISSION],
        'cta_should_exist' => FALSE,
        'create_template' => FALSE,
        'entity_type' => 'path_alias',
        'bundle' => 'path_alias',
        'view_mode' => 'default',
      ],
      'no permission with template not present' => [
        'permissions' => [],
        'cta_should_exist' => FALSE,
        'create_template' => TRUE,
        'entity_type' => 'node',
        'bundle' => 'article',
        'view_mode' => 'default',
      ],
      'no permission with at-least one template present' => [
        'permissions' => [],
        'cta_should_exist' => FALSE,
        'create_template' => TRUE,
        'entity_type' => 'node',
        'bundle' => 'article',
        'view_mode' => 'default',
      ],
    ];
  }

  /**
   * Tests that the label of slot fields is locked in Manage fields.
   *
   * @param string $field_name
   *   The name of the field being edited.
   * @param string $field_type
   *   The type of the field being edited.
   * @param bool $expect_disabled
   *   Whether the label element is expected to be disabled.
   */
  #[DataProvider('fieldConfigEditFormAlterDataProvider')]
  public function testFieldConfigEditFormAlter(string $field_name, string $field_type, bool $expect_disabled): void {
    $this->createContentType(['type' => 'article']);
    FieldStorageConfig::create([
      'field_name' => $field_name,
      'entity_type' => 'node',
      'type' => $field_type,
    ])->save();
    $field = FieldConfig::create([
      'field_name' => $field_name,
      'entity_type' => 'node',
      'bundle' => 'article',
      'label' => 'Slot 001',
    ]);
    $field->save();

    $form = ['label' => ['#type' => 'textfield']];
    $form_object = $this->createMock(EntityFormInterface::class);
    $form_object->method('getEntity')->willReturn($field);
    $form_state = $this->createMock(FormStateInterface::class);
    $form_state->method('getFormObject')->willReturn($form_object);

    $field_ui_hooks = new FieldUiHooks(
      $this->createMock(MessengerInterface::class),
      $this->entityTypeManager,
      $this->container->get(TranslationInterface::class),
    );
    $field_ui_hooks->formFieldConfigEditFormAlter($form, $form_state);

    if ($expect_disabled) {
      self::assertTrue($form['label']['#disabled']);
      self::assertInstanceOf(MarkupInterface::class, $form['label']['#description']);
      self::assertStringContainsString('Canvas', (string) $form['label']['#description']);
    }
    else {
      self::assertSame(['#type' => 'textfield'], $form['label']);
    }
  }

  /**
   * Data provider for testFieldConfigEditFormAlter.
   *
   * @return array<string, array{string, string, bool}>
   *   Test cases with the field name, the field type and whether the label must
   *   be disabled.
   */
  public static function fieldConfigEditFormAlterDataProvider(): array {
    return [
      'slot field' => ['canvas_slot_001', ComponentTreeItem::PLUGIN_ID, TRUE],
      'component tree field without the slot field prefix' => ['field_canvas_body', ComponentTreeItem::PLUGIN_ID, FALSE],
      'prefixed field of another type' => ['canvas_slot_001', 'string', FALSE],
      'regular field' => ['field_body_text', 'string', FALSE],
    ];
  }

  /**
   * Creates a content template entity.
   *
   * @param string $entity_type_id
   *   The entity type ID.
   * @param string $bundle
   *   The bundle.
   * @param string $view_mode_id
   *   The view mode ID.
   * @param bool $status
   *   The content template status.
   *
   * @return \Drupal\Core\Config\Entity\ConfigEntityInterface
   *   The created content template.
   */
  private function createContentTemplate(string $entity_type_id, string $bundle, string $view_mode_id, bool $status = FALSE): ConfigEntityInterface {
    $content_template_storage = $this->entityTypeManager->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    $template = $content_template_storage->create([
      'id' => "$entity_type_id.$bundle.$view_mode_id",
      'content_entity_type_id' => $entity_type_id,
      'content_entity_type_bundle' => $bundle,
      'content_entity_type_view_mode' => $view_mode_id,
      'component_tree' => [],
      'status' => $status,
    ]);
    self::assertInstanceOf(ConfigEntityInterface::class, $template);
    $template->save();

    return $template;
  }

}
