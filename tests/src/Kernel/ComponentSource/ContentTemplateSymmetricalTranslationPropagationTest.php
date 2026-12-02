<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ComponentSource;

// cspell:ignore Hola mundo opcional ranura prueba título

use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ComponentTreeConfigEntityBase;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\EntityHandlers\StagedLanguageConfigOverrideStorage;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Core\Url;
use Drupal\language\Config\LanguageConfigOverride;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\canvas\Traits\CanvasFieldCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests component instance update propagation to ContentTemplate translations.
 *
 * ContentTemplate is a ComponentTreeConfigEntityBase with an additional
 * translatable field outside the component tree: `exposed_slots` labels. This
 * class verifies that reconciliation correctly handles that non-tree data.
 */
#[CoversClass(ComponentSourceManager::class)]
#[CoversClass(StagedLanguageConfigOverrideStorage::class)]
#[Group('canvas')]
#[Group('canvas_component_sources')]
#[Group('canvas_data_model')]
#[Group('canvas_translation')]
#[Group('slow')]
#[RunTestsInSeparateProcesses]
final class ContentTemplateSymmetricalTranslationPropagationTest extends ConfigEntitySymmetricalTranslationPropagationTestBase {

  use CanvasFieldCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'node',
    'field',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('path_alias');
    $this->installEntitySchema('user');
    $this->installEntitySchema('node');
    $this->installConfig(['node', 'user']);

    // Use the `article` bundle: previewing a ContentTemplate goes through a
    // preview entity whose bundle the route validates against the template's.
    // Each exposed slot is backed by a `component_tree` field on the bundle
    // whose machine name equals the exposed slot's key; the `test_slot` field
    // below backs the `test_slot` exposed slot, and ContentTemplate::build()
    // merges that field's per-entity content into the template's target slot.
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $this->createComponentTreeField('node', 'article', 'test_slot');

    $this->entity = ContentTemplate::create([
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => self::populateActiveComponentVersionPlaceholders($this->translatableComponentTree),
      'exposed_slots' => [
        'test_slot' => [
          'label' => 'Test slot',
          'component_uuid' => static::TRANSLATED_COMPONENT_INSTANCE_UUID,
          'slot_name' => 'test_slot',
        ],
      ],
    ]);
    self::assertEntityIsValid($this->entity);
    self::assertSame(SAVED_NEW, $this->entity->save());
  }

  /**
   * {@inheritdoc}
   *
   * A ContentTemplate is previewed through its dedicated layout GET endpoint,
   * passing a preview node of the template's target bundle.
   */
  protected function previewThroughLayoutController(string $preview_langcode): void {
    \assert($this->entity instanceof ContentTemplate);
    $node = Node::create(['type' => 'article', 'title' => 'Preview node', 'status' => TRUE]);
    $node->save();
    \Drupal::entityTypeManager()->getStorage(Component::ENTITY_TYPE_ID)->resetCache();
    $path = Url::fromRoute('canvas.api.layout.get.content_template', [
      'entity' => $this->entity->id(),
      'preview_entity' => $node->id(),
    ])->toString();
    $prefix = $preview_langcode === 'en' ? '' : "/$preview_langcode";
    $response = $this->request(Request::create($prefix . $path));
    self::assertSame(Response::HTTP_OK, $response->getStatusCode(), (string) $response->getContent());
  }

  /**
   * {@inheritdoc}
   */
  protected function additionalPreviewPermissions(): array {
    // The layout GET route requires view access to the preview node.
    return ['access content'];
  }

  /**
   * Tests that an exposed_slot label keeps the override alive on publish.
   *
   * ContentTemplate stores exposed_slots data in the LanguageConfigOverride
   * alongside component_tree. When every translatable component_tree input is
   * deleted, the component_tree side of the override empties — but the
   * translated exposed_slot label must survive reconciliation, and publishing
   * must NOT delete the live record. Contrast with
   * ::testPublishDeletesEmptyOverride(), where nothing else remains and the
   * record is deleted.
   *
   * @legacy-covers \Drupal\canvas\EntityHandlers\StagedLanguageConfigOverrideStorage
   */
  public function testExposedSlotLabelOverridePreserved(): void {
    \assert($this->entity instanceof ComponentTreeConfigEntityBase);
    // Write a Spanish override that includes both component_tree and
    // exposed_slots translations.
    $language_manager = \Drupal::languageManager();
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    $override = $language_manager->getLanguageConfigOverride('es', $this->entity->getConfigDependencyName());
    \assert($override instanceof LanguageConfigOverride);
    $override->set('component_tree', [
      static::TRANSLATED_COMPONENT_INSTANCE_UUID => [
        'inputs' => self::ES_TRANSLATION_INPUTS,
      ],
    ]);
    // Translations only override the translatable `label`; the structural keys
    // `component_uuid` and `slot_name` remain in the base config.
    $override->set('exposed_slots.test_slot.label', 'ranura de prueba');
    $override->save();
    // @see \Drupal\canvas\Plugin\Validation\Constraint\CanvasConfigEntityTranslationsAreValidConstraintValidator
    self::assertEntityIsValid($this->entity);

    // Delete ALL translatable props — this empties the component_tree side of
    // the override on reconciliation.
    $this->removeAllProps();

    $tree = $this->entity->getComponentTree();
    $manager = $this->container->get(ComponentSourceManager::class);
    \assert($manager instanceof ComponentSourceManager);
    $manager->updateComponentInstances($tree);

    // Staged reconciliation: the emptied component_tree is pruned, but the slot
    // label survives, so the staged override is not empty.
    $staged = $this->entity->getTranslation('es');
    self::assertNull($staged->getData('component_tree'), 'Emptied component_tree must be pruned from the staged override.');
    self::assertSame('ranura de prueba', $staged->getData('exposed_slots.test_slot.label'), 'Exposed slot label override must survive reconciliation.');
    self::assertFalse($staged->isEmpty(), 'Staged override must not be empty while the slot label remains.');

    // After publishing, the live override must NOT be deleted: only the
    // translated slot label remains.
    $this->updateAndPublishOverrides();
    $live = $language_manager->getLanguageConfigOverride('es', $this->entity->getConfigDependencyName());
    \assert($live instanceof LanguageConfigOverride);
    self::assertFalse($live->isNew(), 'Override must survive because a non-tree translation (slot label) remains.');
    self::assertSame('ranura de prueba', $live->get('exposed_slots.test_slot.label'), 'Translated slot label must survive publish.');
    self::assertArrayNotHasKey('component_tree', $live->getRawData(), 'Emptied component_tree key must be removed entirely from the published override.');
  }

  /**
   * Tests that a translated literal of a transform stays the only override.
   *
   * The translation of a prop populated by an adapted prop source holds its
   * literals at nested keys. Reconciliation must keep exactly those, not the
   * whole merged source: that would copy the fields and settings of the
   * transform into the translation, and hide later edits of them.
   *
   * @see \Drupal\canvas\ComponentSource\ComponentSourceManager::updateConfigEntityTranslation()
   */
  public function testTranslatedLiteralOfTransformReconciled(): void {
    \assert($this->entity instanceof ContentTemplate);
    $fallback = [
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => [
        'value' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
        ],
        'default' => [
          'sourceType' => 'static:field_item:string',
          'value' => 'Untitled',
          'expression' => 'ℹ︎string␟value',
        ],
      ],
    ];
    $tree = $this->entity->get('component_tree');
    $tree[static::TRANSLATED_COMPONENT_INSTANCE_UUID]['inputs']['optional_text'] = $fallback;
    $this->entity->set('component_tree', \array_values($tree));
    self::assertEntityIsValid($this->entity);
    $this->entity->save();
    $translated_inputs = [
      'required_text' => 'Hola mundo',
      'optional_text' => ['adapterInputs' => ['default' => ['value' => 'Sin título']]],
    ];
    $this->createComponentTreeTranslation('es', $translated_inputs);

    $this->addOptionalProp();
    $manager = $this->container->get(ComponentSourceManager::class);
    \assert($manager instanceof ComponentSourceManager);
    self::assertTrue($manager->updateComponentInstances($this->entity->getComponentTree()));

    // The staged override is unchanged: no key of the transform was added.
    self::assertSame($translated_inputs, $this->entity->getTranslation('es')->getData('component_tree.' . static::TRANSLATED_COMPONENT_INSTANCE_UUID . '.inputs'));
    $translated = $this->entity->getTranslatedComponentTree('es')->getValue()[0]['inputs']['optional_text'];
    self::assertSame('Sin título', $translated['adapterInputs']['default']['value']);
  }

}
