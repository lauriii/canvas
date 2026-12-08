<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ComponentSource\ComponentSourceManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Form\ComponentInstanceForm;
use Drupal\canvas\Plugin\Canvas\ComponentSource\JsComponent;
use Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Component\Utility\NestedArray;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Form\FormState;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\Url;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;

/**
 * Tests no-code components: synced patterns rendered as components.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCode
 * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\NoCodeDiscovery
 * @legacy-covers \Drupal\canvas\NoCodeRenderContext
 * @legacy-covers \Drupal\canvas\PropSource\ComponentPropSource
 * @legacy-covers \Drupal\canvas\Plugin\Validation\Constraint\ValidNoCodeComponentConstraintValidator
 */
#[Group('canvas')]
#[Group('#slow')]
#[RunTestsInSeparateProcesses]
final class NoCodeComponentTest extends ApiLayoutControllerTestBase {

  use AutoSaveRequestTestTrait;
  use ConstraintViolationsTestTrait;

  private const string PATTERN_ID = 'card';
  private const string COMPONENT_ID = NoCode::SOURCE_PLUGIN_ID . '.' . self::PATTERN_ID;

  /**
   * The component instance in the pattern's tree that renders the title.
   */
  private const string CARD_UUID = '0b8f4a52-5a3e-4c4f-9f0a-3f5c1c6c7a01';

  /**
   * A heading in the `the_body` slot of the card, so that slot is not empty.
   */
  private const string BODY_HEADING_UUID = '0b8f4a52-5a3e-4c4f-9f0a-3f5c1c6c7a02';

  private const string INSTANCE_UUID = '9a1c3e6d-2b0f-4d8e-8f3a-6e5d4c3b2a01';
  private const string FOOTER_CHILD_UUID = '9a1c3e6d-2b0f-4d8e-8f3a-6e5d4c3b2a02';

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
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION]);
  }

  /**
   * The props of the card: a required title, with an example.
   *
   * @return array<string, array<string, mixed>>
   */
  private static function cardProps(): array {
    return [
      'title' => [
        'title' => 'Title',
        'type' => 'string',
        'examples' => ['Example title'],
      ],
    ];
  }

  /**
   * The tree of the card: its title linked to the `title` prop.
   *
   * @return list<array{uuid: string, component_id: string, component_version: string, parent_uuid?: string, slot?: string, inputs: array<string, array<mixed>|bool|float|int|string>}>
   */
  private static function cardTree(string $body_heading = 'Inner heading'): array {
    return [
      [
        'uuid' => self::CARD_UUID,
        'component_id' => 'sdc.canvas_test_sdc.props-slots',
        'component_version' => self::activeVersion('sdc.canvas_test_sdc.props-slots'),
        'inputs' => [
          'heading' => [
            'sourceType' => PropSource::ComponentProp->value,
            'prop' => 'title',
          ],
        ],
      ],
      [
        'uuid' => self::BODY_HEADING_UUID,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => self::activeVersion('sdc.canvas_test_sdc.heading'),
        'parent_uuid' => self::CARD_UUID,
        'slot' => 'the_body',
        'inputs' => [
          'text' => $body_heading,
          'element' => 'h3',
        ],
      ],
    ];
  }

  private static function activeVersion(string $component_id): string {
    $component = Component::load($component_id);
    self::assertInstanceOf(Component::class, $component);
    return $component->getActiveVersion();
  }

  /**
   * Creates the values of the synced card pattern.
   *
   * @return array<string, mixed>
   */
  private static function cardValues(): array {
    return [
      'id' => self::PATTERN_ID,
      'label' => 'Card',
      'synced' => TRUE,
      'props' => self::cardProps(),
      'required' => ['title'],
      'slots' => [
        'footer' => [
          'label' => 'Footer',
          'component_uuid' => self::CARD_UUID,
          'slot_name' => 'the_footer',
        ],
      ],
      'component_tree' => self::cardTree(),
    ];
  }

  private static function createCard(): Pattern {
    $pattern = Pattern::create(self::cardValues());
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->save();
    return $pattern;
  }

  /**
   * Creates a page with an instance of the card, with a child in its footer.
   */
  private static function createPage(string $title = 'Hi'): Page {
    $page = Page::create([
      'title' => 'Page with a card',
      'components' => [
        [
          'uuid' => self::INSTANCE_UUID,
          'component_id' => self::COMPONENT_ID,
          'component_version' => self::activeVersion(self::COMPONENT_ID),
          'inputs' => [
            'title' => $title,
          ],
        ],
        [
          'uuid' => self::FOOTER_CHILD_UUID,
          'component_id' => 'sdc.canvas_test_sdc.heading',
          'component_version' => self::activeVersion('sdc.canvas_test_sdc.heading'),
          'parent_uuid' => self::INSTANCE_UUID,
          'slot' => 'footer',
          'inputs' => [
            'text' => 'Footer text',
            'element' => 'h2',
          ],
        ],
      ],
    ]);
    self::assertSame([], self::violationsToArray($page->validate()));
    $page->save();
    return $page;
  }

  /**
   * Removes the preview annotations from HTML.
   */
  private static function withoutAnnotations(string $html): string {
    return (string) \preg_replace('/<!-- canvas-[^>]* -->/', '', $html);
  }

  private function renderToString(array $build): string {
    $renderer = $this->container->get(RendererInterface::class);
    \assert($renderer instanceof RendererInterface);
    return (string) $renderer->renderInIsolation($build);
  }

  /**
   * A synced pattern is the Component `no_code.<pattern ID>`.
   */
  public function testComponentGeneration(): void {
    self::createCard();

    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    self::assertInstanceOf(NoCode::class, $component->getComponentSource());
    self::assertSame('Card', $component->label());
    // The Library lists the folder under its Components tab.
    self::assertSame('No-code components', $component->getComponentSource()->determineDefaultFolder());
    $prop_field_definitions = $component->getSettings()['prop_field_definitions'];
    self::assertSame(['title'], \array_keys($prop_field_definitions));
    self::assertTrue($prop_field_definitions['title']['required']);
    self::assertSame('string', $prop_field_definitions['title']['field_type']);
    self::assertSame(['footer'], \array_keys($component->getSlotDefinitions()));
    self::assertContains('canvas.pattern.' . self::PATTERN_ID, $component->getDependencies()['config']);
    self::assertSame([], self::violationsToArray($component->getTypedData()->validate()));

    // Saving the tree alone does not create a new version.
    $original_version = $component->getActiveVersion();
    $pattern = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $pattern);
    $pattern->set('label', 'Renamed card')->save();
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    self::assertSame($original_version, $component->getActiveVersion());
    self::assertSame('Renamed card', $component->label());

    // Changing the props does, like it does for code components.
    $pattern->set('props', self::cardProps() + [
      'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['A subtitle']],
    ])->save();
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    self::assertNotSame($original_version, $component->getActiveVersion());
    self::assertSame(['title', 'subtitle'], \array_keys($component->getSettings()['prop_field_definitions']));
    self::assertFalse($component->getSettings()['prop_field_definitions']['subtitle']['required']);

    // An unsynced pattern is not a component.
    Pattern::create(['id' => 'plain', 'label' => 'Plain', 'component_tree' => []])->save();
    self::assertNull(Component::load(NoCode::SOURCE_PLUGIN_ID . '.plain'));
  }

  /**
   * Reordering slots keeps the version, and reordering is an auto-save change.
   */
  public function testSlotOrder(): void {
    $pattern = self::createCard();
    $pattern->set('slots', [
      'zebra' => ['label' => 'Zebra', 'component_uuid' => self::CARD_UUID, 'slot_name' => 'the_colophon'],
    ] + $pattern->getSlots());
    $pattern->set('props', $pattern->getProps() + [
      'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['Example subtitle']],
    ]);
    $pattern->save();
    $pattern = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $pattern);
    self::assertSame(['zebra', 'footer'], \array_keys($pattern->getSlots()));
    $version = self::activeVersion(self::COMPONENT_ID);

    // The active version gets the new order, which existing instances use for
    // their slots.
    $pattern->set('slots', \array_reverse($pattern->getSlots(), TRUE))->save();
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    self::assertSame($version, $component->getActiveVersion());
    self::assertSame(['footer', 'zebra'], \array_keys($component->getSlotDefinitions()));

    // An auto-save that only reorders the slots or the props is a change, and
    // one that restores their order is not.
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    foreach (['slots', 'props'] as $key) {
      $pattern->set($key, \array_reverse($pattern->get($key), TRUE));
      $auto_save_manager->saveEntity($pattern);
      self::assertFalse($auto_save_manager->getAutoSaveEntity($pattern)->isEmpty(), $key);
      $pattern->set($key, \array_reverse($pattern->get($key), TRUE));
      $auto_save_manager->saveEntity($pattern);
      self::assertTrue($auto_save_manager->getAutoSaveEntity($pattern)->isEmpty(), $key);
    }
  }

  /**
   * Instances render the pattern's tree with their props and slot content.
   */
  public function testRender(): void {
    $pattern = self::createCard();
    $page = self::createPage('Hi');

    // An instance that leaves a required prop empty is not valid. The message
    // names the prop and the component, not the prop's machine name.
    $empty_title = Page::create([
      'title' => 'Page with an empty card title',
      'components' => [
        [
          'uuid' => self::INSTANCE_UUID,
          'component_id' => self::COMPONENT_ID,
          'component_version' => self::activeVersion(self::COMPONENT_ID),
          'inputs' => ['title' => ''],
        ],
      ],
    ]);
    self::assertSame([
      'components.0.inputs.' . self::INSTANCE_UUID . '.title' => '"Title" in Card is required.',
    ], self::violationsToArray($empty_title->validate()));

    // The linked heading renders the instance's value, and the instance's slot
    // content renders in the inner slot the pattern exposes.
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertStringContainsString('>Hi</h1>', $html);
    self::assertStringNotContainsString('Example title', $html);
    self::assertMatchesRegularExpression('#component--props-slots--body">\s*<h3[^>]*>Inner heading</h3>#', $html);
    self::assertMatchesRegularExpression('#component--props-slots--footer">\s*<h2[^>]*>Footer text</h2>#', $html);

    // In preview, the instance and its slot are annotated, but the components
    // of the pattern's tree are not: the instance is edited as a whole.
    $preview = $this->renderToString($page->getComponentTree()->toRenderable($page, TRUE));
    self::assertStringContainsString('<!-- canvas-start-' . self::INSTANCE_UUID . ' -->', $preview);
    self::assertStringContainsString('<!-- canvas-slot-start-' . self::INSTANCE_UUID . '/footer -->', $preview);
    self::assertStringContainsString('<!-- canvas-slot-end-' . self::INSTANCE_UUID . '/footer -->', $preview);
    self::assertStringContainsString('<!-- canvas-start-' . self::FOOTER_CHILD_UUID . ' -->', $preview);
    self::assertStringNotContainsString('canvas-start-' . self::CARD_UUID, $preview);
    self::assertStringNotContainsString('canvas-start-' . self::BODY_HEADING_UUID, $preview);
    self::assertMatchesRegularExpression('#component--props-slots--footer">\s*<!-- canvas-slot-start-' . self::INSTANCE_UUID . '/footer -->#', $preview);

    // Rendered by itself, as in the pattern editor, the linked heading renders
    // the prop's example.
    $html = $this->renderToString($pattern->getComponentTree()->toRenderable($pattern));
    self::assertStringContainsString('>Example title</h1>', $html);

    // A link that is not valid, such as after the prop's type changed, renders
    // the input's default value instead of the prop's example, which would not
    // be a valid value for the input. Publishing reports the link.
    $pattern->set('props', ['title' => ['title' => 'Title', 'type' => 'integer', 'examples' => [0]]]);
    $html = $this->renderToString($pattern->getComponentTree()->toRenderable($pattern));
    self::assertStringContainsString('>There goes my hero</h1>', $html);
    $pattern->set('props', self::cardProps());
    $pattern->set('required', []);
    $html = $this->renderToString($pattern->getComponentTree()->toRenderable($pattern));
    self::assertStringContainsString('>There goes my hero</h1>', $html);
    $pattern = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $pattern);

    // A design change reaches every instance.
    $pattern->setComponentTree(self::cardTree('Changed inner heading'))->save();
    $page = Page::load($page->id());
    self::assertInstanceOf(Page::class, $page);
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertStringContainsString('Changed inner heading', $html);
    self::assertStringContainsString('>Hi</h1>', $html);

    // New props render their examples in instances that are stored against an
    // older version: a required prop, and an optional prop too, because it may
    // replace a value that the tree showed before.
    $original_version = $page->getComponentTree()->getComponentTreeItemByUuid(self::INSTANCE_UUID)?->getComponentVersion();
    $tree = self::cardTree();
    $tree[] = [
      'uuid' => '0b8f4a52-5a3e-4c4f-9f0a-3f5c1c6c7a03',
      'component_id' => 'sdc.canvas_test_sdc.heading',
      'component_version' => self::activeVersion('sdc.canvas_test_sdc.heading'),
      'parent_uuid' => self::CARD_UUID,
      'slot' => 'the_body',
      'inputs' => [
        'text' => [
          'sourceType' => PropSource::ComponentProp->value,
          'prop' => 'subtitle',
        ],
        'element' => 'h4',
      ],
    ];
    $tree[] = [
      'uuid' => '0b8f4a52-5a3e-4c4f-9f0a-3f5c1c6c7a05',
      'component_id' => 'sdc.canvas_test_sdc.date',
      'component_version' => self::activeVersion('sdc.canvas_test_sdc.date'),
      'parent_uuid' => self::CARD_UUID,
      'slot' => 'the_body',
      'inputs' => [
        'caption' => [
          'sourceType' => PropSource::ComponentProp->value,
          'prop' => 'caption',
        ],
      ],
    ];
    $pattern
      ->set('props', self::cardProps() + [
        'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['Example subtitle']],
        'caption' => ['title' => 'Caption', 'type' => 'string', 'examples' => ['Example caption']],
      ])
      ->set('required', ['title', 'subtitle'])
      ->setComponentTree($tree)
      ->save();
    // The statically cached page holds the previous Component.
    $page_id = $page->id();
    self::assertNotNull($page_id);
    $page = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged($page_id);
    self::assertInstanceOf(Page::class, $page);
    self::assertSame($original_version, $page->getComponentTree()->getComponentTreeItemByUuid(self::INSTANCE_UUID)?->getComponentVersion());
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertMatchesRegularExpression('#<h4[^>]*>Example subtitle</h4>#', $html);
    self::assertStringContainsString('<figcaption>Example caption</figcaption>', $html);
    self::assertStringContainsString('>Hi</h1>', $html);

    // Updating the instance, as opening it in the editor does, stores the
    // examples.
    self::assertTrue($this->container->get(ComponentSourceManager::class)->updateComponentInstances($page->getComponentTree()));
    $instance = $page->getComponentTree()->getComponentTreeItemByUuid(self::INSTANCE_UUID);
    self::assertSame(self::activeVersion(self::COMPONENT_ID), $instance?->getComponentVersion());
    self::assertSame('Example caption', $instance->getInputs()['caption'] ?? NULL);
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertMatchesRegularExpression('#<h4[^>]*>Example subtitle</h4>#', $html);
    self::assertStringContainsString('<figcaption>Example caption</figcaption>', $html);

    // An optional prop that an instance of its version leaves empty stays
    // empty.
    $inputs = $instance->getInputs();
    unset($inputs['caption']);
    $instance->setInput($inputs);
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertStringNotContainsString('<figcaption>', $html);
  }

  /**
   * A pattern that contains itself renders an error instead of recursing.
   */
  public function testSelfNesting(): void {
    $this->container->get(ConfigFactoryInterface::class)->getEditable('system.logging')->set('error_level', ERROR_REPORTING_DISPLAY_VERBOSE)->save();
    $card = self::createCard();

    // A second no-code component that contains the card.
    $outer = Pattern::create([
      'id' => 'outer',
      'label' => 'Outer',
      'synced' => TRUE,
      'component_tree' => [
        [
          'uuid' => '5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e01',
          'component_id' => self::COMPONENT_ID,
          'component_version' => self::activeVersion(self::COMPONENT_ID),
          'inputs' => ['title' => 'Card in outer'],
        ],
      ],
    ]);
    self::assertSame([], self::violationsToArray($outer->getTypedData()->validate()));
    $outer->save();

    // The card now contains the outer component, which contains the card.
    $tree = [
      ...self::cardTree(),
      [
        'uuid' => '5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e02',
        'component_id' => NoCode::SOURCE_PLUGIN_ID . '.outer',
        'component_version' => self::activeVersion(NoCode::SOURCE_PLUGIN_ID . '.outer'),
        'parent_uuid' => self::CARD_UUID,
        'slot' => 'the_colophon',
        'inputs' => [],
      ],
    ];
    $card->setComponentTree($tree)->save();

    // The card instance inside the outer component fails to render, because
    // the card is already rendering. The rest of the page renders.
    $page = self::createPage('Hi');
    $html = $this->renderToString($page->getComponentTree()->toRenderable($page));
    self::assertStringContainsString('>Hi</h1>', $html);
    self::assertStringContainsString('>Footer text</h2>', $html);
    self::assertMatchesRegularExpression('#component--props-slots--colophon">\s*<div data-component-uuid="5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e01"><pre[^>]*><code>LogicException occurred during rendering of component 5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e01 in Pattern Outer \(outer\): The card component contains itself.</code></pre></div>#', $html);
    self::assertStringNotContainsString('Card in outer', $html);

    // Containing itself through another component is a validation error too,
    // whichever of the two components is validated.
    self::assertSame([
      'component_tree' => 'A component cannot contain itself. "Outer" contains this component.',
    ], self::violationsToArray($card->getTypedData()->validate()));
    self::assertSame([
      'component_tree' => 'A component cannot contain itself. "Card" contains this component.',
    ], self::violationsToArray($outer->getTypedData()->validate()));

    // Containing itself directly is a validation error.
    $card->setComponentTree([
      ...self::cardTree(),
      [
        'uuid' => '5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e02',
        'component_id' => self::COMPONENT_ID,
        'component_version' => self::activeVersion(self::COMPONENT_ID),
        'parent_uuid' => self::CARD_UUID,
        'slot' => 'the_colophon',
        'inputs' => ['title' => 'Myself'],
      ],
    ]);
    self::assertSame([
      'component_tree' => 'A component cannot contain itself.',
    ], self::violationsToArray($card->getTypedData()->validate()));
  }

  /**
   * A component cannot be deleted while it is in use.
   *
   * The pattern usage route reports the same answer, so the UI can tell before
   * a delete is attempted, and where the component is used.
   *
   * @legacy-covers \Drupal\canvas\EntityHandlers\ContentCreatorVisibleCanvasConfigEntityAccessControlHandler
   * @legacy-covers \Drupal\canvas\Controller\ApiUsageControllers::pattern
   */
  public function testDeleteAccess(): void {
    $card = self::createCard();
    $access_handler = $this->container->get(EntityTypeManagerInterface::class)->getAccessControlHandler(Pattern::ENTITY_TYPE_ID);
    $assert_deletable = function (bool $expected, array $usages = []) use ($access_handler, $card): void {
      $access_handler->resetCache();
      $url = Url::fromRoute('canvas.api.usage.pattern.individual', ['pattern' => $card->id()])->toString();
      self::assertSame(
        ['deletable' => $expected] + ($expected ? [] : ['usages' => $usages]),
        self::decodeResponse($this->request(Request::create($url))),
      );
      $access_handler->resetCache();
    };
    $page_usage = ['label' => 'Page with a card', 'type' => 'page'];
    $allowed = AccessResult::allowed()->addCacheContexts(['user.permissions']);
    self::assertEquals($allowed, $card->access('delete', NULL, TRUE));
    $assert_deletable(TRUE);

    $page = self::createPage();
    $access_handler->resetCache();
    self::assertEquals(
      AccessResult::forbidden('This component is in use in a default revision and cannot be deleted.')->addCacheContexts(['user.permissions']),
      $card->access('delete', NULL, TRUE),
    );
    // The page is listed once, though both its default and its latest
    // revision use the component.
    $assert_deletable(FALSE, [$page_usage]);

    // An auto-saved instance is a usage too. The page is listed with its
    // auto-saved title, which is the title the editor shows.
    $tree = $page->get('components')->getValue();
    $page->set('components', [])->save();
    $access_handler->resetCache();
    self::assertEquals($allowed, $card->access('delete', NULL, TRUE));
    $assert_deletable(TRUE);
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    $auto_save_manager->saveEntity($page->set('components', $tree)->set('title', 'Draft title'));
    $access_handler->resetCache();
    self::assertEquals(
      AccessResult::forbidden('This component is in use in a Canvas auto-save and cannot be deleted.')->addCacheContexts(['user.permissions']),
      $card->access('delete', NULL, TRUE),
    );
    $page_usage['label'] = 'Draft title';
    $assert_deletable(FALSE, [$page_usage]);

    // Another component that contains it is listed as a component.
    $outer = Pattern::create([
      'id' => 'outer',
      'label' => 'Outer',
      'synced' => TRUE,
      'component_tree' => [
        [
          'uuid' => '5d0c7f8e-1a2b-4c3d-8e9f-0a1b2c3d4e01',
          'component_id' => self::COMPONENT_ID,
          'component_version' => self::activeVersion(self::COMPONENT_ID),
          'inputs' => ['title' => 'Card in outer'],
        ],
      ],
    ]);
    $outer->save();
    $assert_deletable(FALSE, [['label' => 'Outer', 'type' => 'component'], $page_usage]);
    $outer->delete();

    $auto_save_manager->delete($page);
    $access_handler->resetCache();
    self::assertEquals($allowed, $card->access('delete', NULL, TRUE));

    // Deleting it deletes the component.
    $card->delete();
    self::assertNull(Component::load(self::COMPONENT_ID));
  }

  /**
   * Validation of the no-code component parts of a pattern.
   *
   * @param array<string, mixed> $changes
   *   Values to set in the values of the card, keyed by dot-separated path.
   * @param array<string, string> $expected
   *   The expected violation messages, keyed by property path.
   */
  #[DataProvider('providerValidation')]
  public function testValidation(array $changes, array $expected): void {
    // The card is saved, so its props are published.
    self::createCard();
    $values = self::cardValues();
    foreach ($changes as $path => $value) {
      NestedArray::setValue($values, \explode('.', (string) $path), $value, TRUE);
    }
    $actual = self::violationsToArray(Pattern::create($values)->getTypedData()->validate());
    \ksort($expected);
    \ksort($actual);
    self::assertSame($expected, $actual);
  }

  /**
   * @return iterable<string, array{array<string, mixed>, array<string, string>}>
   */
  public static function providerValidation(): iterable {
    $link = static fn (string $prop): array => [
      'sourceType' => PropSource::ComponentProp->value,
      'prop' => $prop,
    ];
    $tone = static fn (array $enum): array => [
      'title' => 'Tone',
      'type' => 'string',
      'enum' => $enum,
      'meta:enum' => \array_combine($enum, \array_map('ucfirst', $enum)),
    ];
    $heading = 'component_tree.' . self::CARD_UUID . '.inputs.heading';

    yield 'only synced patterns have props, slots, or links' => [
      ['id' => 'unsynced', 'synced' => FALSE, 'required' => [], 'slots' => []],
      [
        '' => 'A pattern cannot have props or slots. Convert it to a component to add them.',
        $heading => '"Heading" in Canvas test SDC with props and slots is linked to a prop of another component, so it has no value here. Remove Canvas test SDC with props and slots and add it again.',
      ],
    ];
    yield 'links and required props must name existing props of the same type' => [
      [
        'required' => ['title', 'missing'],
        'component_tree.0.inputs.heading.prop' => 'nope',
        'component_tree.1.inputs.element' => $link('title'),
      ],
      [
        'required' => '"missing" is marked as required, but it is not a prop of this component.',
        $heading => '"Heading" in Canvas test SDC with props and slots is linked to a prop that no longer exists. Link it to another prop or unlink it.',
        'component_tree.' . self::BODY_HEADING_UUID . '.inputs.element' => '"Element" in Heading cannot be linked to "Title", because they have different types. Link it to another prop or unlink it.',
      ],
    ];
    yield 'a list input links only to a list prop with the same options' => [
      ['props.tone' => $tone(['primary']), 'component_tree.1.inputs.style' => $link('tone')],
      [
        'component_tree.' . self::BODY_HEADING_UUID . '.inputs.style' => '"Style" in Heading cannot be linked to "Tone", because they have different options. Give "Tone" the same options, or link another prop.',
      ],
    ];
    yield 'the order of list options does not matter' => [
      ['props.tone' => $tone(['secondary', 'primary']), 'component_tree.1.inputs.style' => $link('tone')],
      [],
    ];
    // An instance can leave an optional prop empty.
    yield 'a required input links only to a required prop' => [
      ['required' => []],
      [
        $heading => '"Heading" in Canvas test SDC with props and slots is required, so it can only be linked to a required prop. Make "Title" required, or link another prop.',
      ],
    ];
    // Otherwise, the component would be disabled once the pattern is saved.
    yield 'props meet the requirements of all components' => [
      [
        'props.tags' => ['title' => 'Tags', 'type' => 'array', 'items' => ['type' => 'string'], 'examples' => [['A tag']]],
        'required' => ['title', 'tags'],
      ],
      [
        'props' => 'The props of this component are not valid: Multiple-cardinality prop &quot;tags&quot; is required, but does not specify `minItems: 1`.',
      ],
    ];
    // Prop names are keys, so they must be identifiers: "123" is an integer key
    // in PHP. A list needs an option, which the shared prop schema reports.
    yield 'prop names and list options' => [
      [
        'props.123' => ['title' => 'Digits', 'type' => 'string', 'examples' => ['A']],
        'props.2Col' => ['title' => '2 col', 'type' => 'string', 'examples' => ['B']],
        'props.columns' => ['title' => 'Columns', 'type' => 'integer', 'enum' => [], 'meta:enum' => []],
      ],
      [
        'props.123' => 'Rename "Digits". Prop names start with a letter and use only the letters a to z, numbers, and underscores.',
        'props.2Col' => 'Rename "2 col". Prop names start with a letter and use only the letters a to z, numbers, and underscores.',
        'props.columns.enum' => 'Add at least one option.',
      ],
    ];
    // Slots target an existing, empty slot in the tree, each slot in the tree
    // is used by one slot at most, and props and slots share one namespace.
    yield 'slot targets and names' => [
      [
        'slots.body' => ['label' => 'Body', 'component_uuid' => self::CARD_UUID, 'slot_name' => 'the_body'],
        'slots.missing_component' => ['label' => 'Missing', 'component_uuid' => '3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'slot_name' => 'the_body'],
        'slots.missing_slot' => ['label' => 'Missing slot', 'component_uuid' => self::CARD_UUID, 'slot_name' => 'the_nothing'],
        'slots.hi' => ['label' => 'Hi', 'component_uuid' => self::CARD_UUID, 'slot_name' => 'the_colophon'],
        'slots.copy' => ['label' => 'Copy', 'component_uuid' => self::CARD_UUID, 'slot_name' => 'the_footer'],
        'props.footer' => ['title' => 'Footer text', 'type' => 'string', 'examples' => ['Bye']],
      ],
      [
        'slots.body' => 'Remove the content from the "Body" slot. Pages fill component slots.',
        'slots.missing_component' => 'The "Missing" slot belongs to a component that was removed. Remove the slot.',
        'slots.missing_slot' => 'The "Missing slot" slot uses a slot that Canvas test SDC with props and slots does not have. Remove the slot.',
        'slots.hi' => '<em class="placeholder">&quot;hi&quot;</em> is not a valid slot name.',
        'slots.copy' => 'The "Copy" slot uses the same slot as the "Footer" slot. Remove one of them.',
        'props.footer' => 'The prop "Footer text" and the slot "Footer" have the same name. Remove one of them, and add it again with another name.',
      ],
    ];
    // Also when it is removed and added again with the same name.
    $integer_title = [
      'props.title' => ['title' => 'Title', 'type' => 'integer', 'examples' => [3]],
      'component_tree.0.inputs.heading' => 'Static heading',
    ];
    yield 'a published prop keeps its type' => [
      $integer_title,
      [
        'props.title' => 'The type of "Title" cannot change after the component is published. Add a prop with another name instead.',
      ],
    ];
    yield 'a new component can use any type' => [
      ['id' => 'new_card'] + $integer_title,
      [],
    ];
  }

  /**
   * The config API round-trips the definition; syncing is one-way.
   */
  public function testClientSideRoundTripAndOneWaySync(): void {
    $pattern = Pattern::createFromClientSide([
      'id' => 'converted',
      'name' => 'Converted',
      'synced' => FALSE,
    ]);
    $pattern->save();
    self::assertFalse($pattern->isSynced());
    self::assertArrayNotHasKey(NoCode::SOURCE_PLUGIN_ID . '.converted', Component::loadMultiple());

    // Converting a pattern creates the component.
    $pattern->updateFromClientSide([
      'synced' => TRUE,
      'props' => self::cardProps(),
      'required' => ['title'],
    ]);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->save();
    self::assertArrayHasKey(NoCode::SOURCE_PLUGIN_ID . '.converted', Component::loadMultiple());
    $normalized = $pattern->normalizeForClientSide()->values;
    self::assertTrue($normalized['synced']);
    self::assertEquals((object) self::cardProps(), $normalized['props']);
    self::assertSame(['title'], $normalized['required']);
    self::assertEquals(new \stdClass(), $normalized['slots']);

    // Props set from the client get `minItems` like code components do, so a
    // required list prop is valid.
    $tags = ['title' => 'Tags', 'type' => 'array', 'items' => ['type' => 'string'], 'examples' => [['A tag']]];
    $pattern->setComponentDefinitionFromClient(['props' => self::cardProps() + ['tags' => $tags], 'required' => ['title', 'tags']]);
    self::assertSame(1, $pattern->getProps()['tags']['minItems']);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->setComponentDefinitionFromClient(['props' => $pattern->getProps(), 'required' => ['title']]);
    self::assertArrayNotHasKey('minItems', $pattern->getProps()['tags']);

    // Unsyncing is a validation error, also for a component without props, and
    // refused when saving.
    $pattern->updateFromClientSide(['synced' => FALSE, 'name' => 'Still synced']);
    self::assertFalse($pattern->isSynced());
    self::assertSame(['synced' => 'A component cannot be turned back into a pattern.'], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->set('props', []);
    $pattern->set('required', []);
    self::assertSame(['synced' => 'A component cannot be turned back into a pattern.'], self::violationsToArray($pattern->getTypedData()->validate()));
    $this->expectException(\LogicException::class);
    $this->expectExceptionMessage('The synced pattern converted cannot be unsynced.');
    $pattern->save();
  }

  /**
   * The form state of a component instance form.
   */
  private static function formState(): FormState {
    $form_object = \Drupal::classResolver(ComponentInstanceForm::class);
    \assert($form_object instanceof ComponentInstanceForm);
    return (new FormState())->setFormObject($form_object);
  }

  /**
   * Inner component props can be linked to component props of the same shape.
   */
  public function testLinkSuggestions(): void {
    $pattern = self::createCard();
    $build_form = static function (string $uuid, string $component_id, array $inputs, ?Pattern $entity = NULL) use ($pattern): array {
      $component = Component::load($component_id);
      self::assertInstanceOf(Component::class, $component);
      return $component->getComponentSource()->buildComponentInstanceForm(['#parents' => []], self::formState(), $component, $uuid, $inputs, $entity ?? $pattern, $component->getSettings());
    };
    $heading_form = static fn (?Pattern $entity = NULL): array => $build_form(self::BODY_HEADING_UUID, 'sdc.canvas_test_sdc.heading', ['text' => 'Inner heading', 'element' => 'h3'], $entity);
    $linked_heading = ['heading' => ['sourceType' => PropSource::ComponentProp->value, 'prop' => 'title']];
    $suggestion = static fn (string $id, string $label): array => [
      'id' => $id,
      'label' => $label,
      'source' => ['sourceType' => PropSource::ComponentProp->value, 'prop' => $id],
    ];
    // Every input that a prop can be defined for is offered a new prop with
    // its shape, label, option labels, example, and required flag.
    $new_prop = static fn (array $prop, bool $required): array => [
      'id' => 'new-prop',
      'label' => 'New prop from this setting',
      'newProp' => ['prop' => $prop, 'required' => $required],
    ];
    $new_text_prop = $new_prop(['type' => 'string', 'title' => 'Text', 'examples' => ['A heading element']], TRUE);
    $new_style_prop = $new_prop([
      'type' => 'string',
      'enum' => ['primary', 'secondary'],
      'title' => 'Style',
      'meta:enum' => ['primary' => 'Primary', 'secondary' => 'Secondary'],
      'examples' => ['primary'],
    ], FALSE);

    // A linked prop shows the component prop's title instead of a widget.
    $form = $build_form(self::CARD_UUID, 'sdc.canvas_test_sdc.props-slots', $linked_heading);
    self::assertSame('linked_prop', $form['heading']['widget']['#type']);
    self::assertSame('Title', $form['heading']['widget']['#prop_source_label']);
    self::assertNull($form['heading']['widget']['#warning']);
    self::assertSame([
      $suggestion('title', 'Title'),
      $new_prop(['type' => 'string', 'title' => 'Heading', 'examples' => ['There goes my hero']], TRUE),
    ], $form['heading']['widget']['#field_link_suggestions']);

    // An unlinked string prop is offered the `title` prop. The heading element,
    // whose shape differs, is offered only a new prop. A required prop can be
    // linked only to required component props, because an instance can leave
    // an optional prop empty: an optional prop is listed with the reason.
    $pattern->set('props', self::cardProps() + [
      'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['A subtitle']],
    ]);
    $form = $heading_form();
    self::assertSame([
      $suggestion('title', 'Title'),
      $suggestion('subtitle', 'Subtitle') + ['disabledReason' => 'Make this prop required to link it.'],
      $new_text_prop,
    ], $form['text']['widget']['#prop_link_data']['suggestions']);
    self::assertSame([
      $new_prop(['type' => 'string', '$ref' => 'json-schema-definitions://canvas.module/heading-element', 'title' => 'Element', 'examples' => ['h1']], TRUE),
    ], $form['element']['widget']['#prop_link_data']['suggestions']);

    // A prop that references a schema, such as an image, is offered for a prop
    // that has the referenced schema resolved.
    $pattern->set('props', self::cardProps() + ['photo' => self::photoProp()]);
    $pattern->set('required', ['title', 'photo']);
    $form = $build_form(self::INSTANCE_UUID, 'sdc.canvas_test_sdc.image', ['image' => self::photoProp()['examples'][0]]);
    $suggestions = $form['image']['widget']['#prop_link_data']['suggestions'];
    self::assertSame([$suggestion('photo', 'Photo'), 'new-prop'], [$suggestions[0], $suggestions[1]['id']]);
    self::assertSame('json-schema-definitions://canvas.module/image', $suggestions[1]['newProp']['prop']['$ref']);

    // A draft list prop of the same type with other options is listed with the
    // options to give it. A published list prop keeps its options, so it is
    // not offered.
    $tone = ['title' => 'Tone', 'type' => 'string', 'enum' => ['primary'], 'meta:enum' => ['primary' => 'Primary']];
    $pattern->set('props', self::cardProps() + ['tone' => $tone]);
    $pattern->set('required', ['title']);
    self::assertSame([
      $suggestion('tone', 'Tone') + ['disabledReason' => 'Use the options primary, secondary to link it.'],
      $new_style_prop,
    ], $heading_form()['style']['widget']['#prop_link_data']['suggestions']);
    $published = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $published);
    $published->set('props', self::cardProps() + ['tone' => $tone])->save();
    self::assertSame([$new_style_prop], $heading_form()['style']['widget']['#prop_link_data']['suggestions']);

    // A link that stopped being valid when its prop changed shows the error
    // that publishing would report, without waiting for the publish.
    $pattern->set('props', ['title' => ['title' => 'Title', 'type' => 'integer', 'examples' => [0]]]);
    $form = $build_form(self::CARD_UUID, 'sdc.canvas_test_sdc.props-slots', $linked_heading);
    self::assertSame('"Heading" in Canvas test SDC with props and slots cannot be linked to "Title", because they have different types. Link it to another prop or unlink it.', (string) $form['heading']['widget']['#warning']);

    // Components in an unsynced pattern are offered nothing.
    $plain = Pattern::create(['id' => 'plain', 'label' => 'Plain', 'component_tree' => []]);
    self::assertArrayNotHasKey('#prop_link_data', $heading_form($plain)['text']['widget']);
  }

  /**
   * An image prop, in the code component prop format.
   *
   * @return array<string, mixed>
   */
  private static function photoProp(): array {
    return [
      'title' => 'Photo',
      'type' => 'object',
      '$ref' => 'json-schema-definitions://canvas.module/image',
      'examples' => [
        [
          'src' => 'https://placehold.co/1200x900@2x.png',
          'width' => 1200,
          'height' => 900,
          'alt' => 'Example image placeholder',
        ],
      ],
    ];
  }

  /**
   * An image input can be linked to an image prop.
   */
  public function testImageProp(): void {
    $image_uuid = '0b8f4a52-5a3e-4c4f-9f0a-3f5c1c6c7a03';
    $pattern = Pattern::create([
      'id' => 'gallery',
      'label' => 'Gallery',
      'synced' => TRUE,
      'props' => ['photo' => self::photoProp()] + self::cardProps(),
      'required' => ['photo', 'title'],
      'component_tree' => [
        [
          'uuid' => $image_uuid,
          'component_id' => 'sdc.canvas_test_sdc.image',
          'component_version' => self::activeVersion('sdc.canvas_test_sdc.image'),
          'inputs' => [
            'image' => [
              'sourceType' => PropSource::ComponentProp->value,
              'prop' => 'photo',
            ],
          ],
        ],
      ],
    ]);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));

    // A string prop has a different shape.
    $tree = $pattern->get('component_tree');
    $tree[0]['inputs']['image']['prop'] = 'title';
    $pattern->set('component_tree', $tree);
    self::assertSame([
      "component_tree.$image_uuid.inputs.image" => '"Image" in Test SDC Image cannot be linked to "Title", because they have different types. Link it to another prop or unlink it.',
    ], self::violationsToArray($pattern->getTypedData()->validate()));
    $tree[0]['inputs']['image']['prop'] = 'photo';
    $pattern->set('component_tree', $tree);

    // Media props are not broken: their example URLs follow the code component
    // contract, including the relative example URLs that ship with the module.
    $pattern->set('props', $pattern->get('props') + [
      'clip' => [
        'title' => 'Clip',
        'type' => 'object',
        '$ref' => 'json-schema-definitions://canvas.module/video',
        'examples' => [
          [
            'src' => JsComponent::EXAMPLE_VIDEO_HORIZONTAL,
            'poster' => 'https://placehold.co/1920x1080.png?text=Widescreen',
          ],
        ],
      ],
    ]);
    $pattern->set('required', ['photo', 'title', 'clip']);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->save();
    $component = Component::load(NoCode::SOURCE_PLUGIN_ID . '.gallery');
    self::assertInstanceOf(Component::class, $component);
    $client_side = $component->normalizeForClientSide();
    self::assertFalse($client_side->values['broken']);
    // The preview is rendered while normalizing.
    self::assertStringContainsString('https://placehold.co/1200x900@2x.png', (string) ($client_side->preview['#markup'] ?? ''));
    $canvas_path = $this->container->get(ExtensionPathResolver::class)->getPath('module', 'canvas');
    self::assertSame('/' . $canvas_path . JsComponent::EXAMPLE_VIDEO_HORIZONTAL, $client_side->values['propSources']['clip']['default_values']['resolved']['src']);
  }

  /**
   * Builds the component instance form, as the pattern editor requests it.
   *
   * @param \Drupal\canvas\Entity\Pattern $pattern
   *   The stored pattern.
   * @param string $uuid
   *   The component instance UUID.
   * @param array<string, mixed> $model
   *   The client-side model of the component instance.
   * @param array{props: array<string, mixed>, required: list<string>}|null $no_code
   *   The no-code component props the client is editing, if it sends them.
   *
   * @return array<string, mixed>
   *   The component instance's form.
   */
  private function buildInstanceForm(Pattern $pattern, string $uuid, array $model, ?array $no_code = NULL): array {
    $item = $pattern->getComponentTree()->getComponentTreeItemByUuid($uuid);
    self::assertNotNull($item);
    $request = Request::create('/canvas/api/v0/form/component-instance/pattern/' . $pattern->id(), 'PATCH', [
      'form_canvas_tree' => \json_encode([
        'nodeType' => 'component',
        'slots' => [],
        'type' => $item->getComponentId() . '@' . $item->getComponentVersion(),
        'uuid' => $uuid,
      ], JSON_THROW_ON_ERROR),
      'form_canvas_props' => \json_encode($model, JSON_THROW_ON_ERROR),
      'form_canvas_selected' => $uuid,
    ] + ($no_code === NULL ? [] : ['form_canvas_no_code' => \json_encode($no_code, JSON_THROW_ON_ERROR)]));
    $request_stack = $this->container->get(RequestStack::class);
    $request_stack->push($request);
    try {
      $form_state = self::formState();
      $form_object = $form_state->getFormObject();
      \assert($form_object instanceof ComponentInstanceForm);
      $form = $form_object->buildForm([], $form_state, $pattern);
    }
    finally {
      $request_stack->pop();
    }
    // The form has the same elements before and after the pattern becomes a
    // component, so the client does not reuse an input for another element.
    self::assertSame('hidden', $form['form_canvas_no_code']['#type']);
    self::assertSame($no_code === NULL ? '' : \json_encode($no_code, JSON_THROW_ON_ERROR), $form['form_canvas_no_code']['#value']);
    return $form['canvas_component_props'][$uuid];
  }

  /**
   * Links in the pattern editor use the props of the pattern's draft.
   */
  public function testLinkSuggestionsUseDraft(): void {
    $this->container->get(ThemeInstallerInterface::class)->install(['canvas_stark']);
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION]);
    $pattern = self::createCard();
    $url = Url::fromRoute('canvas.api.layout.get.pattern', ['entity' => self::PATTERN_ID])->toString();
    $content = $this->parentRequest(Request::create($url))->getContent();
    self::assertIsString($content);
    $model = \json_decode($content, TRUE)['model'];

    // Retitle the linked prop, and add a prop, in the draft only.
    $post = \json_decode($this->filterLayoutForPost($content), TRUE);
    $post['component']['props']['title']['title'] = 'Headline';
    $post['component']['props']['tagline'] = ['title' => 'Tagline', 'type' => 'string', 'examples' => ['A tagline']];
    $post['component']['required'][] = 'tagline';
    $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));

    $form = $this->buildInstanceForm($pattern, self::CARD_UUID, $model[self::CARD_UUID]);
    self::assertSame('Headline', $form['heading']['widget']['#prop_source_label']);
    $form = $this->buildInstanceForm($pattern, self::BODY_HEADING_UUID, $model[self::BODY_HEADING_UUID]);
    self::assertSame(['title', 'tagline', 'new-prop'], \array_column($form['text']['widget']['#prop_link_data']['suggestions'], 'id'));
    self::assertSame(['Headline', 'Tagline', 'New prop from this setting'], \array_column($form['text']['widget']['#prop_link_data']['suggestions'], 'label'));

    // The props the client sends are used instead of the draft's, because the
    // auto-save of a change to them can still be in flight.
    $no_code = [
      'props' => $post['component']['props'] + [
        'kicker' => ['title' => 'Kicker', 'type' => 'string', 'examples' => ['A kicker']],
      ],
      'required' => [...$post['component']['required'], 'kicker'],
    ];
    $form = $this->buildInstanceForm($pattern, self::BODY_HEADING_UUID, $model[self::BODY_HEADING_UUID], $no_code);
    self::assertSame(['title', 'tagline', 'kicker', 'new-prop'], \array_column($form['text']['widget']['#prop_link_data']['suggestions'], 'id'));
  }

  /**
   * Converting a pattern keeps its draft, which is converted too.
   */
  public function testConvertKeepsDraft(): void {
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);
    $values = self::cardValues();
    $values['synced'] = FALSE;
    $values['component_tree'][0]['inputs']['heading'] = 'Plain heading';
    unset($values['props'], $values['required'], $values['slots']);
    $pattern = Pattern::create($values);
    $pattern->save();

    // Edit the pattern, so it has a draft.
    $url = Url::fromRoute('canvas.api.layout.get.pattern', ['entity' => self::PATTERN_ID])->toString();
    $content = $this->parentRequest(Request::create($url))->getContent();
    self::assertIsString($content);
    $post = \json_decode($this->filterLayoutForPost($content), TRUE);
    $post['model'][self::CARD_UUID]['resolved']['heading'] = 'Draft heading';
    $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    $auto_save_manager = $this->container->get(AutoSaveManager::class);
    self::assertFalse($auto_save_manager->getAutoSaveEntity($pattern)->isEmpty());

    // Convert it, as the config API does.
    $pattern = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $pattern);
    $pattern->updateFromClientSide(['synced' => TRUE]);
    $pattern->save();

    $draft = $auto_save_manager->getAutoSaveEntity($pattern)->entity;
    self::assertInstanceOf(Pattern::class, $draft);
    self::assertTrue($draft->isSynced());
    self::assertSame('Draft heading', self::cardHeading($draft));

    // Publishing the draft keeps the pattern synced.
    self::assertSame(200, $this->makePublishAllRequest()->getStatusCode());
    $published = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $published);
    self::assertTrue($published->isSynced());
    self::assertSame('Draft heading', self::cardHeading($published));
  }

  /**
   * The heading input of the card's component instance.
   */
  private static function cardHeading(Pattern $pattern): mixed {
    $card = $pattern->getComponentTree()->getComponentTreeItemByUuid(self::CARD_UUID);
    self::assertNotNull($card);
    $inputs = $card->getInputs();
    self::assertIsArray($inputs);
    self::assertArrayHasKey('heading', $inputs);
    return $inputs['heading'];
  }

  /**
   * The layout API serves and stores the definition with the tree.
   */
  public function testLayoutApi(): void {
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);
    self::createCard();
    $url = Url::fromRoute('canvas.api.layout.get.pattern', ['entity' => self::PATTERN_ID])->toString();

    $response = $this->parentRequest(Request::create($url));
    $content = $response->getContent();
    self::assertIsString($content);
    $data = \json_decode($content, TRUE);
    self::assertEquals([
      'synced' => TRUE,
      'props' => self::cardProps(),
      'required' => ['title'],
      'slots' => self::cardValues()['slots'],
    ], $data['component']);
    // The linked input is kept as-is, and previews the prop's example.
    self::assertSame([
      'sourceType' => PropSource::ComponentProp->value,
      'prop' => 'title',
    ], $data['model'][self::CARD_UUID]['source']['heading']);
    self::assertSame('Example title', $data['model'][self::CARD_UUID]['resolved']['heading']);
    self::assertStringContainsString('>Example title</h1>', self::withoutAnnotations($data['html']));

    // Posting a changed definition stores it in the draft, with the tree.
    $post = \json_decode($this->filterLayoutForPost($content), TRUE);
    $post['component']['props']['title']['examples'] = ['Changed example'];
    $post['component']['props']['subtitle'] = ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['A subtitle']];
    $post['component']['slots'] = new \stdClass();
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertStringContainsString('>Changed example</h1>', self::withoutAnnotations(self::decodeResponse($response)['html']));

    $stored = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $stored);
    $draft = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($stored)->entity;
    self::assertInstanceOf(Pattern::class, $draft);
    self::assertSame(['Changed example'], $draft->getProps()['title']['examples']);
    self::assertSame([], $draft->getSlots());
    $card = $draft->getComponentTree()->getComponentTreeItemByUuid(self::CARD_UUID);
    self::assertNotNull($card);
    self::assertSame([
      'heading' => [
        'sourceType' => PropSource::ComponentProp->value,
        'prop' => 'title',
      ],
    ], $card->getInputs());
    self::assertSame([], self::violationsToArray($draft->getTypedData()->validate()));

    // The stored pattern is unchanged until the draft is published.
    self::assertSame(['Example title'], $stored->getProps()['title']['examples']);
    $original_version = self::activeVersion(self::COMPONENT_ID);

    // Publishing stores the definition and updates the component.
    self::assertSame(200, $this->makePublishAllRequest()->getStatusCode());
    $published = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $published);
    self::assertSame(['Changed example'], $published->getProps()['title']['examples']);
    self::assertSame([], $published->getSlots());
    $component = Component::load(self::COMPONENT_ID);
    self::assertInstanceOf(Component::class, $component);
    self::assertNotSame($original_version, $component->getActiveVersion());
    self::assertTrue($component->getSettings()['prop_field_definitions']['title']['required']);
    self::assertFalse($component->getSettings()['prop_field_definitions']['subtitle']['required']);
    self::assertSame([], $component->getSlotDefinitions());
  }

  /**
   * Opening a page after a slot is removed removes the slot's content.
   *
   * The layout API serves instances updated to the active version, and
   * auto-saves the page, because the update changes what it stores.
   */
  public function testLayoutGetAfterPublish(): void {
    $this->setUpCurrentUser([], [Page::EDIT_PERMISSION]);
    $pattern = self::createCard();
    $page = self::createPage();
    $url = Url::fromRoute('canvas.api.layout.get', [
      'entity_type' => Page::ENTITY_TYPE_ID,
      'entity' => $page->id(),
    ])->toString();

    $pattern->set('slots', [])->save();
    $data = self::decodeResponse($this->request(Request::create($url)));
    self::assertSame(self::COMPONENT_ID . '@' . self::activeVersion(self::COMPONENT_ID), $data['layout'][0]['components'][0]['type']);
    self::assertSame([], $data['layout'][0]['components'][0]['slots']);
    $draft = $this->container->get(AutoSaveManager::class)->getAutoSaveEntity($page)->entity;
    self::assertInstanceOf(Page::class, $draft);
    self::assertNull($draft->getComponentTree()->getComponentTreeItemByUuid(self::FOOTER_CHILD_UUID));
    self::assertSame(self::activeVersion(self::COMPONENT_ID), $draft->getComponentTree()->getComponentTreeItemByUuid(self::INSTANCE_UUID)?->getComponentVersion());
  }

  /**
   * Props and slots cannot take a name that the published component removed.
   *
   * Published page revisions keep the values of removed props and the content
   * of removed slots, so a prop or slot with the same name would show them on
   * the live pages again.
   */
  public function testRetiredNames(): void {
    $pattern = self::createCard();
    $page = self::createPage();
    $render_page = function () use ($page): string {
      $page_id = $page->id();
      self::assertNotNull($page_id);
      $page = $this->container->get(EntityTypeManagerInterface::class)->getStorage(Page::ENTITY_TYPE_ID)->loadUnchanged($page_id);
      self::assertInstanceOf(Page::class, $page);
      return $this->renderToString($page->getComponentTree()->toRenderable($page));
    };
    self::assertStringContainsString('Footer text', $render_page());
    self::assertSame(['props' => [], 'slots' => []], Pattern::getRetiredNames(self::PATTERN_ID));

    // A slot or prop that is removed in a draft can be added again before the
    // draft is published.
    $footer = $pattern->getSlots();
    $pattern->set('slots', []);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->set('slots', $footer);
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));

    // Once the removal is published, the page no longer shows the content.
    $pattern->set('props', self::cardProps() + [
      'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['A subtitle']],
    ])->save();
    $pattern->set('slots', [])->set('props', self::cardProps())->save();
    self::assertStringNotContainsString('Footer text', $render_page());
    self::assertSame(['props' => ['subtitle'], 'slots' => ['footer']], Pattern::getRetiredNames(self::PATTERN_ID));
    self::assertSame(['props' => ['subtitle'], 'slots' => ['footer']], $pattern->normalizeForClientSide()->values['retiredNames']);

    // The page revision still has the content, so the names cannot be used
    // again.
    $pattern->set('slots', $footer)->set('props', self::cardProps() + [
      'subtitle' => ['title' => 'Subtitle', 'type' => 'string', 'examples' => ['A subtitle']],
    ]);
    self::assertSame([
      'props.subtitle' => 'Rename "Subtitle". A removed prop of this component used this name, and published pages still have its values.',
      'slots.footer' => 'Rename the "Footer" slot. A removed slot of this component used this name, and published pages still have its content.',
    ], self::violationsToArray($pattern->getTypedData()->validate()));

    // Other names can be used, and the content stays gone.
    $pattern->set('slots', ['footer2' => $footer['footer']])->set('props', self::cardProps());
    self::assertSame([], self::violationsToArray($pattern->getTypedData()->validate()));
    $pattern->save();
    self::assertStringNotContainsString('Footer text', $render_page());
    self::assertSame(['props' => ['subtitle'], 'slots' => ['footer']], Pattern::getRetiredNames(self::PATTERN_ID));
  }

  /**
   * Inputs linked to component props only work inside that component.
   *
   * A component created inside a component keeps the links: it gets the same
   * props. A page cannot store links: they have no value there.
   */
  public function testLinksOutsideComponent(): void {
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, Page::EDIT_PERMISSION]);
    $card = self::createCard();
    $url = Url::fromRoute('canvas.api.config.post', ['canvas_config_entity_type_id' => Pattern::ENTITY_TYPE_ID])->toString();
    $get_violations = function (string $url, array $post): array {
      try {
        $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
      }
      catch (ConstraintViolationException $e) {
        return self::violationsToArray($e->getConstraintViolationList());
      }
      self::fail('The request was not rejected.');
    };

    // Without the props, the links are reported per component instance.
    $post = [
      'name' => 'Inner card',
      'synced' => TRUE,
    ] + $card->normalizeForClientSide()->values['layoutModel'];
    self::assertSame([
      'layout.' . self::CARD_UUID . '.inputs.heading' => '"Heading" in Canvas test SDC with props and slots is linked to a prop that no longer exists. Link it to another prop or unlink it.',
    ], $get_violations($url, $post));

    // With the props, the new component keeps the links.
    $post += ['props' => self::cardProps(), 'required' => ['title']];
    $response = $this->request(Request::create($url, method: 'POST', content: \json_encode($post, JSON_THROW_ON_ERROR)));
    self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
    $inner = Pattern::load(self::decodeResponse($response)['id']);
    self::assertInstanceOf(Pattern::class, $inner);
    self::assertEquals(self::cardProps(), $inner->getProps());
    self::assertSame(['title'], $inner->getRequired());
    self::assertSame([
      'sourceType' => PropSource::ComponentProp->value,
      'prop' => 'title',
    ], $inner->getComponentTree()->getComponentTreeItemByUuid(self::CARD_UUID)?->getInputs()['heading']);

    // A page auto-save that links an input is rejected.
    $page = self::createPage();
    $layout_url = Url::fromRoute('canvas.api.layout.get', [
      'entity_type' => Page::ENTITY_TYPE_ID,
      'entity' => $page->id(),
    ])->toString();
    $content = $this->request(Request::create($layout_url))->getContent();
    self::assertIsString($content);
    $post = \json_decode($this->filterLayoutForPost($content), TRUE);
    $post['model'][self::INSTANCE_UUID]['source']['title'] = [
      'sourceType' => PropSource::ComponentProp->value,
      'prop' => 'title',
    ];
    self::assertSame([
      'model.' . self::INSTANCE_UUID . '.title' => '"Title" in Card is linked to a prop of another component, so it has no value here. Remove Card and add it again.',
    ], $get_violations($layout_url, $post));
    self::assertTrue($this->container->get(AutoSaveManager::class)->getAutoSaveEntity($page)->isEmpty());

    // So is a page with a link that is saved without the layout API.
    $page->getComponentTree()->getComponentTreeItemByUuid(self::INSTANCE_UUID)?->setInput([
      'title' => ['sourceType' => PropSource::ComponentProp->value, 'prop' => 'title'],
    ]);
    self::assertSame([
      'components.0' => 'Settings linked to a component prop only work inside that component. Remove the components with linked settings and add them again.',
    ], self::violationsToArray($page->validate()));
  }

}
