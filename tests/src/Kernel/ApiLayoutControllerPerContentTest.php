<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\Access\ComponentTreeEditAccessCheck;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\CanvasUriDefinitions;
use Drupal\canvas\Controller\ApiContentControllers;
use Drupal\canvas\Controller\ApiLayoutController;
use Drupal\canvas\Editor\RefusalCode;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentInterface;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Entity\PageRegion;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Exception\RefusalException;
use Drupal\canvas\Plugin\Canvas\ComponentSource\Marker;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Plugin\Menu\ContentTemplateLayoutTask;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\SampleEntityGenerator;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Access\AccessManagerInterface;
use Drupal\Core\Access\AccessResultReasonInterface;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\Entity\ConfigEntityStorageInterface;
use Drupal\Core\Entity\EntityPublishedInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Routing\RouteBuilderInterface;
use Drupal\Core\Routing\RouteMatch;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Session\AccountProxyInterface;
use Drupal\Core\Url;
use Drupal\entity_test\Entity\EntityTest;
use Drupal\field\Entity\FieldConfig;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\language\Entity\ContentLanguageSettings;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Route;

/**
 * Tests the Layout API in per-content mode (exposed slots).
 *
 * Covers the slot-scoped GET (one editable node per exposed slot, slot
 * metadata, override state, and default-content side-channel), the per-slot
 * write (PATCH/POST), and the merged per-content preview with inert chrome.
 *
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::get
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::patch
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('#slow')]
final class ApiLayoutControllerPerContentTest extends ApiLayoutControllerTestBase {

  use AutoSaveRequestTestTrait;
  use CanvasFieldCreationTrait;
  use CanvasFieldTrait;

  private const string BUNDLE = 'templated';
  // The exposed slot is backed by its own component_tree field; the field
  // machine name is the slot's key everywhere on the wire.
  private const string SLOT_FIELD = 'canvas_slot_main';
  private const string HOST_UUID = '11111111-1111-4111-8111-111111111111';

  /**
   * The active version of the exposed-slot host component (props-slots).
   */
  private string $hostVersion;

  /**
   * The active version of the entity content component (props-no-slots).
   */
  private string $contentVersion;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->container->get(ModuleInstallerInterface::class)->install(['system', 'block', 'user']);
    $this->container->get(ThemeInstallerInterface::class)->install(['stark']);
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.theme')->set('default', 'stark')->save();

    // @todo Refactor this away in https://www.drupal.org/project/canvas/issues/3531679
    (new CanvasTestSetup())->setup(TRUE);

    $host_component = Component::load('sdc.canvas_test_sdc.props-slots');
    self::assertInstanceOf(Component::class, $host_component);
    $this->hostVersion = $host_component->getActiveVersion();
    $content_component = Component::load('sdc.canvas_test_sdc.props-no-slots');
    self::assertInstanceOf(Component::class, $content_component);
    $this->contentVersion = $content_component->getActiveVersion();

    // A dedicated bundle so per-content mode does not affect the shared article
    // entities used by the other Layout API tests.
    NodeType::create(['type' => self::BUNDLE, 'name' => 'Templated'])->save();
    // The exposed slot's backing component_tree field on the bundle.
    $this->createComponentTreeField('node', self::BUNDLE, self::SLOT_FIELD);

    ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => self::BUNDLE,
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => self::HOST_UUID,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => $this->hostVersion,
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:' . self::BUNDLE . '␝title␞␟value',
            ],
          ],
        ],
      ],
      // Keyed by the backing field machine name.
      'exposed_slots' => [
        self::SLOT_FIELD => [
          'component_uuid' => self::HOST_UUID,
          'slot_name' => 'the_body',
          'label' => 'Main content',
        ],
      ],
    ])->setStatus(TRUE)->save();

    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content']);
  }

  /**
   * Creates a templated node, optionally with per-entity slot content.
   *
   * @param array<int, array<string, mixed>> $slot_content
   *   Raw component tree rows for the exposed slot's backing field (an ordinary
   *   tree: roots have an empty parent_uuid and empty slot).
   */
  private static function createTemplatedNode(array $slot_content = []): NodeInterface {
    $node = Node::create([
      'type' => self::BUNDLE,
      'title' => 'A templated node',
      self::SLOT_FIELD => $slot_content,
    ]);
    $node->save();
    return $node;
  }

  /**
   * Returns an override row: a static-heading component, an ordinary slot root.
   */
  private function overrideRow(string $uuid, string $heading): array {
    return [
      'uuid' => $uuid,
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'component_version' => $this->contentVersion,
      'inputs' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'value' => $heading,
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
  }

  /**
   * Returns the prop source linking a prop to the host entity's title.
   *
   * @return array{sourceType: string, expression: string}
   */
  private static function titleLink(): array {
    return [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:' . self::BUNDLE . '␝title␞␟value',
    ];
  }

  /**
   * Returns a template default row: a component placed in the exposed slot.
   *
   * @param array<string, mixed> $inputs
   *   The component's inputs.
   */
  private function defaultRow(string $uuid, array $inputs): array {
    return [
      'uuid' => $uuid,
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'component_version' => $this->contentVersion,
      'parent_uuid' => self::HOST_UUID,
      'slot' => 'the_body',
      'inputs' => $inputs,
    ];
  }

  /**
   * Rebuilds the template with default content inside the exposed slot.
   *
   * @param array<int, array<string, mixed>> $rows
   *   Component tree rows, see ::defaultRow().
   */
  private static function addSlotDefaults(array $rows): void {
    $template = self::loadTemplate();
    $template->set('component_tree', [...$template->get('component_tree'), ...$rows])->save();
  }

  /**
   * The GET serves slot-scoped nodes, slot metadata, and inert-chrome HTML.
   */
  public function testMergedGetShapeAndPreview(): void {
    $override_uuid = '22222222-2222-4222-8222-222222222222';
    $node = self::createTemplatedNode([$this->overrideRow($override_uuid, "Now we're cooking!")]);

    $response = $this->request(Request::create($this->getLayoutUrl($node)->toString()));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $json = self::decodeResponse($response);

    // Exposed slot metadata (top-level).
    self::assertSame([
      self::SLOT_FIELD => [
        'label' => 'Main content',
        'slotName' => 'the_body',
        'componentUuid' => self::HOST_UUID,
      ],
    ], $json['exposedSlots']);

    // Per-slot override state (top-level): the entity overrides the slot with
    // real content, so it is overridden but not empty.
    self::assertSame([
      self::SLOT_FIELD => ['overridden' => TRUE, 'empty' => FALSE],
    ], $json['slotOverrides']);

    // The exposed slot's default content, as data for the override fork: the
    // template's slot is empty here, so there is no default.
    self::assertSame([self::SLOT_FIELD => NULL], $json['slotDefaults']);

    // The entity's own edit form, for the editor's Content tab.
    self::assertSame($node->toUrl('edit-form')->toString(), $json['editFormUrl']);

    // The applicable template's identity. There is no template editor link:
    // this user may edit the entity, but not its template.
    self::assertSame([
      'entityType' => 'node',
      'bundle' => self::BUNDLE,
      'viewMode' => 'full',
      'viewModeLabel' => 'Full content',
    ], $json['contentTemplate']);

    // The layout is one region-like node per exposed slot, keyed by the
    // backing field. Template chrome is not part of the layout at all, and
    // the entity's content sits at the node's root.
    self::assertCount(1, $json['layout']);
    $slot_node = $json['layout'][0];
    self::assertSame('region', $slot_node['nodeType']);
    self::assertSame(self::SLOT_FIELD, $slot_node['id']);
    self::assertSame('Main content', $slot_node['name']);
    self::assertCount(1, $slot_node['components']);
    self::assertSame($override_uuid, $slot_node['components'][0]['uuid']);
    self::assertArrayNotHasKey('editable', $slot_node['components'][0]);
    self::assertArrayNotHasKey(self::HOST_UUID, $json['model']);

    // The merged preview renders both the template chrome (node title) and the
    // per-entity override content.
    self::assertStringContainsString('A templated node', (string) $json['html']);
    self::assertStringContainsString("Now we&#039;re cooking!", (string) $json['html']);
    // Chrome renders as inert markup: no component wrapper markers for the
    // template-owned host, while the exposed slot's marker (emitted by the
    // chrome's own Twig) and the entity content's markers keep working.
    self::assertStringNotContainsString('canvas-start-' . self::HOST_UUID, (string) $json['html']);
    self::assertStringContainsString('canvas-slot-start-' . self::HOST_UUID . '/the_body', (string) $json['html']);
    self::assertStringContainsString("canvas-start-$override_uuid", (string) $json['html']);

    // The chrome's props that print an entity field map to that field, and
    // the preview marks where the chrome prints them.
    self::assertSame([
      self::HOST_UUID => [
        'heading' => ['fieldName' => 'title', 'label' => 'Title'],
      ],
    ], $json['templateFieldProps']);
    self::assertStringContainsString('<!-- canvas-prop-start-' . self::HOST_UUID . '/heading -->', (string) $json['html']);

    // A user who may also edit the template gets the template editor link,
    // previewing this entity.
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', ContentTemplate::ADMIN_PERMISSION]);
    $json = self::decodeResponse($this->request(Request::create($this->getLayoutUrl($node)->toString())));
    self::assertSame([
      CanvasUriDefinitions::LINK_REL_EDIT => '/canvas/template/node/' . self::BUNDLE . '/full/' . $node->id(),
    ], $json['contentTemplate']['links']);
  }

  /**
   * The template editor reports the preview entity's slot overrides.
   */
  public function testTemplateEditorReportsPreviewSlotOverrides(): void {
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', ContentTemplate::ADMIN_PERMISSION]);
    $template = ContentTemplate::load('node.' . self::BUNDLE . '.full');
    self::assertInstanceOf(ContentTemplate::class, $template);

    // The bundle has no content yet: the unsaved sample entity has no slot
    // content, so the template default shows.
    $sample_url = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $template->id(),
      'preview_entity' => SampleEntityGenerator::PREVIEW_ENTITY_ID,
    ])->toString();
    $json = self::decodeResponse($this->request(Request::create($sample_url)));
    self::assertSame([
      self::SLOT_FIELD => ['overridden' => FALSE, 'empty' => FALSE],
    ], $json['previewSlotOverrides']);
    self::assertTrue($this->container->get(SampleEntityGenerator::class)->get('node', self::BUNDLE)->get(self::SLOT_FIELD)->isEmpty());
    // The bundle is not translatable, so its template may link to patterns.
    self::assertSame(['link' => TRUE], $json['capabilities']['patterns']);

    // A preview entity that inherits the template default.
    $this->previewEntity = self::createTemplatedNode();
    $json = self::decodeResponse($this->request(Request::create($this->getLayoutUrl($template)->toString())));
    self::assertSame([
      self::SLOT_FIELD => ['overridden' => FALSE, 'empty' => FALSE],
    ], $json['previewSlotOverrides']);
    // The template editor stays out of per-content mode.
    self::assertArrayNotHasKey('slotOverrides', $json);

    // A preview entity that overrides the slot: the preview shows its content,
    // which the template's layout lacks.
    $override_uuid = '22222222-2222-4222-8222-222222222222';
    $this->previewEntity = self::createTemplatedNode([$this->overrideRow($override_uuid, 'Overridden')]);
    $url = $this->getLayoutUrl($template)->toString();
    $response = $this->request(Request::create($url));
    $json = self::decodeResponse($response);
    self::assertSame([
      self::SLOT_FIELD => ['overridden' => TRUE, 'empty' => FALSE],
    ], $json['previewSlotOverrides']);
    self::assertStringContainsString("canvas-start-$override_uuid", (string) $json['html']);

    // Disabling editing on the slot: the POST response reports the new state.
    $post = \json_decode($this->filterLayoutForPost((string) $response->getContent()), TRUE);
    $post['exposed_slots'] = [];
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    $json = self::decodeResponse($response);
    self::assertSame([], $json['previewSlotOverrides']);
    // An empty map is a JSON object, not an array.
    self::assertStringContainsString('"previewSlotOverrides":{}', (string) $response->getContent());
    self::assertStringNotContainsString("canvas-start-$override_uuid", (string) $json['html']);
  }

  /**
   * A node without slot content inherits the default: not overridden.
   */
  public function testMergedGetInheritedSlot(): void {
    $node = self::createTemplatedNode();

    $json = self::decodeResponse($this->request(Request::create($this->getLayoutUrl($node)->toString())));
    self::assertSame([
      self::SLOT_FIELD => ['overridden' => FALSE, 'empty' => FALSE],
    ], $json['slotOverrides']);

    // The exposed slot is its own empty layout node; no chrome anywhere.
    self::assertCount(1, $json['layout']);
    self::assertSame(self::SLOT_FIELD, $json['layout'][0]['id']);
    self::assertSame([], $json['layout'][0]['components']);
  }

  /**
   * A slot whose template default has content ships that default as data.
   */
  public function testMergedGetShipsSlotDefaults(): void {
    $default_uuid = '77777777-7777-4777-8777-777777777777';
    $linked_default_uuid = '88888888-8888-4888-8888-888888888888';
    self::addSlotDefaults([
      $this->defaultRow($default_uuid, [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'value' => 'Default content',
          'expression' => 'ℹ︎string␟value',
        ],
      ]),
      $this->defaultRow($linked_default_uuid, ['heading' => self::titleLink()]),
    ]);

    $node = self::createTemplatedNode();
    $json = self::decodeResponse($this->request(Request::create($this->getLayoutUrl($node)->toString())));

    // The default is data for the override fork, not editable layout: the slot
    // node stays empty, and the default's UUID appears nowhere in the layout
    // or model.
    self::assertSame([], $json['layout'][0]['components']);
    self::assertArrayNotHasKey($default_uuid, $json['model']);
    $default = $json['slotDefaults'][self::SLOT_FIELD];
    self::assertIsArray($default);
    self::assertCount(2, $default['layout']);
    self::assertSame($default_uuid, $default['layout'][0]['uuid']);
    self::assertArrayHasKey($default_uuid, $default['model']);
    self::assertSame($linked_default_uuid, $default['layout'][1]['uuid']);
    self::assertSame('static:field_item:string', $default['model'][$linked_default_uuid]['source']['heading']['sourceType']);
    self::assertSame('A templated node', $default['model'][$linked_default_uuid]['resolved']['heading']);
    // The default renders in the preview as inert chrome (no markers).
    self::assertStringContainsString('Default content', (string) $json['html']);
    self::assertStringNotContainsString("canvas-start-$default_uuid", (string) $json['html']);
    // The default's static prop prints no entity field, so it is not mapped.
    self::assertSame([self::HOST_UUID], \array_keys($json['templateFieldProps']));
  }

  /**
   * Overriding a slot whose template default has a linked prop publishes.
   */
  public function testOverridingSlotDefaultWithLinkedPropPublishes(): void {
    $this->setUpCurrentUser([], [
      'edit any ' . self::BUNDLE . ' content',
      'access content',
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    $default_uuid = '77777777-7777-4777-8777-777777777777';
    self::addSlotDefaults([$this->defaultRow($default_uuid, ['heading' => self::titleLink()])]);
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    // Fork the default the way the client does: copy it under a fresh UUID.
    $get = self::decodeResponse($this->request(Request::create($url)));
    $default = $get['slotDefaults'][self::SLOT_FIELD];
    $fork_uuid = '99999999-9999-4999-8999-999999999999';
    $post = $this->postBodyFrom($get);
    $post['model'] = [$fork_uuid => $default['model'][$default_uuid]];
    $post['layout'][0]['components'] = [
      ['uuid' => $fork_uuid] + $default['layout'][0],
    ];
    $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));

    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame(['message' => 'Successfully published 1 item.'], \json_decode((string) $response->getContent(), TRUE));

    $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->resetCache();
    $published = Node::load($node->id());
    self::assertInstanceOf(NodeInterface::class, $published);
    $item = $published->get(self::SLOT_FIELD)->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame($fork_uuid, $item->getUuid());
    self::assertSame(['heading' => 'A templated node'], $item->getInputs());
  }

  /**
   * PATCH rejects template-owned targets and writes entity-owned components.
   */
  public function testPatchGuardAndWriteThrough(): void {
    $override_uuid = '22222222-2222-4222-8222-222222222222';
    $node = self::createTemplatedNode([$this->overrideRow($override_uuid, 'Original content')]);
    $url = $this->getLayoutUrl($node)->toString();

    // PATCH a template-owned component: it does not exist in the per-entity
    // editable layout at all, so it is simply not found.
    $reject_body = [
      'componentInstanceUuid' => self::HOST_UUID,
      'componentType' => 'sdc.canvas_test_sdc.props-slots@' . $this->hostVersion,
      'model' => ['source' => [], 'resolved' => []],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()]);
    try {
      $this->request(Request::create($url, method: 'PATCH', content: \json_encode($reject_body, JSON_THROW_ON_ERROR)));
      self::fail('Expected NotFoundHttpException for a template-owned target.');
    }
    catch (NotFoundHttpException) {
      // The template-owned UUID is unaddressable per-entity.
    }

    // PATCH the entity-owned override component: writes through to the slot
    // field's auto-save.
    $patch_body = [
      'componentInstanceUuid' => $override_uuid,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'model' => [
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
        'resolved' => ['heading' => 'Patched content'],
      ],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()]);
    $response = $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch_body, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());

    // The auto-saved node's slot field holds only the (updated) override row.
    $draft = $this->getAutoSaveDraft($node);
    $field = $draft->get(self::SLOT_FIELD);
    self::assertInstanceOf(ComponentTreeItemList::class, $field);
    self::assertCount(1, $field);
    $item = $field->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame($override_uuid, $item->getUuid());
    self::assertNull($item->getParentUuid());
    self::assertNull($item->getSlot());
    self::assertStringContainsString('Patched content', (string) \json_encode($item->getInputs(), JSON_THROW_ON_ERROR));
  }

  /**
   * POST writes each submitted slot node into its backing field.
   */
  public function testPostWritesSlotFields(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    // The inherited slot has no override yet.
    $get = self::decodeResponse($this->request(Request::create($url)));
    self::assertFalse($get['slotOverrides'][self::SLOT_FIELD]['overridden']);

    // Add an entity-owned component into the exposed slot's node and POST the
    // per-slot layout back.
    $new_uuid = '33333333-3333-4333-8333-333333333333';
    $post = $this->postBodyFrom($get);
    // The inherited slot round-trips an empty model (encoded as an object).
    $post['model'] = [];
    $post['model'][$new_uuid] = [
      'resolved' => ['heading' => 'Filled by the editor'],
      'source' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
    $post['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $new_uuid,
      'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'slots' => [],
      // Dropped: the user lacks the "use component styles" permission.
      'styles' => ['spacing' => 'large'],
    ];
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    // Asserted explicitly: the response schema does not require the key.
    self::assertSame(
      [$new_uuid => ['styles' => [], 'reason' => 'new_instance']],
      self::decodeResponse($response)['stylesRestored'] ?? NULL,
    );

    // Round-trip: the auto-saved slot field contains only the entity content,
    // as an ordinary root (empty parent_uuid, empty slot); the host is absent.
    $field = $this->getAutoSaveDraft($node)->get(self::SLOT_FIELD);
    self::assertInstanceOf(ComponentTreeItemList::class, $field);
    self::assertCount(1, $field);
    $item = $field->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame($new_uuid, $item->getUuid());
    self::assertNull($item->getParentUuid());
    self::assertNull($item->getSlot());
    self::assertSame('sdc.canvas_test_sdc.props-no-slots', $item->getComponentId());
    self::assertSame([], $item->getStyles());
    // No template-owned row leaked into the entity field.
    self::assertNull($field->getComponentTreeItemByUuid(self::HOST_UUID));

    // A follow-up GET now reports the slot as overridden.
    $get2 = self::decodeResponse($this->request(Request::create($url)));
    self::assertTrue($get2['slotOverrides'][self::SLOT_FIELD]['overridden']);
    self::assertFalse($get2['slotOverrides'][self::SLOT_FIELD]['empty']);

    // An instance moved to another slot field keeps its styles, and is not
    // reported: it is not a new instance.
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_footer');
    $template = self::loadTemplate();
    $template->set('exposed_slots', $template->getExposedSlots() + [
      'canvas_slot_footer' => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_footer',
        'label' => 'Footer',
      ],
    ])->save();
    $styled_uuid = '44444444-4444-4444-8444-444444444444';
    $styles = ['spacing' => 'large'];
    $node = self::createTemplatedNode([['styles' => $styles] + $this->overrideRow($styled_uuid, 'Styled content')]);
    $url = $this->getLayoutUrl($node)->toString();
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $regions = \array_flip(\array_column($post['layout'], 'id'));
    $moved = $post['layout'][$regions[self::SLOT_FIELD]]['components'];
    self::assertSame([$styled_uuid], \array_column($moved, 'uuid'));
    $post['layout'][$regions[self::SLOT_FIELD]]['components'] = [];
    $post['layout'][$regions['canvas_slot_footer']]['components'] = $moved;
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertArrayNotHasKey('stylesRestored', self::decodeResponse($response));
    $field = $this->getAutoSaveDraft($node)->get('canvas_slot_footer');
    self::assertInstanceOf(ComponentTreeItemList::class, $field);
    self::assertSame($styles, $field->getComponentTreeItemByUuid($styled_uuid)?->getStyles());
  }

  /**
   * POSTing only the empty slot marker records an empty override.
   */
  public function testEmptyOverrideWritesMarkerRow(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    // A config import can delete the marker. The GET recreates it.
    Component::load(Marker::EMPTY_SLOT_COMPONENT_ID)?->delete();

    // The GET emits the marker's type, so the client need not pin its version.
    $initial_get = self::decodeResponse($this->request(Request::create($url)));
    $marker = Component::load(Marker::EMPTY_SLOT_COMPONENT_ID);
    self::assertInstanceOf(ComponentInterface::class, $marker);
    self::assertFalse($marker->status());
    $marker_uuid = '44444444-4444-4444-8444-444444444444';
    self::assertSame(Marker::EMPTY_SLOT_COMPONENT_ID . '@' . $marker->getActiveVersion(), $initial_get['emptySlotMarkerType']);
    $post = $this->postBodyFrom($initial_get);
    $post['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $marker_uuid,
      'type' => $initial_get['emptySlotMarkerType'],
      'slots' => [],
    ];
    $response = self::decodeResponse($this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR))));
    // The editor manages the marker: no one may remove, duplicate or copy it.
    self::assertSame([$marker_uuid => ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => FALSE]], $response['capabilities']['nodes']);

    // The slot field stores exactly the marker as its sole root.
    $field = $this->getAutoSaveDraft($node)->get(self::SLOT_FIELD);
    self::assertCount(1, $field);
    $item = $field->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame(Marker::EMPTY_SLOT_COMPONENT_ID, $item->getComponentId());
    self::assertNull($item->getParentUuid());
    self::assertNull($item->getSlot());

    // GET reports the slot as an empty override.
    $get = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame(
      ['overridden' => TRUE, 'empty' => TRUE],
      $get['slotOverrides'][self::SLOT_FIELD],
    );

    // The preview keeps the empty slot measurable: the marker renders the
    // empty slot placeholder there, or the slot collapses and the editor loses
    // its drop target.
    self::assertIsString($get['html']);
    self::assertMatchesRegularExpression(
      '#<!-- canvas-slot-start-[^>]*/the_body -->.*' . \preg_quote(ComponentTreeItemList::EMPTY_SLOT_PLACEHOLDER, '#') . '.*<!-- canvas-slot-end-[^>]*/the_body -->#s',
      $get['html'],
    );
  }

  /**
   * Publishing a templated entity stores its slot overrides in the slot field.
   */
  public function testPublishWritesSlotOverrides(): void {
    $this->setUpCurrentUser([], [
      'edit any ' . self::BUNDLE . ' content',
      'access content',
      AutoSaveManager::PUBLISH_PERMISSION,
    ]);
    $original_uuid = '55555555-5555-4555-8555-555555555555';
    $node = self::createTemplatedNode([$this->overrideRow($original_uuid, 'Published before')]);
    $url = $this->getLayoutUrl($node)->toString();

    // Replace the published override with a new component.
    $get = self::decodeResponse($this->request(Request::create($url)));
    $post = $this->postBodyFrom($get);
    $new_uuid = '66666666-6666-4666-8666-666666666666';
    $post['model'] = [
      $new_uuid => [
        'resolved' => ['heading' => 'Published after'],
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];
    $post['layout'][0]['components'] = [
      [
        'nodeType' => 'component',
        'uuid' => $new_uuid,
        'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
        'slots' => [],
      ],
    ];
    $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));

    // The change is only auto-saved until it is published.
    $stored = Node::load($node->id());
    self::assertInstanceOf(NodeInterface::class, $stored);
    $stored_item = $stored->get(self::SLOT_FIELD)->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $stored_item);
    self::assertSame($original_uuid, $stored_item->getUuid());

    $response = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertSame(['message' => 'Successfully published 1 item.'], \json_decode((string) $response->getContent(), TRUE));

    $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->resetCache();
    $published = Node::load($node->id());
    self::assertInstanceOf(NodeInterface::class, $published);
    $field = $published->get(self::SLOT_FIELD);
    self::assertInstanceOf(ComponentTreeItemList::class, $field);
    self::assertCount(1, $field);
    $item = $field->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame($new_uuid, $item->getUuid());
    self::assertNull($item->getParentUuid());
    self::assertNull($item->getSlot());
    self::assertStringContainsString('Published after', (string) \json_encode($item->getInputs(), JSON_THROW_ON_ERROR));
    self::assertNull($field->getComponentTreeItemByUuid(self::HOST_UUID));
    $this->assertNoAutoSaveData();
  }

  /**
   * A per-content POST carrying entity form fields applies them without 500.
   *
   * Regression: `writeSlotRegions()` must apply `entity_form_fields` without
   * `ClientDataToEntityConverter::convert()`, which loads a single Canvas field
   * via `ComponentTreeLoader::getCanvasFieldName()` and throws for a templated
   * node (whose tree lives in per-slot fields).
   */
  public function testPostAppliesEntityFormFields(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    $post = $this->postBodyFrom(
      self::decodeResponse($this->request(Request::create($url))),
    );
    $post['entity_form_fields'] = ['title[0][value]' => 'Renamed per-content'];
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));

    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    // The title change is applied to the auto-saved draft.
    self::assertSame('Renamed per-content', $this->getAutoSaveDraft($node)->label());
  }

  /**
   * A submitted UUID colliding with the template (or another slot) is a 400.
   *
   * `injectSlotContent()` refuses to merge colliding subtrees at render time,
   * so the collision must be rejected at write time.
   */
  public function testPostRejectsDuplicateUuids(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $post['model'] = [
      self::HOST_UUID => [
        'resolved' => ['heading' => 'Colliding with the template'],
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];
    // Reuse the template host component's UUID for entity content.
    $post['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => self::HOST_UUID,
      'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'slots' => [],
    ];

    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected BadRequestHttpException for a duplicate UUID.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString('appears more than once', $e->getMessage());
    }
  }

  /**
   * A UUID only the saved template has is rejected while a draft is pending.
   *
   * Otherwise the entity's slot field would collide with the saved template
   * once the draft is discarded.
   */
  public function testPostRejectsUuidOnlyInSavedTemplate(): void {
    $saved_only_uuid = '55555555-5555-4555-8555-555555555555';
    $template = self::loadTemplate();
    $tree = $template->getComponentTree()->getValue();
    $template->setComponentTree([
      ...$tree,
      ['uuid' => $saved_only_uuid] + \array_diff_key($tree[0], ['uuid' => TRUE]),
    ])->save();
    // The pending draft no longer has that component.
    $draft = self::loadTemplate();
    $draft->setComponentTree($tree);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);

    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $post['model'] = [
      $saved_only_uuid => [
        'resolved' => ['heading' => 'Colliding with the saved template'],
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
      ],
    ];
    $post['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => $saved_only_uuid,
      'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'slots' => [],
    ];

    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected BadRequestHttpException for a UUID only the saved template has.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString('appears more than once', $e->getMessage());
    }
  }

  /**
   * Per-content GET works for entity types without a published status.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::get
   */
  public function testGetSupportsEntityTypesWithoutPublishedStatus(): void {
    $this->enableModules(['entity_test']);
    $this->installEntitySchema('entity_test');
    $this->installConfig(['entity_test']);
    $this->createComponentTreeField('entity_test', 'entity_test', self::SLOT_FIELD);
    ContentTemplate::create([
      'content_entity_type_id' => 'entity_test',
      'content_entity_type_bundle' => 'entity_test',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => self::HOST_UUID,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => $this->hostVersion,
          'inputs' => [
            'heading' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:entity_test:entity_test␝name␞␟value',
            ],
          ],
        ],
      ],
      'exposed_slots' => [
        self::SLOT_FIELD => [
          'component_uuid' => self::HOST_UUID,
          'slot_name' => 'the_body',
          'label' => 'Main content',
        ],
      ],
    ])->setStatus(TRUE)->save();
    $entity = EntityTest::create(['name' => 'No published status']);
    $entity->save();
    self::assertNotInstanceOf(EntityPublishedInterface::class, $entity);

    $envelope = $this->container->get(ApiLayoutController::class)->get(Request::create('/'), $entity);
    self::assertSame([self::SLOT_FIELD], \array_keys($envelope->additionalData['exposedSlots']));
    // The response schema requires both keys; an entity without a published
    // status is always visible.
    self::assertTrue($envelope->additionalData['isPublished']);
    self::assertIsArray($envelope->additionalData['entity_form_fields']);
  }

  /**
   * A template change mid-edit yields the 409 conflict flow, not a 403.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   */
  public function testTemplateChangeMidEditIsAConflict(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));

    // Meanwhile, the template editor detaches the slot in a template draft.
    $draft = self::loadTemplate();
    $draft->set('exposed_slots', []);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft, 'template-editor');

    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected a ConflictHttpException.');
    }
    catch (ConflictHttpException) {
      // Expected: the client refreshes instead of seeing an access error.
    }
    $this->container->get(AutoSaveManager::class)->delete($draft);

    // Saving the template directly (config API, CLI, config import) changes
    // its auto-save starting point, so that is a conflict too.
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_other');
    $template = self::loadTemplate();
    $template->set('exposed_slots', $template->getExposedSlots() + [
      'canvas_slot_other' => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_footer',
        'label' => 'Footer',
      ],
    ])->save();
    // Kernel tests handle all requests in one process: drop the node loaded
    // before the field existed.
    $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->resetCache();
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    self::assertCount(2, $post['layout']);
    $template = self::loadTemplate();
    $template->set('exposed_slots', \array_diff_key($template->getExposedSlots(), [self::SLOT_FIELD => TRUE]))->save();
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected a ConflictHttpException for a slot that is no longer exposed.');
    }
    catch (ConflictHttpException $e) {
      self::assertStringContainsString('please refresh your browser', $e->getMessage());
    }
  }

  /**
   * A stale per-content POST is a conflict, like any other Layout API write.
   *
   * The per-content write path stores slot fields directly, bypassing the
   * whole-tree converter, so it needs its own coverage.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   */
  public function testStalePerContentPostIsAConflict(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();
    $get = self::decodeResponse($this->request(Request::create($url)));

    // Another editor saves first, from a different client.
    $other = $this->postBodyFrom($get);
    $other['clientInstanceId'] = 'other-editor';
    $other['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'uuid' => '66666666-6666-4666-8666-666666666666',
      'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'slots' => [],
    ];
    $other['model'] = (array) $other['model'];
    $other['model']['66666666-6666-4666-8666-666666666666'] = [
      'resolved' => ['heading' => 'Saved first'],
      'source' => [
        'heading' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
    $this->request(Request::create($url, method: 'POST', content: \json_encode($other, JSON_THROW_ON_ERROR)));

    // This editor still holds the pre-save auto-save state.
    $stale = $this->postBodyFrom($get);
    $stale['clientInstanceId'] = 'this-editor';
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($stale, JSON_THROW_ON_ERROR)));
      self::fail('Expected a ConflictHttpException.');
    }
    catch (ConflictHttpException) {
      // Expected.
    }
    // The other editor's content is kept.
    self::assertCount(1, $this->getAutoSaveDraft($node)->get(self::SLOT_FIELD));
  }

  /**
   * Per-content editing works per translation and leaves other ones alone.
   *
   * Slot fields use symmetrical translation (shared tree, translatable
   * inputs): a translation's GET serves that translation's slot content, and
   * a POST to it must not overwrite the default translation's inputs. Only the
   * default translation may change the slot's structure.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::get
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::patch
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   */
  public function testPerContentEditingOfATranslation(): void {
    $this->enableSymmetricalSlotTranslation();

    $row_uuid = '77777777-7777-4777-8777-777777777777';
    $node = self::createTemplatedNode([$this->overrideRow($row_uuid, 'English content')]);
    $node->addTranslation('fr', [
      'title' => 'French title',
      'content_translation_source' => 'en',
      self::SLOT_FIELD => [$this->overrideRow($row_uuid, 'French content')],
    ])->save();

    // The French layout serves the French slot content.
    $en_url = $this->getLayoutUrl($node)->toString();
    $fr_url = '/fr' . $en_url;
    $fr_get = self::decodeResponse($this->request(Request::create($fr_url)));
    self::assertSame('French content', $fr_get['model'][$row_uuid]['resolved']['heading']);
    // The translation delete route exists only for Canvas pages, so a node's
    // translations must not link to it: it would target the Canvas page with
    // the node's ID.
    self::assertSame(['en', 'fr'], $fr_get['translations']['available']);
    self::assertEmpty($fr_get['translations']['links']);

    // The tree and the styles are shared, so the French translation may not
    // change the slot's structure, remove or duplicate its components, or
    // change styles. Copying reads a component, so it is allowed.
    self::assertSame([self::SLOT_FIELD => ['structure' => FALSE]], $fr_get['capabilities']['regions']);
    self::assertSame([$row_uuid => ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => TRUE]], $fr_get['capabilities']['nodes']);
    self::assertFalse($fr_get['capabilities']['style']['use']);
    $en_get = self::decodeResponse($this->request(Request::create($en_url)));
    self::assertSame([self::SLOT_FIELD => ['structure' => TRUE]], $en_get['capabilities']['regions']);
    self::assertSame([$row_uuid => ['remove' => TRUE, 'duplicate' => TRUE, 'copy' => TRUE]], $en_get['capabilities']['nodes']);
    // Patterns are not translatable, so content of a translatable bundle may
    // not link to them, in any translation.
    self::assertSame(['link' => FALSE], $fr_get['capabilities']['patterns']);
    self::assertSame(['link' => FALSE], $en_get['capabilities']['patterns']);

    // Editing the French translation leaves the English inputs alone.
    $post = $this->postBodyFrom($fr_get);
    $post['model'] = (array) $post['model'];
    $post['model'][$row_uuid]['resolved']['heading'] = 'Edited French content';
    $post['model'][$row_uuid]['source']['heading']['value'] = 'Edited French content';
    $this->request(Request::create($fr_url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));

    // The French edit is auto-saved for the French translation only.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    self::assertTrue($auto_save_manager->getAutoSaveEntity($node)->isEmpty());
    $draft = $auto_save_manager->getAutoSaveEntity($node->getTranslation('fr'))->entity;
    self::assertInstanceOf(NodeInterface::class, $draft);
    self::assertTrue($draft->hasTranslation('fr'));
    $headings = static fn (NodeInterface $translation): array => \array_map(
      // Inputs are stored as JSON.
      static fn (array $row): mixed => \json_decode($row['inputs'], TRUE, flags: JSON_THROW_ON_ERROR)['heading'] ?? NULL,
      $translation->get(self::SLOT_FIELD)->getValue(),
    );
    self::assertSame(['English content'], $headings($draft->getUntranslated()));
    self::assertSame(['Edited French content'], $headings($draft->getTranslation('fr')));

    // The tree is shared, so whether the slot is overridden is shared too: the
    // French translation cannot revert (or otherwise restructure) the override.
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($fr_url))));
    $post['layout'][0]['components'] = [];
    try {
      $this->request(Request::create($fr_url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected a refusal for a structural edit of a translation.');
    }
    catch (RefusalException $e) {
      self::assertSame(403, $e->getStatusCode());
      self::assertSame(RefusalCode::TranslationStructureLocked, $e->getRefusalCode());
      self::assertSame(\sprintf('The structure of the %s field can only be changed in the default translation.', self::SLOT_FIELD), $e->getMessage());
    }
    $draft = $auto_save_manager->getAutoSaveEntity($node->getTranslation('fr'))->entity;
    self::assertInstanceOf(NodeInterface::class, $draft);
    self::assertSame(['Edited French content'], $headings($draft->getTranslation('fr')));

    // A PATCH to the French translation advertises the same capabilities.
    $fr_get = self::decodeResponse($this->request(Request::create($fr_url)));
    $model = $fr_get['model'][$row_uuid];
    $model['resolved']['heading'] = 'Patched French content';
    $model['source']['heading']['value'] = 'Patched French content';
    $patch = self::decodeResponse($this->request(Request::create($fr_url, method: 'PATCH', content: \json_encode([
      'componentInstanceUuid' => $row_uuid,
      'componentType' => $fr_get['layout'][0]['components'][0]['type'],
      'model' => $model,
      'autoSaves' => $fr_get['autoSaves'],
      'clientInstanceId' => $this->randomMachineName(),
    ], JSON_THROW_ON_ERROR))));
    self::assertSame([self::SLOT_FIELD => ['structure' => FALSE]], $patch['capabilities']['regions']);
    self::assertSame([$row_uuid => ['remove' => FALSE, 'duplicate' => FALSE, 'copy' => TRUE]], $patch['capabilities']['nodes']);
    self::assertFalse($patch['capabilities']['style']['use']);
    $draft = $auto_save_manager->getAutoSaveEntity($node->getTranslation('fr'))->entity;
    self::assertInstanceOf(NodeInterface::class, $draft);
    self::assertSame(['Patched French content'], $headings($draft->getTranslation('fr')));

    // The template's part follows the language, with or without a template
    // draft: auto-saved drafts hold the untranslated base, so the language's
    // config override is merged in, as the front end applies it.
    $default_uuid = '88888888-8888-4888-8888-888888888888';
    $template = self::loadTemplate();
    $tree = $template->get('component_tree');
    $tree[] = [
      'uuid' => $default_uuid,
      'component_id' => 'sdc.canvas_test_sdc.props-no-slots',
      'component_version' => $this->contentVersion,
      'parent_uuid' => self::HOST_UUID,
      'slot' => 'the_body',
      'inputs' => ['heading' => 'English default'],
    ];
    // Keyed by UUID, as a translated template's tree is.
    $template->set('component_tree', ContentTemplate::asDeterministicallyAndTranslatableKeyedComponentTreeSequence(\array_values($tree)))->save();
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $language_manager->getLanguageConfigOverride('fr', $template->getConfigDependencyName())
      ->set('component_tree', [$default_uuid => ['inputs' => ['heading' => 'French default']]])
      ->set('exposed_slots', [self::SLOT_FIELD => ['label' => 'Main content (fr)']])
      ->save();
    $template_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage(ContentTemplate::ENTITY_TYPE_ID);
    self::assertInstanceOf(ConfigEntityStorageInterface::class, $template_storage);
    foreach (['saved template' => FALSE, 'template draft' => TRUE] as $case => $with_draft) {
      if ($with_draft) {
        $template_draft = $template_storage->loadOverrideFree($template->id());
        self::assertInstanceOf(ContentTemplate::class, $template_draft);
        $auto_save_manager->saveEntity($template_draft);
      }
      $fr_get = self::decodeResponse($this->request(Request::create($fr_url)));
      self::assertSame('French default', $fr_get['slotDefaults'][self::SLOT_FIELD]['model'][$default_uuid]['resolved']['heading'], $case);
      self::assertSame('Main content (fr)', $fr_get['exposedSlots'][self::SLOT_FIELD]['label'], $case);
      self::assertSame('Main content (fr)', $fr_get['layout'][0]['name'], $case);
      $en_get = self::decodeResponse($this->request(Request::create($en_url)));
      self::assertSame('English default', $en_get['slotDefaults'][self::SLOT_FIELD]['model'][$default_uuid]['resolved']['heading'], $case);
      self::assertSame('Main content', $en_get['exposedSlots'][self::SLOT_FIELD]['label'], $case);
    }

    // The bundle's content template may not link to patterns either: its
    // content would be translatable.
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', ContentTemplate::ADMIN_PERMISSION]);
    $this->previewEntity = $node;
    $template_get = self::decodeResponse($this->request(Request::create($this->getLayoutUrl($template)->toString())));
    self::assertSame(['link' => FALSE], $template_get['capabilities']['patterns']);
  }

  /**
   * A per-content POST with entity form fields stores no symmetry violation.
   *
   * Per-content counterpart of
   * ApiAutoSaveControllerTranslationTest::testEditingSharedSymmetricInputStoresNoFormViolation().
   * The translations must be converged after the slot fields are written and
   * before the entity form fields are validated. Otherwise the stale French
   * copy of the non-translatable `element` input is stored as a form
   * violation, and publishing fails with a 422.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   * @legacy-covers \Drupal\canvas\ClientDataToEntityConverter::applyEntityFormFields
   */
  public function testEditingSharedSymmetricSlotInputStoresNoFormViolation(): void {
    $this->enableSymmetricalSlotTranslation([AutoSaveManager::PUBLISH_PERMISSION]);

    $heading = Component::load('sdc.canvas_test_sdc.heading');
    self::assertInstanceOf(Component::class, $heading);
    $row_uuid = '77777777-7777-4777-8777-777777777777';
    $heading_row = static fn (string $text): array => [
      'uuid' => $row_uuid,
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'component_version' => $heading->getActiveVersion(),
      'inputs' => ['text' => $text, 'element' => 'h1'],
    ];
    $node = self::createTemplatedNode([$heading_row('Hello (en)')]);
    $node->addTranslation('fr', [
      'title' => 'French title',
      'content_translation_source' => 'en',
      self::SLOT_FIELD => [$heading_row('Bonjour (fr)')],
    ])->save();
    $url = $this->getLayoutUrl($node)->toString();

    // Edit the non-translatable `element` input on the default translation.
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $post['model'] = (array) $post['model'];
    $post['model'][$row_uuid]['resolved']['element'] = 'h2';
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());

    // Then edit the title, as the page data form does.
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $post['entity_form_fields'] = ['title[0][value]' => 'Edited English title'];
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
    self::assertCount(0, $this->container->get(AutoSaveManager::class)->getEntityFormViolations($node));

    // Publishing saves the edit; the save converges the French translation.
    $publish = $this->makePublishAllRequest();
    self::assertSame(Response::HTTP_OK, $publish->getStatusCode(), (string) $publish->getContent());
    $node_id = $node->id();
    self::assertNotNull($node_id);
    $published = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->loadUnchanged($node_id);
    self::assertInstanceOf(NodeInterface::class, $published);
    self::assertSame('Edited English title', $published->label());
    $inputs = static fn (NodeInterface $translation): array => \json_decode($translation->get(self::SLOT_FIELD)->getValue()[0]['inputs'], TRUE, flags: JSON_THROW_ON_ERROR);
    self::assertSame(['text' => 'Hello (en)', 'element' => 'h2'], $inputs($published));
    self::assertSame(['text' => 'Bonjour (fr)', 'element' => 'h2'], $inputs($published->getTranslation('fr')));
  }

  /**
   * Content in a detached component-tree field is not addressable per-entity.
   */
  public function testPatchCannotAddressDetachedFieldContent(): void {
    // A second component_tree field on the bundle, NOT exposed by the template.
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_detached');
    $detached_uuid = '88888888-8888-4888-8888-888888888888';
    $node = Node::create([
      'type' => self::BUNDLE,
      'title' => 'A templated node',
      'canvas_slot_detached' => [$this->overrideRow($detached_uuid, 'Detached content')],
    ]);
    $node->save();

    $patch_body = [
      'componentInstanceUuid' => $detached_uuid,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'model' => [
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
        'resolved' => ['heading' => 'Sneaky detached edit'],
      ],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()]);

    try {
      $this->request(Request::create($this->getLayoutUrl($node)->toString(), method: 'PATCH', content: \json_encode($patch_body, JSON_THROW_ON_ERROR)));
      self::fail('Expected NotFoundHttpException for a detached-field target.');
    }
    catch (NotFoundHttpException) {
      // Detached fields are not part of the per-entity editable surface.
    }
  }

  /**
   * A per-content POST addressing anything but exposed slots is rejected.
   */
  public function testPostRejectsUnknownNodes(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));
    $post['layout'][] = [
      'nodeType' => 'region',
      'id' => 'content',
      'name' => 'Content',
      'components' => [],
    ];

    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected BadRequestHttpException for a non-slot layout node.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString('Only exposed slots can be edited per-entity', $e->getMessage());
    }
  }

  /**
   * Malformed per-content POST payloads are rejected with a 400, not a 500.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   */
  public function testPostRejectsMalformedPayload(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();
    $post = $this->postBodyFrom(self::decodeResponse($this->request(Request::create($url))));

    $missing_components = $post;
    unset($missing_components['layout'][0]['components']);
    $string_form_fields = $post;
    $string_form_fields['entity_form_fields'] = 'not an object';
    $string_layout = $post;
    $string_layout['layout'] = 'not a list';
    $missing_uuid = $post;
    $missing_uuid['model'] = [
      '' => [
        'resolved' => ['heading' => 'No UUID'],
        'source' => ['heading' => ['sourceType' => 'static:field_item:string', 'expression' => 'ℹ︎string␟value']],
      ],
    ];
    $missing_uuid['layout'][0]['components'][] = [
      'nodeType' => 'component',
      'type' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'slots' => [],
    ];
    // Call the controller directly: the test request helper validates against
    // the OpenAPI spec first, which would reject these before the controller.
    $controller = $this->container->get(ApiLayoutController::class);
    $cases = [
      'missing components' => [$missing_components, NULL],
      'string entity_form_fields' => [$string_form_fields, NULL],
      'string layout' => [$string_layout, NULL],
      'component without UUID' => [$missing_uuid, \sprintf('A component in the %s slot has no UUID.', self::SLOT_FIELD)],
    ];
    foreach ($cases as $case => [$body, $message]) {
      try {
        $controller->post(Request::create($url, method: 'POST', content: \json_encode($body, JSON_THROW_ON_ERROR)), $node);
        self::fail(\sprintf('Expected a BadRequestHttpException for: %s.', $case));
      }
      catch (BadRequestHttpException $e) {
        if ($message !== NULL) {
          self::assertSame($message, $e->getMessage(), $case);
        }
      }
    }
  }

  /**
   * Client-sent exposed slots are validated before they reach a draft.
   *
   * The payload's shape is checked first (400). Then the `ValidExposedSlot`
   * constraint runs on the template (422), because a template draft reaches
   * every content editor of the bundle at once.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::validateExposedSlotsPayload
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::validateExposedSlots
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   */
  public function testExposedSlotsPayloadValidation(): void {
    $valid = [
      self::SLOT_FIELD => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_body',
        'label' => 'Main',
      ],
    ];
    $validate = new \ReflectionMethod(ApiLayoutController::class, 'validateExposedSlotsPayload');
    self::assertSame($valid, $validate->invoke(NULL, $valid));
    self::assertSame([], $validate->invoke(NULL, []));
    $malformed = [
      'not an object' => 'oops',
      'not keyed by field name' => [$valid[self::SLOT_FIELD]],
      'definition not an object' => [self::SLOT_FIELD => 'oops'],
      'missing label' => [self::SLOT_FIELD => ['label' => ''] + $valid[self::SLOT_FIELD]],
    ];
    foreach ($malformed as $case => $exposed_slots) {
      try {
        $validate->invoke(NULL, $exposed_slots);
        self::fail(\sprintf('Expected a BadRequestHttpException for: %s.', $case));
      }
      catch (BadRequestHttpException) {
        // Expected.
      }
    }

    // A second slot field, to expose the same slot twice.
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_other');
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', ContentTemplate::ADMIN_PERMISSION]);
    $this->previewEntity = self::createTemplatedNode();
    $template = self::loadTemplate();
    $url = $this->getLayoutUrl($template)->toString();
    $post = \json_decode($this->filterLayoutForPost((string) $this->request(Request::create($url))->getContent()), TRUE);
    $invalid = [
      'not a component tree field' => [['title' => $valid[self::SLOT_FIELD]], 'must be backed by a component tree field'],
      'unknown field' => [['field_nope' => $valid[self::SLOT_FIELD]], 'must be backed by a component tree field'],
      'unknown component' => [[self::SLOT_FIELD => ['component_uuid' => '99999999-9999-4999-8999-999999999999'] + $valid[self::SLOT_FIELD]], 'does not exist in the tree'],
      'undefined slot' => [[self::SLOT_FIELD => ['slot_name' => 'nope'] + $valid[self::SLOT_FIELD]], 'does not have a'],
      'duplicate target' => [$valid + ['canvas_slot_other' => $valid[self::SLOT_FIELD]], 'is already exposed as'],
    ];
    foreach ($invalid as $case => [$exposed_slots, $message]) {
      $post['exposed_slots'] = $exposed_slots;
      try {
        $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
        self::fail(\sprintf('Expected a ConstraintViolationException for: %s.', $case));
      }
      catch (ConstraintViolationException $e) {
        self::assertStringContainsString($message, $e->getMessage(), $case);
      }
    }
    // Nothing invalid reached a draft.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    self::assertTrue($auto_save_manager->getAutoSaveEntity($template)->isEmpty());

    // A valid working set is auto-saved.
    $post['exposed_slots'] = $valid;
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $draft = $auto_save_manager->getAutoSaveEntity($template)->entity;
    self::assertInstanceOf(ContentTemplate::class, $draft);
    self::assertSame($valid, $draft->getExposedSlots());
  }

  /**
   * Global page regions take no part in per-entity editing.
   *
   * Even for a user who may edit page templates, the per-content payload
   * carries no region nodes and no region auto-save hashes, a region node in
   * a POST is rejected, and no region auto-save is ever created.
   */
  public function testRegionsAbsentFromPerContentEditing(): void {
    $region_component_uuid = '55555555-5555-4555-8555-555555555555';
    $region = PageRegion::create([
      'theme' => 'stark',
      'region' => 'sidebar_first',
      'component_tree' => [
        $this->overrideRow($region_component_uuid, 'Region content'),
      ],
    ]);
    $region->enable()->save();
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', PageRegion::ADMIN_PERMISSION]);

    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();
    $get = self::decodeResponse($this->request(Request::create($url)));

    // The layout is only the exposed slot; no region node, no region content,
    // no region auto-save hash.
    self::assertSame([self::SLOT_FIELD], \array_column($get['layout'], 'id'));
    self::assertArrayNotHasKey($region_component_uuid, $get['model']);
    // The content template is part of the conflict check: per-content edits
    // depend on its exposed slots.
    self::assertEqualsCanonicalizing([
      AutoSaveManager::getAutoSaveKey($node),
      AutoSaveManager::getAutoSaveKey(self::loadTemplate()),
    ], \array_keys($get['autoSaves']));

    // An unchanged round-trip passes and creates no auto-save for the region.
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($this->postBodyFrom($get), JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    self::assertTrue($autoSave->getAutoSaveEntity($region)->isEmpty());

    // Submitting a region node per-entity is rejected outright.
    $post = $this->postBodyFrom($get);
    $post['layout'][] = [
      'nodeType' => 'region',
      'id' => 'sidebar_first',
      'name' => 'Sidebar first',
      'components' => [],
    ];
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected BadRequestHttpException for a region node.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString('Only exposed slots can be edited per-entity', $e->getMessage());
    }
    self::assertTrue($autoSave->getAutoSaveEntity($region)->isEmpty());

    // A region-hosted component cannot be addressed by per-content PATCH: it
    // is not part of the per-entity editable surface at all.
    $patch_body = [
      'componentInstanceUuid' => $region_component_uuid,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'model' => [
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
        'resolved' => ['heading' => 'Sneaky per-entity region edit'],
      ],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()], addRegions: FALSE);
    try {
      $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch_body, JSON_THROW_ON_ERROR)));
      self::fail('Expected NotFoundHttpException for a region-hosted target.');
    }
    catch (NotFoundHttpException) {
      // Regions are unaddressable per-entity.
    }
    self::assertTrue($autoSave->getAutoSaveEntity($region)->isEmpty());
  }

  /**
   * Per-content editing honors field-level access on slot backing fields.
   *
   * The layout is an editing surface, so a slot field the user may not view
   * AND edit is left out of the editable payload entirely; crafted writes to
   * an edit-denied field are rejected. Rendering only requires view access.
   *
   * @see canvas_test_field_access_entity_field_access()
   */
  public function testSlotFieldAccessIsHonored(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_field_access']);

    // Two more exposed slots: one fully restricted (view and edit denied),
    // one read-only (view allowed, edit denied), both gated on a permission
    // the current user does not have.
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_restricted');
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_readonly');
    $template = ContentTemplate::load('node.' . self::BUNDLE . '.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    $template->set('exposed_slots', $template->getExposedSlots() + [
      'canvas_slot_restricted' => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_footer',
        'label' => 'Restricted',
      ],
      'canvas_slot_readonly' => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_colophon',
        'label' => 'Read-only',
      ],
    ])->save();

    $readonly_uuid = '88888888-8888-4888-8888-888888888888';
    $node = self::createTemplatedNode();
    $node->set('canvas_slot_restricted', [$this->overrideRow('99999999-9999-4999-8999-999999999999', 'Hidden content')]);
    $node->set('canvas_slot_readonly', [$this->overrideRow($readonly_uuid, 'Read-only content')]);
    $node->save();
    $url = $this->getLayoutUrl($node)->toString();

    // GET: neither access-limited slot contributes a layout node or override
    // state — the client writes back every slot node it is served, so a
    // view-only slot in the layout would poison every save. The slots'
    // existence (template config) stays visible in the metadata; only the
    // entity's field data is protected.
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([self::SLOT_FIELD], \array_column($json['layout'], 'id'));
    self::assertSame(['overridden' => FALSE, 'empty' => FALSE], $json['slotOverrides']['canvas_slot_restricted']);
    self::assertSame(['overridden' => FALSE, 'empty' => FALSE], $json['slotOverrides']['canvas_slot_readonly']);
    // The user may not edit the title either, so the template's title prop is
    // not mapped to it.
    self::assertSame([], $json['templateFieldProps']);

    // Rendering requires only view access: the read-only field's content
    // renders, the view-denied field's does not.
    self::assertStringContainsString('Read-only content', (string) $json['html']);
    self::assertStringNotContainsString('Hidden content', (string) $json['html']);

    // POST: a crafted layout node for an edit-denied slot is rejected.
    $post = $this->postBodyFrom($json);
    $post['layout'][] = [
      'nodeType' => 'region',
      'id' => 'canvas_slot_readonly',
      'name' => 'Read-only',
      'components' => [],
    ];
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected AccessDeniedHttpException for an edit-denied slot field.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertStringContainsString('Access denied for the canvas_slot_readonly field.', $e->getMessage());
    }

    // PATCH: addressing a component inside an edit-denied slot field can only
    // be a crafted request (the layout never served it) and is rejected.
    $patch_body = [
      'componentInstanceUuid' => $readonly_uuid,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'model' => [
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
        'resolved' => ['heading' => 'Sneaky read-only edit'],
      ],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()], addRegions: FALSE);
    try {
      $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch_body, JSON_THROW_ON_ERROR)));
      self::fail('Expected AccessDeniedHttpException for a component in an edit-denied slot field.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertStringContainsString('Access denied for the canvas_slot_readonly field.', $e->getMessage());
    }

    // With the permission, both slots are normal editable regions and all
    // content renders.
    $this->setUpCurrentUser([], ['edit any ' . self::BUNDLE . ' content', 'access content', 'edit canvas page components']);
    $json = self::decodeResponse($this->request(Request::create($url)));
    $region_ids = \array_column($json['layout'], 'id');
    \sort($region_ids);
    self::assertSame([self::SLOT_FIELD, 'canvas_slot_readonly', 'canvas_slot_restricted'], $region_ids);
    self::assertStringContainsString('Hidden content', (string) $json['html']);
    self::assertStringContainsString('Read-only content', (string) $json['html']);
    self::assertSame([
      self::HOST_UUID => [
        'heading' => ['fieldName' => 'title', 'label' => 'Title'],
      ],
    ], $json['templateFieldProps']);
  }

  /**
   * A slot field the user may edit but not view accepts no writes.
   *
   * The GET never serves it, so writing to it would be a blind write.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
   * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::patch
   */
  public function testViewDeniedSlotFieldIsNotWritable(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_field_access']);
    $this->createComponentTreeField('node', self::BUNDLE, 'canvas_slot_writeonly');
    $template = self::loadTemplate();
    $template->set('exposed_slots', $template->getExposedSlots() + [
      'canvas_slot_writeonly' => [
        'component_uuid' => self::HOST_UUID,
        'slot_name' => 'the_footer',
        'label' => 'Write-only',
      ],
    ])->save();

    $writeonly_uuid = 'abababab-abab-4bab-8bab-abababababab';
    $node = self::createTemplatedNode();
    $node->set('canvas_slot_writeonly', [$this->overrideRow($writeonly_uuid, 'Unseen content')]);
    $node->save();
    $url = $this->getLayoutUrl($node)->toString();
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([self::SLOT_FIELD], \array_column($json['layout'], 'id'));

    $post = $this->postBodyFrom($json);
    $post['layout'][] = [
      'nodeType' => 'region',
      'id' => 'canvas_slot_writeonly',
      'name' => 'Write-only',
      'components' => [],
    ];
    try {
      $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      self::fail('Expected AccessDeniedHttpException for a view-denied slot field.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertStringContainsString('Access denied for the canvas_slot_writeonly field.', $e->getMessage());
    }

    $patch_body = [
      'componentInstanceUuid' => $writeonly_uuid,
      'componentType' => 'sdc.canvas_test_sdc.props-no-slots@' . $this->contentVersion,
      'model' => [
        'source' => [
          'heading' => [
            'sourceType' => 'static:field_item:string',
            'expression' => 'ℹ︎string␟value',
          ],
        ],
        'resolved' => ['heading' => 'Blind write'],
      ],
    ] + $this->getPatchContentsDefaults([$node, self::loadTemplate()], addRegions: FALSE);
    try {
      $this->request(Request::create($url, method: 'PATCH', content: \json_encode($patch_body, JSON_THROW_ON_ERROR)));
      self::fail('Expected AccessDeniedHttpException for a component in a view-denied slot field.');
    }
    catch (AccessDeniedHttpException $e) {
      self::assertStringContainsString('Access denied for the canvas_slot_writeonly field.', $e->getMessage());
    }
  }

  /**
   * A pending template draft defines the slot contract, even with zero slots.
   *
   * The preview renders the draft whenever one exists, so the editable layout
   * must come from the same revision: a draft that detached every slot yields
   * zero editable regions, not stale ones with no marker in the preview.
   */
  public function testZeroSlotTemplateDraftServesNoSlotRegions(): void {
    $node = self::createTemplatedNode();
    $url = $this->getLayoutUrl($node)->toString();

    // Sanity: the published template serves its slot region.
    $json = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame([self::SLOT_FIELD], \array_column($json['layout'], 'id'));

    // An auto-saved draft of the template with every slot detached.
    $template = ContentTemplate::load('node.' . self::BUNDLE . '.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    $draft = clone $template;
    $draft->set('exposed_slots', []);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);

    $response = $this->request(Request::create($url));
    $json = self::decodeResponse($response);
    self::assertSame([], $json['layout']);
    self::assertSame([], $json['exposedSlots']);
    // An empty map is a JSON object, not an array.
    self::assertStringContainsString('"exposedSlots":{}', (string) $response->getContent());
  }

  /**
   * The per-content edit access check mirrors the exposed-slots predicate.
   *
   * @legacy-covers \Drupal\canvas\Access\ComponentTreeEditAccessCheck::access
   */
  public function testPerContentEditAccessPredicate(): void {
    $access = $this->container->get(ComponentTreeEditAccessCheck::class);
    self::assertInstanceOf(ComponentTreeEditAccessCheck::class, $access);
    $account = $this->container->get(AccountProxyInterface::class)->getAccount();

    // A templated node with active exposed slots that the user can update: the
    // per-content editor is offered.
    $templated = self::createTemplatedNode();
    self::assertTrue($access->access($templated, $account)->isAllowed());

    // A node of a bundle without a content template: editing is denied
    // cleanly (the loader's LogicException is translated to forbidden, not a
    // 500), so no per-entity editing is offered.
    NodeType::create(['type' => 'plain', 'name' => 'Plain'])->save();
    $plain = Node::create(['type' => 'plain', 'title' => 'Plain node']);
    $plain->save();
    $plain_access = $access->access($plain, $account);
    self::assertFalse($plain_access->isAllowed());
    self::assertTrue($plain_access->isForbidden());
    // The reason is what ApiExceptionSubscriber maps to the refusal code.
    self::assertInstanceOf(AccessResultReasonInterface::class, $plain_access);
    self::assertSame(RefusalCode::NoEditableTree, RefusalCode::fromMessage((string) $plain_access->getReason()));
  }

  /**
   * The "Edit in Canvas" entry point is gated by editor route access.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Menu\ContentTemplateLayoutTask::getRouteParameters
   */
  public function testLayoutEntryPointVisibility(): void {
    $accessManager = $this->container->get(AccessManagerInterface::class);
    self::assertInstanceOf(AccessManagerInterface::class, $accessManager);
    $account = $this->container->get(AccountProxyInterface::class)->getAccount();

    $templated = self::createTemplatedNode();
    NodeType::create(['type' => 'plain', 'name' => 'Plain'])->save();
    $plain = Node::create(['type' => 'plain', 'title' => 'Plain node']);
    $plain->save();

    // The "Edit in Canvas" tab links to canvas.boot.entity; its access
    // decides tab visibility. Shown for a templated node the user can update...
    self::assertTrue($accessManager->checkNamedRoute('canvas.boot.entity', [
      'entity_type' => 'node',
      'entity' => $templated->id(),
    ], $account, TRUE)->isAllowed());
    // ...hidden (denied, not a 500) for a bundle without active exposed slots.
    self::assertFalse($accessManager->checkNamedRoute('canvas.boot.entity', [
      'entity_type' => 'node',
      'entity' => $plain->id(),
    ], $account, TRUE)->isAllowed());

    // The same entry point is offered as an entity operation (e.g. in the
    // /admin/content listing), with the same visibility.
    $list_builder = \Drupal::entityTypeManager()->getListBuilder('node');
    self::assertArrayHasKey('canvas_layout', $list_builder->getOperations($templated));
    self::assertSame('/canvas/editor/node/' . $templated->id(), $list_builder->getOperations($templated)['canvas_layout']['url']->toString());
    self::assertArrayNotHasKey('canvas_layout', $list_builder->getOperations($plain));

    // Hidden even for a templated node when the user cannot update it.
    $this->setUpCurrentUser([], ['access content']);
    $unprivileged = $this->container->get(AccountProxyInterface::class)->getAccount();
    self::assertInstanceOf(AccountInterface::class, $unprivileged);
    self::assertFalse($accessManager->checkNamedRoute('canvas.boot.entity', [
      'entity_type' => 'node',
      'entity' => $templated->id(),
    ], $unprivileged, TRUE)->isAllowed());
    self::assertArrayNotHasKey('canvas_layout', $list_builder->getOperations($templated));

    // The local task maps the canonical route's entity parameter onto the
    // editor route's (entity_type, entity) parameters, so the tab opens
    // /canvas/editor/node/{id}.
    $task = new ContentTemplateLayoutTask([], 'canvas.content.layout', ['route_name' => 'canvas.boot.entity']);
    $route_match = new RouteMatch('entity.node.canonical', new Route('/node/{node}'), ['node' => $templated]);
    self::assertSame([
      'entity_type' => 'node',
      'entity' => $templated->id(),
    ], $task->getRouteParameters($route_match));
  }

  /**
   * The content list includes templated bundles with active exposed slots.
   *
   * @legacy-covers \Drupal\canvas\Controller\ApiContentControllers::list
   */
  public function testContentListIncludesTemplatedBundles(): void {
    $controller = $this->container->get(ApiContentControllers::class);
    self::assertInstanceOf(ApiContentControllers::class, $controller);

    // The route is open to anyone who can edit in Canvas: here a content
    // editor of the templated bundle without any Canvas page permission.
    $access_manager = $this->container->get(AccessManagerInterface::class);
    self::assertInstanceOf(AccessManagerInterface::class, $access_manager);
    self::assertTrue($access_manager->checkNamedRoute('canvas.api.content.list', ['entity_type' => 'node']));
    $reader = $this->createUser(['access content']);
    self::assertFalse($access_manager->checkNamedRoute('canvas.api.content.list', ['entity_type' => 'node'], $reader));

    // A node whose bundle exposes an active slot is listable.
    $templated = self::createTemplatedNode();

    // A node whose bundle has no content template is excluded.
    NodeType::create(['type' => 'plain', 'name' => 'Plain'])->save();
    $plain = Node::create(['type' => 'plain', 'title' => 'Plain node', 'status' => TRUE]);
    $plain->save();

    // Inclusion is filtered by standard entity access: the list query uses
    // accessCheck(TRUE), so the response carries the node-access cache context
    // rather than relying on a permission-string heuristic.
    $response = $controller->list('node', Request::create('/canvas/api/v0/content/node'));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode());
    self::assertContains('user.node_grants:view', $response->getCacheableMetadata()->getCacheContexts());
    $data = \json_decode((string) $response->getContent(), TRUE, flags: JSON_THROW_ON_ERROR);
    $ids = \array_column($data['data'], 'id');

    self::assertContains((int) $templated->id(), $ids, 'Templated bundle entity is listed.');
    self::assertNotContains((int) $plain->id(), $ids, 'A bundle without active exposed slots is excluded.');

    // The listed templated entity advertises the "open in Canvas editor"
    // operation (via canvas.boot.entity); page-only operations are not offered.
    $entry = \array_values(\array_filter(
      $data['data'],
      static fn (array $row): bool => $row['id'] === (int) $templated->id(),
    ))[0];
    self::assertArrayHasKey(CanvasUriDefinitions::LINK_REL_EDIT, $entry['links']);
    self::assertStringContainsString('/canvas/editor/node/' . $templated->id(), $entry['links'][CanvasUriDefinitions::LINK_REL_EDIT]);
    self::assertArrayNotHasKey(CanvasUriDefinitions::LINK_REL_DELETE, $entry['links']);

    // The listable set invalidates when a template starts or stops exposing
    // slots.
    self::assertContains(ContentTemplate::ENTITY_TYPE_ID . '_list', $response->getCacheableMetadata()->getCacheTags());

    // Operations from hook_canvas_content_operation() are listed too.
    $module_installer = $this->container->get(ModuleInstallerInterface::class);
    self::assertInstanceOf(ModuleInstallerInterface::class, $module_installer);
    $module_installer->install(['canvas_test_page']);
    $this->container->get('state')->set('canvas_test_page.content_operations', TRUE);
    $controller = $this->container->get(ApiContentControllers::class);
    self::assertInstanceOf(ApiContentControllers::class, $controller);
    $response = $controller->list('node', Request::create('/canvas/api/v0/content/node'));
    $data = \json_decode((string) $response->getContent(), TRUE, flags: JSON_THROW_ON_ERROR);
    $entry = \array_column($data['data'], NULL, 'id')[(int) $templated->id()];
    self::assertSame([
      'canvas_test_page_view' => 'View on site',
      'canvas_test_page_front' => 'Front page',
    ], $entry['linkLabels']);

    // An entity type with no bundle exposing active slots is still rejected.
    try {
      $controller->list('user', Request::create('/canvas/api/v0/content/user'));
      self::fail('Expected a BadRequestHttpException for an unsupported entity type.');
    }
    catch (BadRequestHttpException $e) {
      self::assertStringContainsString('active exposed slots', $e->getMessage());
    }
  }

  /**
   * Loads the saved content template for the test bundle.
   */
  private static function loadTemplate(): ContentTemplate {
    $template = ContentTemplate::load('node.' . self::BUNDLE . '.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    return $template;
  }

  /**
   * Makes the bundle translatable, with symmetrical slot field translation.
   *
   * Slot fields share their tree across translations and translate only their
   * inputs. Also sets up a current user who may edit and translate.
   *
   * @param string[] $extra_permissions
   *   Permissions to grant on top of editing and translating.
   */
  private function enableSymmetricalSlotTranslation(array $extra_permissions = []): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['language', 'content_translation']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $this->config('language.negotiation')->set('url.prefixes', ['en' => '', 'fr' => 'fr'])->save();
    $this->container->get('kernel')->rebuildContainer();
    $this->container->get(RouteBuilderInterface::class)->rebuild();
    ContentLanguageSettings::loadByEntityTypeBundle('node', self::BUNDLE)
      ->setDefaultLangcode('en')
      ->setLanguageAlterable(TRUE)
      ->save();
    $this->container->get(BundleTranslationSettingsInterface::class)->setEnabled('node', self::BUNDLE, TRUE);
    $field = FieldConfig::loadByName('node', self::BUNDLE, self::SLOT_FIELD);
    self::assertInstanceOf(FieldConfig::class, $field);
    $field->setTranslatable(TRUE)
      ->setThirdPartySetting('content_translation', 'translation_sync', ['inputs' => 'inputs', 'tree' => '0'])
      ->save();
    $this->setUpCurrentUser([], [
      'edit any ' . self::BUNDLE . ' content',
      'translate any entity',
      'access content',
      ...$extra_permissions,
    ]);
  }

  /**
   * Builds a POST body from a GET response, skipping entity-field processing.
   *
   * @param array<string, mixed> $get
   *   The decoded GET response.
   *
   * @return array<string, mixed>
   *   The POST body.
   */
  private function postBodyFrom(array $get): array {
    return [
      'layout' => $get['layout'],
      'model' => $get['model'] === [] ? new \stdClass() : $get['model'],
      // Skip entity form field processing: this asserts the component tree.
      'entity_form_fields' => [],
      'autoSaves' => $get['autoSaves'],
      'clientInstanceId' => $this->randomMachineName(),
    ];
  }

  private function getAutoSaveDraft(NodeInterface $node): NodeInterface {
    $autoSave = $this->container->get(AutoSaveManager::class);
    \assert($autoSave instanceof AutoSaveManager);
    $data = $autoSave->getAutoSaveEntity($node);
    self::assertFalse($data->isEmpty(), 'Expected an auto-save entry for the node.');
    self::assertInstanceOf(NodeInterface::class, $data->entity);
    return $data->entity;
  }

}
