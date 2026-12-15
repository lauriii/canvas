<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Style;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Controller\ApiStyleUsageController;
use Drupal\canvas\Entity\AssetLibrary;
use Drupal\canvas\Entity\BrandKit;
use Drupal\canvas\Entity\Color;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\JavaScriptComponent;
use Drupal\canvas\Entity\Page;
use Drupal\canvas\Entity\StyleLibrary;
use Drupal\canvas\Health\Doctor;
use Drupal\canvas\Health\HealthCheck;
use Drupal\canvas\Hook\StyleHooks;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\canvas\Style\StyleSourceInterface;
use Drupal\Component\Serialization\Json;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Render\RendererInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Kernel\Traits\PageTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests component styles on the core Style API.
 *
 * Runs with core's Style API or, without it, the canvas_style_polyfill module.
 *
 * @see https://www.drupal.org/project/drupal/issues/3517033
 */
#[CoversClass(ComponentStyles::class)]
#[Group('canvas')]
#[RunTestsInSeparateProcesses]
final class ComponentStylesKernelTest extends CanvasKernelTestBase {

  use GenerateComponentConfigTrait;
  use PageTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    ...self::PAGE_TEST_MODULES,
    'canvas_test_styles',
    // Inert when core has the Style API, so these tests cover whichever
    // source is in use: run them on both kinds of core to compare the two.
    'canvas_style_polyfill',
  ];

  private ComponentStyles $styles;

  protected function setUp(): void {
    parent::setUp();
    $this->installPageEntitySchema();
    $this->generateComponentConfig();
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $this->styles = $this->container->get(ComponentStyles::class);
    $this->styles->reset();
  }

  private static function component(string $id): Component {
    $component = Component::load($id);
    self::assertInstanceOf(Component::class, $component);
    return $component;
  }

  private static function loadPage(int $id): Page {
    $page = Page::load($id);
    self::assertInstanceOf(Page::class, $page);
    return $page;
  }

  private static function tree(Page $page): ComponentTreeItemList {
    $tree = $page->get('components');
    self::assertInstanceOf(ComponentTreeItemList::class, $tree);
    return $tree;
  }

  public function testDefinitionsAndAcceptedStyles(): void {
    $definitions = $this->styles->definitions();
    // Page-level targets are never offered.
    self::assertArrayNotHasKey('page_scheme', $definitions);
    // Deprecated options are kept (hidden in the UI unless current).
    self::assertSame('deprecated', $definitions['background_color']['options']['retired']['status']);
    self::assertSame('module', $definitions['spacing']['providerType']);
    self::assertSame('Canvas test styles', $definitions['spacing']['providerLabel']);
    // Join order: weight, then style ID.
    self::assertSame('spacing', \array_key_last(\array_filter($definitions, static fn ($d) => $d['provider'] === 'canvas_test_styles')));

    // SDCs accept every style by default, narrow, or opt out.
    self::assertContains('theme_mode', $this->styles->forComponent(self::component('sdc.canvas_test_styles.section')));
    self::assertSame(['background_color', 'size', 'spacing'], $this->styles->forComponent(self::component('sdc.canvas_test_styles.narrow-card')));
    self::assertSame(['size' => ['advanced' => TRUE], 'spacing' => ['advanced' => TRUE]], ComponentStyles::limitsFor(self::component('sdc.canvas_test_styles.narrow-card')));
    self::assertSame([], $this->styles->forComponent(self::component('sdc.canvas_test_styles.divider')));

    // Style IDs no extension provides are kept and not offered, and data
    // health lists them.
    $hero = JavaScriptComponent::load('canvas_test_styles_hero');
    self::assertInstanceOf(JavaScriptComponent::class, $hero);
    $hero->updateFromClientSide([
      'styles' => ['spacing', 'gone'],
      'styleParts' => ['title' => ['label' => 'Title', 'styles' => ['gap', 'also_gone']]],
    ]);
    $hero->save();
    self::assertSame(['spacing'], $this->styles->forComponent(self::component('js.canvas_test_styles_hero')));
    $result = $this->container->get(Doctor::class)->runSystemCheck(HealthCheck::ComponentStyles);
    self::assertContains([
      'label' => 'Component js.canvas_test_styles_hero',
      'description' => 'accepts styles no installed extension provides: gone, also_gone',
    ], $result['problems']);
    self::assertSame(['Component js.canvas_test_styles_hero'], \array_values(\array_filter(
      \array_column($result['problems'], 'label'),
      static fn (string $label): bool => str_starts_with($label, 'Component '),
    )));
  }

  public function testCodeComponentsOptIn(): void {
    // Installed from the test module's optional config.
    $hero = JavaScriptComponent::load('canvas_test_styles_hero');
    self::assertInstanceOf(JavaScriptComponent::class, $hero);
    $props = $hero->get('props');
    $component = self::component('js.canvas_test_styles_hero');
    self::assertSame(['background_color', 'gap', 'theme_mode', 'tone', 'spacing'], $this->styles->forComponent($component));

    // `*` only covers styles a code component receives as className/style.
    $hero->set('styles', ['*'])->save();
    $accepted = $this->styles->forComponent(self::component('js.canvas_test_styles_hero'));
    self::assertContains('gap', $accepted);
    self::assertNotContains('theme_mode', $accepted);
    self::assertSame('*', $hero->normalizeForClientSide()->values['styles']);
    // `*` is listed alone, in a list or as a map key.
    foreach ([['*', 'spacing'], ['*' => NULL, 'spacing' => NULL]] as $styles) {
      $hero->updateFromClientSide(['styles' => $styles]);
      $messages = \array_map(static fn ($v) => strip_tags((string) $v->getMessage()), iterator_to_array($hero->getTypedData()->validate()));
      self::assertNotEmpty(\array_filter($messages, static fn (string $m) => str_contains($m, '`*` accepts every style')), (string) json_encode($styles));
    }
    $hero->set('styles', ['*']);

    // Reserved prop names.
    $hero->set('props', $hero->get('props') + ['className' => ['title' => 'Class', 'type' => 'string', 'examples' => ['x']]]);
    $messages = \array_map(static fn ($v) => strip_tags((string) $v->getMessage()), iterator_to_array($hero->getTypedData()->validate()));
    self::assertNotEmpty(\array_filter($messages, static fn (string $m) => str_contains($m, 'The prop "className" is reserved')));

    // Named parts, in the same shape as SDC metadata.
    $hero->set('props', $props)->set('styles', ['spacing']);
    $hero->updateFromClientSide(['styleParts' => ['title' => ['label' => 'Title', 'styles' => ['gap' => NULL, 'spacing' => ['options' => ['small']]]]]]);
    $hero->save();
    $component = self::component('js.canvas_test_styles_hero');
    self::assertSame(['spacing' => 'spacing', 'title.gap' => 'gap', 'title.spacing' => 'spacing'], $this->styles->acceptedKeys($component));
    self::assertSame(['spacing' => ['options' => ['small']]], $this->styles->partsFor($component)['title']['limits']);
    // Reads return the shape writes take.
    self::assertSame(['title' => ['label' => 'Title', 'styles' => ['gap' => NULL, 'spacing' => ['options' => ['small']]]]], $hero->normalizeForClientSide()->values['styleParts']);
    // Root styles take limits too, in the same shape, and `advanced`.
    $hero->updateFromClientSide(['styles' => ['gap' => NULL, 'spacing' => ['options' => ['small'], 'advanced' => TRUE]]]);
    self::assertCount(0, $hero->getTypedData()->validate());
    $hero->save();
    self::assertEquals(['options' => ['small'], 'advanced' => TRUE], ComponentStyles::limitFor(self::component('js.canvas_test_styles_hero'), 'spacing'));
    self::assertEquals(['gap' => NULL, 'spacing' => ['options' => ['small'], 'advanced' => TRUE]], $hero->normalizeForClientSide()->values['styles']);
    self::assertArrayNotHasKey('styleLimits', $hero->normalizeForClientSide()->values);
    // `advanced` and part labels only change how the Style tab lists styles:
    // the active version is updated in place.
    $version = self::component('js.canvas_test_styles_hero')->getActiveVersion();
    $hero->updateFromClientSide([
      'styles' => ['gap' => NULL, 'spacing' => ['options' => ['small']]],
      'styleParts' => ['title' => ['label' => 'Heading', 'styles' => ['gap' => ['advanced' => TRUE], 'spacing' => ['options' => ['small']]]]],
    ]);
    $hero->save();
    $component = self::component('js.canvas_test_styles_hero');
    self::assertSame($version, $component->getActiveVersion());
    self::assertSame(['spacing' => ['options' => ['small']]], ComponentStyles::limitsFor($component));
    // A root limit narrows the options offered for that style only.
    self::assertSame(['small'], \array_keys($this->styles->offeredFor($component, 'spacing')['options'] ?? []));
    self::assertNotNull($this->styles->offeredFor($component, 'spacing')['custom'] ?? NULL);
    self::assertSame(['small'], \array_keys($this->styles->offeredFor($component, 'title.spacing')['options'] ?? []));
    // The component no longer accepts it.
    self::assertNull($this->styles->offeredFor($component, 'background_color'));
    self::assertEquals(['label' => 'Heading', 'styles' => ['gap', 'spacing'], 'limits' => ['gap' => ['advanced' => TRUE], 'spacing' => ['options' => ['small']]]], $this->styles->partsFor($component)['title']);
    // A read sent back as is, through JSON, keeps its limits.
    $read = \array_intersect_key($hero->normalizeForClientSide()->values, \array_flip(['styles', 'styleParts']));
    $hero->updateFromClientSide(json_decode(json_encode($read, JSON_THROW_ON_ERROR), TRUE));
    self::assertSame(['spacing' => ['options' => ['small']]], $hero->getStyleLimits());
    self::assertEquals(['gap' => ['advanced' => TRUE], 'spacing' => ['options' => ['small']]], $hero->get('style_parts')['title']['limits']);
    self::assertEquals($read, \array_intersect_key($hero->normalizeForClientSide()->values, $read));
    // All-digit style IDs in a map stay style IDs.
    $hero->updateFromClientSide(json_decode('{"styles": {"100": null, "spacing": {"options": ["small"]}}}', TRUE));
    self::assertSame(['100', 'spacing'], $hero->get('styles'));
    self::assertSame(['spacing' => ['options' => ['small']]], $hero->getStyleLimits());
    // So do style IDs 0 to n-1, which PHP keeps as a list: reads send a map.
    $hero->updateFromClientSide(['styles' => [NULL, ['options' => ['small']]]]);
    self::assertSame(['0', '1'], $hero->get('styles'));
    $read = json_encode($hero->normalizeForClientSide()->values['styles'], JSON_THROW_ON_ERROR);
    self::assertSame('{"0":null,"1":{"options":["small"]}}', $read);
    $hero->updateFromClientSide(['styles' => json_decode($read, TRUE)]);
    self::assertSame(['1' => ['options' => ['small']]], $hero->getStyleLimits());
    $hero->updateFromClientSide(['styles' => ['gap' => NULL, 'spacing' => ['options' => ['small']]]]);
    // Reordering parts updates the active version in place too.
    $title = ['label' => 'Heading', 'styles' => ['gap' => ['advanced' => TRUE], 'spacing' => ['options' => ['small']]]];
    $hero->updateFromClientSide(['styleParts' => ['title' => $title, 'body' => ['label' => 'Body', 'styles' => ['gap']]]]);
    $hero->save();
    $version = self::component('js.canvas_test_styles_hero')->getActiveVersion();
    $hero->updateFromClientSide(['styleParts' => ['body' => ['label' => 'Body', 'styles' => ['gap']], 'title' => $title]]);
    $hero->save();
    $component = self::component('js.canvas_test_styles_hero');
    self::assertSame($version, $component->getActiveVersion());
    self::assertSame(['body', 'title'], \array_keys($this->styles->partsFor($component)));
    // A list replaces them.
    $hero->updateFromClientSide(['styles' => ['spacing']]);
    self::assertSame([], $hero->getStyleLimits());
    self::assertSame(['spacing'], $hero->normalizeForClientSide()->values['styles']);
    // `styleParts` is reserved, like `className` and `style`.
    $hero->set('props', $props + ['styleParts' => ['title' => 'Parts', 'type' => 'string', 'examples' => ['x']]]);
    $messages = \array_map(static fn ($v) => strip_tags((string) $v->getMessage()), iterator_to_array($hero->getTypedData()->validate()));
    self::assertNotEmpty(\array_filter($messages, static fn (string $m) => str_contains($m, 'The prop "styleParts" is reserved')));
    // Also when only parts accept styles.
    $hero->set('styles', NULL)->set('props', $props + ['className' => ['title' => 'Class', 'type' => 'string', 'examples' => ['x']]]);
    $messages = \array_map(static fn ($v) => strip_tags((string) $v->getMessage()), iterator_to_array($hero->getTypedData()->validate()));
    self::assertCount(1, \array_filter($messages, static fn (string $m) => str_contains($m, 'The prop "className" is reserved')));

    // A code component that does not opt in accepts nothing.
    $hero->set('props', $props)->set('styles', NULL)->set('style_parts', NULL)->save();
    self::assertSame([], $this->styles->forComponent(self::component('js.canvas_test_styles_hero')));
  }

  public function testStylesFilteredByTheRenderedVersion(): void {
    $hero = JavaScriptComponent::load('canvas_test_styles_hero');
    self::assertInstanceOf(JavaScriptComponent::class, $hero);
    $hero->set('styles', ['spacing'])->save();
    $component = self::component('js.canvas_test_styles_hero');
    $page = Page::create([
      'title' => 'Versions',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000004',
        'component_id' => $component->id(),
        'component_version' => $component->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
        'styles' => ['spacing' => 'large', 'gap' => 'loose'],
      ],
      ],
    ]);
    self::assertSaveWithoutViolations($page);
    $hydrated_styles = static function (Page $page): mixed {
      $tree = self::tree($page);
      $hydrated = \Closure::bind(fn () => $this->getHydratedTree(), $tree, $tree)();
      return $hydrated->getTree()[ComponentTreeItemList::ROOT_UUID]['aaaaaaaa-0000-4000-8000-000000000004']['styles'] ?? NULL;
    };
    self::assertSame(['spacing' => 'large'], $hydrated_styles($page));

    // A new version accepts `gap` and `alignment` instead. The instance stays
    // on the old version, but renders with the new one, so it gets what that
    // accepts.
    $hero->set('styles', ['gap', 'alignment'])->save();
    self::assertNotSame($page->get('components')->get(0)?->get('component_version')->getValue(), self::component('js.canvas_test_styles_hero')->getActiveVersion());
    $this->container->get('entity_type.manager')->getStorage($page->getEntityTypeId())->resetCache();
    self::assertSame(['gap' => 'loose'], $hydrated_styles(self::loadPage((int) $page->id())));

    // A write is judged against the active version too, and only for what it
    // changes. The Component entity keeps the version it had loaded.
    $tree = self::tree(self::loadPage((int) $page->id()));
    $item = $tree->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    $uuid = $item->getUuid();
    $component = $item->getComponent();
    self::assertInstanceOf(Component::class, $component);
    $component->loadVersion($item->getComponentVersion());
    $alignment = ['base' => 'gone', 'md' => 'start'];
    $previous = [$uuid => ['spacing' => 'large', 'gap' => 'loose', 'alignment' => $alignment]];
    // The instance's version accepts `spacing`, the active one does not. Only
    // `md` of `alignment` changed, so its unavailable `base` is not judged.
    $item->setStyles(['spacing' => 'small', 'gap' => 'tight', 'alignment' => ['md' => 'center'] + $alignment]);
    self::assertSame([$uuid => ['spacing' => 'not_accepted']], $this->styles->degradedChanges($tree, $previous));
    self::assertSame($item->getComponentVersion(), $component->getLoadedVersion());
    $item->setStyles(['spacing' => 'large', 'gap' => 'loose', 'alignment' => ['md' => 'missing'] + $alignment]);
    self::assertSame([$uuid => ['alignment' => 'unavailable']], $this->styles->degradedChanges($tree, $previous));
    // A value that moved to a part keeps its style and value: not a new choice.
    $item->setStyles(['title.spacing' => 'large', 'gap' => 'loose', 'alignment' => $alignment]);
    self::assertSame([], $this->styles->degradedChanges($tree, $previous));
    // Added next to the key it would have moved from, it is a new choice.
    $item->setStyles(['spacing' => 'large', 'title.spacing' => 'large', 'gap' => 'loose', 'alignment' => $alignment]);
    self::assertSame([$uuid => ['title.spacing' => 'not_accepted']], $this->styles->degradedChanges($tree, $previous));
    // A judged entry gets its previous value back, or is removed when new.
    $item->setStyles(['spacing' => 'small', 'gap' => 'tight', 'rounded' => 'on', 'alignment' => $alignment]);
    $expected = ['spacing' => 'large', 'gap' => 'tight', 'alignment' => $alignment];
    self::assertEquals([$uuid => ['styles' => $expected, 'reason' => 'unavailable_choice']], $this->styles->restoreUnavailableChoices($tree, $previous, []));
    self::assertEquals($expected, $item->getStyles());

    // A fallback renders, so it is not judged. It does not hide an
    // unavailable value at another breakpoint.
    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    self::assertInstanceOf(BrandKit::class, $brand_kit);
    $brand_kit->set('styles', ['alignment' => ['options' => ['start', 'center'], 'fallbacks' => ['end' => 'center']]])->save();
    $item->setStyles(['spacing' => 'large', 'gap' => 'loose', 'alignment' => ['base' => 'end', 'md' => 'center']]);
    self::assertSame([], $this->styles->degradedChanges($tree, $previous));
    $item->setStyles(['spacing' => 'large', 'gap' => 'loose', 'alignment' => ['base' => 'end', 'md' => 'missing']]);
    self::assertSame([$uuid => ['alignment' => 'unavailable']], $this->styles->degradedChanges($tree, $previous));
  }

  public function testEnablingStylesCreatesNoNewVersions(): void {
    $before = self::component('sdc.canvas_test_styles.section')->getVersions();
    $this->config('canvas.settings')->set('experimental.styles', FALSE)->save();
    $this->generateComponentConfig();
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    $this->generateComponentConfig();
    self::assertSame($before, self::component('sdc.canvas_test_styles.section')->getVersions());
  }

  public function testValidationAndRendering(): void {
    $section = self::component('sdc.canvas_test_styles.section');
    $page = Page::create([
      'title' => 'Styled',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000001',
        'component_id' => $section->id(),
        'component_version' => $section->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
        'styles' => [
          // Spacing does not vary by breakpoint: its `md` value never renders.
          'spacing' => ['base' => 'large', 'md' => 'small'],
          'background_color' => 'primary',
          'highlight' => 'yes',
          'gap' => 'loose',
          // Degraded entries save, but never render.
          'page_scheme' => 'dark',
          'alignment' => 'gone',
        ],
      ],
      ],
    ]);
    self::assertSaveWithoutViolations($page);
    // Data health names why each entry does not render, in stored order.
    self::assertContains([
      'label' => \sprintf('canvas_page %s (en), instance aaaaaaaa-0000-4000-8000-000000000001', $page->id()),
      'description' => 'alignment: no longer available, page_scheme: no longer available, spacing: set for a breakpoint the style does not vary by',
    ], $this->container->get(Doctor::class)->runSystemCheck(HealthCheck::ComponentStyles)['problems']);

    $item = $page->get('components')->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    $item->setStyles(['Bad' => '']);
    self::assertCount(1, $page->validate()->filterByFields(['path']));
    $item->setStyles(['spacing' => ['base' => 'large', 'sm' => 'small']]);
    self::assertStringContainsString('must be an option ID, or a map of breakpoint (base, md, xl) to option ID', (string) $page->validate()->filterByFields(['path'])->get(0)->getMessage());

    $page = self::loadPage((int) $page->id());
    $build = self::tree($page)->toRenderable($page);
    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    self::assertStringContainsString('<section class="bg-primary is-highlighted p-8 styled-section" style="--gap: 2rem"', $html);
    self::assertStringNotContainsString('scheme-dark', $html);
    self::assertContains('canvas_test_styles/highlight', $build['#attached']['library'] ?? []);
    // Core's `style_plugin` tag, or the polyfill's own.
    self::assertContains($this->container->get(StyleSourceInterface::class)->cacheTag(), $build['#cache']['tags']);
    self::assertContains('config:canvas.settings', $build['#cache']['tags']);

    // Turning the setting off renders as without the feature, and keeps the
    // stored selection.
    self::assertNotNull($this->styles->offeredFor($section, 'spacing'));
    $this->config('canvas.settings')->set('experimental.styles', FALSE)->save();
    $this->styles->reset();
    self::assertNull($this->styles->offeredFor($section, 'spacing'));
    $page = self::loadPage((int) $page->id());
    $build = self::tree($page)->toRenderable($page);
    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    self::assertStringContainsString('<section data-component-id="canvas_test_styles:section" class="styled-section">', $html);
    $item = self::tree($page)->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame(['base' => 'large', 'md' => 'small'], $item->getStyles()['spacing']);
  }

  public function testNamedParts(): void {
    $teaser = self::component('sdc.canvas_test_styles.teaser');
    self::assertSame([
      'title' => [
        'label' => 'Title',
        'styles' => ['spacing', 'background_color'],
        'limits' => ['background_color' => ['colors' => ['Lagoon'], 'advanced' => TRUE], 'spacing' => ['custom' => FALSE]],
      ],
    ], $this->styles->partsFor($teaser));
    self::assertSame(['spacing' => 'spacing', 'title.spacing' => 'spacing', 'title.background_color' => 'background_color'], $this->styles->acceptedKeys($teaser));

    // Nothing stored: the part still gets its (empty) attributes.
    $page = Page::create([
      'title' => 'Parts',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000002',
        'component_id' => $teaser->id(),
        'component_version' => $teaser->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
      ],
      ],
    ]);
    self::assertSaveWithoutViolations($page);
    $build = self::tree($page)->toRenderable($page);
    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    self::assertStringContainsString('<h2 class="teaser__title">Hello</h2>', $html);

    // The same style on the root and on a part, each with its own value.
    $item = self::tree($page)->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    $item->setStyles([
      'spacing' => 'small',
      'title.spacing' => 'large',
      'title.background_color' => 'primary',
      // Saved, never rendered: the part doesn't accept it, or doesn't exist.
      'title.gap' => 'loose',
      'footer.spacing' => 'small',
    ]);
    self::assertSaveWithoutViolations($page);
    $page = self::loadPage((int) $page->id());
    $component = self::component('sdc.canvas_test_styles.teaser');
    self::assertEquals(['title.gap' => 'not_accepted', 'footer.spacing' => 'not_accepted'], $this->styles->degraded(self::tree($page)->get(0)->getStyles(), $component));
    $build = self::tree($page)->toRenderable($page);
    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    self::assertStringContainsString('class="p-2 teaser"', $html);
    self::assertStringContainsString('<h2 class="bg-primary p-8 teaser__title">Hello</h2>', $html);

    // The brand kit's usage counts include part choices, under their style.
    $usage = Json::decode((string) $this->container->get(ApiStyleUsageController::class)()->getContent())['usage'];
    self::assertSame(['small' => 2, 'large' => 1], $usage['spacing']);
    self::assertSame(['primary' => 1], $usage['background_color']);
    // An unpublished draft's choices count too; unchanged ones don't twice.
    $auto_save = $this->container->get(AutoSaveManager::class);
    self::tree($page)->get(0)->setStyles(['spacing' => 'large'] + self::tree($page)->get(0)->getStyles());
    $auto_save->saveEntity($page);
    $usage = Json::decode((string) $this->container->get(ApiStyleUsageController::class)()->getContent())['usage'];
    self::assertSame(['small' => 2, 'large' => 2], $usage['spacing']);
    self::assertSame(['primary' => 1], $usage['background_color']);
    $auto_save->delete($page);
    $page = self::loadPage((int) $page->id());

    // Part IDs follow the part ID rule.
    self::tree($page)->get(0)->setStyles(['Title.spacing' => 'large']);
    self::assertCount(1, $page->validate()->filterByFields(['path']));

    // Data health lists parts whose `{part}_attributes` the template never
    // prints: the teaser's template prints `title_attributes` only.
    $teaser_problems = function (): array {
      $result = $this->container->get(Doctor::class)->runSystemCheck(HealthCheck::ComponentStyles);
      return \array_values(\array_filter($result['problems'], static fn (array $problem): bool => $problem['label'] === 'SDC canvas_test_styles:teaser'));
    };
    self::assertSame([], $teaser_problems());
    // Changed settings are a new version.
    $save_version = static function (Component $component, array $settings): void {
      $version = $component->setSettings($settings)->getComponentSource()->generateVersionHash();
      $component->createVersion($version)->setSettings($settings)->save();
    };
    $settings = $teaser->getSettings();
    $settings['style_parts']['footer'] = ['label' => 'Footer', 'styles' => ['spacing']];
    $save_version($teaser, $settings);
    $footer_problem = [
      'label' => 'SDC canvas_test_styles:teaser',
      'description' => 'declares part footer but its template never prints `footer_attributes`',
    ];
    self::assertSame([$footer_problem], $teaser_problems());
    // A part's variable must be a whole word: the printed `title_attributes`
    // does not count as `le_attributes`.
    $with_le = $settings;
    $with_le['style_parts']['le'] = ['label' => 'Le', 'styles' => ['spacing']];
    $save_version($teaser, $with_le);
    self::assertSame([
      $footer_problem,
      [
        'label' => 'SDC canvas_test_styles:teaser',
        'description' => 'declares part le but its template never prints `le_attributes`',
      ],
    ], $teaser_problems());
    // Also when only parts accept styles.
    unset($settings['styles']);
    $save_version($teaser, $settings);
    self::assertSame([], $this->styles->forComponent(self::component('sdc.canvas_test_styles.teaser')));
    self::assertSame([$footer_problem], $teaser_problems());
  }

  public function testTokensCustomValuesAndPartLimits(): void {
    $lagoon = Color::create([
      'name' => 'Lagoon',
      'description' => 'Primary: one per section.',
      'cssVariable' => '--color-lagoon',
      'value' => ['colorSpace' => 'srgb', 'components' => [0.1, 0.4, 0.5], 'hex' => '#1a6680'],
      'weight' => 0,
    ]);
    $lagoon->save();
    $fog = Color::create([
      'name' => 'Fog',
      'cssVariable' => '--color-fog',
      'value' => ['colorSpace' => 'srgb', 'components' => [0.9, 0.9, 0.9], 'hex' => '#e6e6e6'],
      'weight' => 1,
    ]);
    $fog->save();
    $this->styles->reset();
    $lagoon_ref = Color::REFERENCE_PREFIX . $lagoon->id();
    $fog_ref = Color::REFERENCE_PREFIX . $fog->id();

    $definitions = $this->styles->definitions();
    self::assertSame('token', $definitions['background_color']['options'][$lagoon_ref]['kind']);
    // A color's description is its option's description.
    self::assertSame('Primary: one per section.', $definitions['background_color']['options'][$lagoon_ref]['description']);
    self::assertSame('', $definitions['background_color']['options'][$fog_ref]['description']);
    self::assertTrue($definitions['background_color']['options'][$lagoon_ref]['dark']);
    self::assertFalse($definitions['background_color']['options'][$fog_ref]['dark']);
    // Any variable name a color accepts works, uppercase and underscores too.
    $sea = Color::create([
      'name' => 'Sea',
      'cssVariable' => '--Brand_Sea',
      'value' => ['colorSpace' => 'srgb', 'components' => [0.1, 0.3, 0.6], 'hex' => '#1a4d99'],
      'weight' => 2,
    ]);
    $sea->save();
    $this->styles->reset();
    self::assertArrayHasKey(Color::REFERENCE_PREFIX . $sea->id(), $this->styles->definitions()['background_color']['options']);
    self::assertSame(['px'], $definitions['spacing']['custom']['units']);

    $teaser = self::component('sdc.canvas_test_styles.teaser');
    $selection = [
      // The root takes custom values; the Title part doesn't.
      'spacing' => '=24px',
      'title.spacing' => '=8px',
      // The Title part offers Lagoon only.
      'title.background_color' => $fog_ref,
    ];
    self::assertEquals([
      'title.spacing' => 'not_allowed_here',
      'title.background_color' => 'not_allowed_here',
    ], $this->styles->degraded($selection, $teaser));
    self::assertSame(['spacing' => '=24px'], $this->styles->filter($selection, $teaser));
    // What each key offers matches what renders: the part's own limits apply.
    $offered = fn (string $key): ?array => $this->styles->offeredFor($teaser, $key);
    self::assertSame(['small', 'medium', 'large'], \array_keys($offered('spacing')['options'] ?? []));
    self::assertNotNull($offered('spacing')['custom'] ?? NULL);
    self::assertNotNull($offered('title.spacing'));
    self::assertNull($offered('title.spacing')['custom']);
    $title_colors = \array_keys($offered('title.background_color')['options'] ?? []);
    self::assertContains($lagoon_ref, $title_colors);
    self::assertNotContains($fog_ref, $title_colors);
    // A colors limit does not narrow fixed options.
    self::assertContains('primary', $title_colors);
    // Keys the component does not accept, on the root or on a part.
    self::assertNull($offered('background_color'));
    self::assertNull($offered('title.gap'));
    self::assertNull($offered('footer.spacing'));

    $page = Page::create([
      'title' => 'Tokens',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000003',
        'component_id' => $teaser->id(),
        'component_version' => $teaser->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
        'styles' => ['spacing' => '=24px', 'title.background_color' => $lagoon_ref],
      ],
      ],
    ]);
    self::assertSaveWithoutViolations($page);
    $build = self::tree($page)->toRenderable($page);
    $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    self::assertStringContainsString('class="p-custom teaser" style="--p: 24px"', $html);
    self::assertStringContainsString('<h2 class="bg-token on-dark teaser__title" style="--bg: var(--color-lagoon, rgb(26, 102, 128))">', $html);
    // Editing any color reaches the render through the color list tag.
    self::assertContains('config:color_list', $build['#cache']['tags']);
    // Output without a token-backed style doesn't depend on colors.
    self::assertNotContains('config:color_list', $this->styles->cacheTags(['spacing' => 'small']));
    self::assertNotContains('config:folder_list', $this->styles->cacheTags(['spacing' => 'small']));
    self::assertContains('config:color_list', $this->styles->cacheTags(['title.background_color' => $lagoon_ref]));
  }

  public function testBrandKitStyleOptions(): void {
    $section = self::component('sdc.canvas_test_styles.section');
    // Canvas installs the global brand kit.
    $brand_kit = BrandKit::load(BrandKit::GLOBAL_ID);
    self::assertInstanceOf(BrandKit::class, $brand_kit);
    $messages = static fn (BrandKit $kit): array => \array_map(
      static fn ($v) => $v->getPropertyPath() . ': ' . strip_tags((string) $v->getMessage()),
      iterator_to_array($kit->getTypedData()->validate()),
    );

    // Shapes are validated; references to missing styles are not.
    $brand_kit->set('styles', ['spacing' => ['options' => ['small'], 'fallbacks' => ['large' => 'medium']]]);
    self::assertSame(['styles.spacing.fallbacks.large: The fallback for "large" must be an option this site offers.'], $messages($brand_kit));
    $brand_kit->set('styles', ['spacing' => ['descriptions' => ['not.an.id' => 'Text']]]);
    self::assertSame(['styles.spacing: "not.an.id" is not a valid option ID.'], $messages($brand_kit));
    $brand_kit->set('styles', ['spacing' => ['ai_hidden' => ['not.an.id']]]);
    self::assertSame(['styles.spacing: "not.an.id" is not a valid option ID.'], $messages($brand_kit));
    $brand_kit->set('styles', ['spacing' => ['description' => '']]);
    self::assertSame(['styles.spacing.description: This value should not be blank.'], $messages($brand_kit));
    $brand_kit->set('styles', [
      'spacing' => [
        'options' => ['small', 'medium'],
        'labels' => ['medium' => 'Regular', 'large' => 'Roomy'],
        'description' => 'Pick one per section.',
        'descriptions' => ['medium' => 'For most sections.', 'large' => 'For heroes.'],
        'fallbacks' => ['large' => 'medium'],
        'ai_hidden' => ['medium'],
      ],
      'background_color' => ['options' => []],
      'size' => ['ai' => FALSE],
      'no_such_style' => ['options' => ['x']],
    ]);
    self::assertSame([], $messages($brand_kit));
    $brand_kit->save();

    // Effective definitions: narrowed, relabeled, with fallbacks.
    $spacing = $this->styles->definitions()['spacing'];
    self::assertSame(['small', 'medium'], \array_keys($spacing['options']));
    self::assertSame('Regular', $spacing['options']['medium']['label']);
    self::assertSame('Medium', $spacing['options']['medium']['originalLabel']);
    // Descriptions are overridden; options without one keep the extension's.
    self::assertSame('Pick one per section.', $spacing['description']);
    self::assertSame('For most sections.', $spacing['options']['medium']['description']);
    self::assertSame('For dense content, such as lists.', $spacing['options']['small']['description']);
    self::assertSame('Padding inside the component.', $this->styles->availableDefinitions()['spacing']['description']);
    self::assertSame(['large' => 'Roomy'], $spacing['notOffered']);
    self::assertSame(['large' => 'medium'], $spacing['fallbacks']);
    self::assertSame(['background_color' => 'Background color'], $this->styles->hiddenStyles());
    $offered = $this->styles->offeredFor($section, 'spacing');
    self::assertSame(['small', 'medium'], \array_keys($offered['options'] ?? []));
    self::assertSame('Regular', $offered['options']['medium']['label'] ?? NULL);
    self::assertSame(['large' => 'medium'], $offered['fallbacks'] ?? NULL);
    self::assertNull($this->styles->offeredFor($section, 'background_color'));
    // The AI assistant is not offered what the brand kit hides from it, nor
    // fallbacks to it. Editors are, and stored values stay valid.
    $offered_to_ai = $this->styles->offeredFor($section, 'spacing', 'ai');
    self::assertSame(['small'], \array_keys($offered_to_ai['options'] ?? []));
    self::assertSame([], $offered_to_ai['fallbacks'] ?? NULL);
    self::assertNull($this->styles->offeredFor($section, 'size', 'ai'));
    self::assertSame(['xs', 'md', 'xl'], \array_keys($this->styles->offeredFor($section, 'size')['options'] ?? []));
    self::assertSame([], $this->styles->degraded(['spacing' => 'medium', 'size' => 'md'], $section));
    // A component's limits narrow the brand kit's options further: a fallback
    // to an option the limit leaves out is dropped, and a limit that leaves no
    // option and no custom value offers nothing.
    $teaser = self::component('sdc.canvas_test_styles.teaser');
    $settings = $teaser->getSettings();
    $settings['style_limits'] = ['spacing' => ['options' => ['small']]];
    $settings['style_parts']['title']['limits']['spacing'] = ['options' => ['large'], 'custom' => FALSE];
    $teaser->createVersion($teaser->setSettings($settings)->getComponentSource()->generateVersionHash())->setSettings($settings)->save();
    $teaser = self::component('sdc.canvas_test_styles.teaser');
    $offered = $this->styles->offeredFor($teaser, 'spacing');
    self::assertSame(['small'], \array_keys($offered['options'] ?? []));
    self::assertSame([], $offered['fallbacks'] ?? NULL);
    self::assertNull($this->styles->offeredFor($teaser, 'title.spacing'));
    // Acceptance is the component's own, before the brand kit.
    self::assertContains('background_color', $this->styles->forComponent($section));

    // Fallbacks render without changing stored values.
    $selection = ['spacing' => 'large', 'background_color' => 'primary'];
    self::assertSame(['spacing' => 'medium'], $this->styles->filter($selection, $section));
    self::assertSame(['spacing' => 'fallback', 'background_color' => 'not_offered'], $this->styles->degraded($selection, $section));
    self::assertContains(ComponentStyles::BRAND_KIT_CACHE_TAG, $this->styles->cacheTags([]));

    $page = Page::create([
      'title' => 'Branded',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000002',
        'component_id' => $section->id(),
        'component_version' => $section->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
        'styles' => $selection,
      ],
      ],
    ]);
    self::assertSaveWithoutViolations($page);
    $render = function () use ($page): string {
      $page = self::loadPage((int) $page->id());
      $build = self::tree($page)->toRenderable($page);
      $html = (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
      // Bubbled up from the component element while rendering.
      self::assertContains(ComponentStyles::BRAND_KIT_CACHE_TAG, $build['#cache']['tags']);
      return $html;
    };
    self::assertStringContainsString('<section class="p-4 styled-section"', $render());
    $item = self::tree(self::loadPage((int) $page->id()))->get(0);
    self::assertInstanceOf(ComponentTreeItem::class, $item);
    self::assertSame('large', $item->getStyles()['spacing']);

    // A brand kit draft applies to previews only.
    $draft = clone $brand_kit;
    $draft->set('styles', ['spacing' => ['options' => ['small'], 'fallbacks' => ['large' => 'small']]]);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft);
    self::assertSame(['spacing' => 'medium'], $this->styles->filter($selection, $section));
    // The draft lists only spacing, so it offers background_color again.
    self::assertSame(['background_color' => 'primary', 'spacing' => 'small'], $this->styles->runInPreview(fn () => $this->styles->filter($selection, $section)));
    // What a component is offered follows the caller's brand kit mode.
    self::assertSame(['small', 'medium'], \array_keys($this->styles->offeredFor($section, 'spacing')['options'] ?? []));
    $previewed = $this->styles->runInPreview(fn (): array => [
      'spacing' => $this->styles->offeredFor($section, 'spacing'),
      'background_color' => $this->styles->offeredFor($section, 'background_color'),
    ]);
    self::assertSame(['small'], \array_keys($previewed['spacing']['options'] ?? []));
    self::assertSame(['large' => 'small'], $previewed['spacing']['fallbacks'] ?? NULL);
    self::assertNotNull($previewed['background_color']);
    $page = self::loadPage((int) $page->id());
    $preview_build = self::tree($page)->toRenderable($page, TRUE);
    $preview = (string) $this->container->get(RendererInterface::class)->renderInIsolation($preview_build);
    self::assertStringContainsString('p-2 styled-section', $preview);

    // Removing the brand kit's styles offers every option again.
    $brand_kit->set('styles', [])->save();
    self::assertNull($brand_kit->get('styles'));
    self::assertStringContainsString('<section class="bg-primary p-8 styled-section"', $render());
  }

  public function testStyleLibraries(): void {
    $create = static fn (array $styles) => StyleLibrary::create(['id' => 'brand', 'label' => 'Brand', 'styles' => $styles]);
    $messages = static fn (StyleLibrary $library): array => \array_map(
      static fn ($v) => $v->getPropertyPath() . ': ' . strip_tags((string) $v->getMessage()),
      iterator_to_array($library->getTypedData()->validate()),
    );

    $not_allowed = static fn (string $attribute): string => "styles.surface.options.dark.attribute: The &quot;$attribute&quot; attribute is not allowed. Use class, style, data-*, or aria-*. Attributes that htmx or Drupal act on, such as data-hx-* and data-drupal-*, are not allowed.";
    foreach (['onclick', 'data-hx-on--click', 'data-hx-get', 'data-drupal-selector', 'data-dialog-type'] as $attribute) {
      self::assertSame([$not_allowed($attribute)], $messages($create(['surface' => ['label' => 'Surface', 'options' => ['dark' => ['label' => 'Dark', 'attribute' => $attribute]]]])));
    }
    // Lookalikes of a blocked prefix are fine.
    self::assertSame([], $messages($create(['surface' => ['label' => 'Surface', 'options' => ['dark' => ['label' => 'Dark', 'attribute' => 'data-hxtheme']]]])));
    // Inline styles can't load files or break out of their declarations.
    foreach (['background: url(https://example.com/x.png)', 'color: red; } body { color: red', '--x: \\61', '@import "x.css"'] as $value) {
      self::assertSame(['styles.surface.options.dark.value: The inline style of option "dark" can only contain declarations: no url(), at-rules, backslashes, braces or angle brackets.'], $messages($create(['surface' => ['label' => 'Surface', 'attribute' => 'style', 'options' => ['dark' => ['label' => 'Dark', 'value' => $value]]]])));
    }
    self::assertSame([], $messages($create(['surface' => ['label' => 'Surface', 'attribute' => 'style', 'options' => ['dark' => ['label' => 'Dark', 'value' => '--gap: var(--space-7); padding-block: 3rem']]]])));
    self::assertSame(["styles.surface.library: 'library' is not a supported key."], $messages($create(['surface' => ['label' => 'Surface', 'library' => 'core/drupal', 'options' => ['dark' => ['label' => 'Dark']]]])));
    self::assertSame(['styles.spacing: The style "spacing" is already provided by canvas_test_styles.'], $messages($create(['spacing' => ['label' => 'Spacing', 'options' => ['x' => ['label' => 'X']]]])));
    // PHP keeps all-digit style IDs as integer keys. One saved without
    // validation is skipped, so the library's other styles still render.
    self::assertSame(['styles.0: "0" is not a valid style ID. Style IDs need at least one letter or underscore.'], $messages($create(['0' => ['label' => 'Zero', 'options' => ['x' => ['label' => 'X']]]])));
    $config_storage = $this->container->get(StorageCacheInterface::class);
    $config_storage->write('canvas.style_library.digits', [
      'id' => 'digits',
      'label' => 'Digits',
      'styles' => [
        '0' => ['label' => 'Zero', 'options' => ['zero' => ['label' => 'Zero']]],
        'warmth' => ['label' => 'Warmth', 'options' => ['warm' => ['label' => 'Warm']]],
      ],
    ]);
    $this->styles->reset();
    $section = self::component('sdc.canvas_test_styles.section');
    $accepted = $this->styles->forComponent($section);
    self::assertContains('warmth', $accepted);
    self::assertNotContains(0, $accepted);
    self::assertSame('warm', $this->styles->resolve($this->styles->filter(['0' => 'zero', 'warmth' => 'warm'], $section))['className']);
    $config_storage->delete('canvas.style_library.digits');
    $this->styles->reset();

    $library = $create(['surface' => ['label' => 'Surface', 'options' => ['dark' => ['label' => 'Dark', 'value' => 'bg-slate-900']]]]);
    self::assertSame([], $messages($library));
    $library->save();
    $definitions = $this->styles->definitions();
    self::assertSame('site', $definitions['surface']['providerType']);
    self::assertSame('Brand', $definitions['surface']['providerLabel']);
    self::assertContains('config:canvas.style_library.brand', $this->styles->cacheTags(['surface' => 'dark']));
    // A new library can provide a stored style that did not render before.
    $list_tags = $this->container->get('entity_type.manager')->getDefinition(StyleLibrary::ENTITY_TYPE_ID)?->getListCacheTags() ?? [];
    self::assertNotEmpty($list_tags);
    self::assertSame([], \array_diff($list_tags, $this->styles->cacheTags(['palette' => 'brand'])));
    // A library style used only on a part depends on the library too.
    self::assertContains('config:canvas.style_library.brand', $this->styles->cacheTags(['heading.surface' => 'dark']));

    // Published on save.
    $styles = $library->getStyles();
    $styles['surface']['options']['dark']['value'] = 'bg-slate-950';
    $library->set('styles', $styles)->save();
    self::assertSame('bg-slate-950', $this->styles->definitions()['surface']['options']['dark']['value']);

    // Library styles vary by breakpoint with Tailwind's prefixes, unless they
    // opt out. Theme styles without a `responsive` declaration render base
    // only.
    self::assertSame('{breakpoint}:{value}', $this->styles->definitions()['surface']['responsive']);
    self::assertNull($this->styles->definitions()['spacing']['responsive']);
    self::assertSame('bg-slate-950 xl:bg-slate-950', $this->styles->resolve(['surface' => ['base' => 'dark', 'xl' => 'dark']])['className']);
    self::assertSame('p-8', $this->styles->resolve(['spacing' => ['base' => 'large', 'md' => 'small']])['className']);
    // A value for a breakpoint the style does not vary by is reported, and
    // so is one for a breakpoint Canvas does not have.
    self::assertSame(['spacing' => 'breakpoint'], $this->styles->degraded(['spacing' => ['base' => 'large', 'md' => 'small'], 'surface' => ['base' => 'dark', 'xl' => 'dark']], $section));
    self::assertSame(['surface' => 'breakpoint'], $this->styles->degraded(['spacing' => 'large', 'surface' => ['base' => 'dark', 'lg' => 'dark']], $section));
    // Only classes vary by breakpoint: an option that sets another attribute,
    // or an inline style, renders at `base` only.
    $with_attributes = $styles;
    $with_attributes['surface']['options'] += [
      'muted' => ['label' => 'Muted', 'attribute' => 'data-theme', 'value' => 'muted'],
      'tight' => ['label' => 'Tight', 'attribute' => 'style', 'value' => 'gap: 0'],
    ];
    $library->set('styles', $with_attributes)->save();
    foreach (['muted', 'tight'] as $option_id) {
      self::assertSame(['surface' => 'breakpoint'], $this->styles->degraded(['surface' => ['base' => 'dark', 'md' => $option_id]], $section));
      self::assertSame([], $this->styles->degraded(['surface' => ['base' => $option_id, 'md' => 'dark']], $section));
    }
    $library->set('styles', $styles)->save();
    self::assertSame([], $messages($create(['surface' => ['label' => 'Surface', 'responsive' => FALSE, 'options' => ['dark' => ['label' => 'Dark']]]])));

    // A draft (from the brand kit) shows in previews only, until published.
    $draft = clone $library;
    $draft->set('styles', $styles + ['shimmer' => ['label' => 'Shimmer', 'options' => ['on' => ['label' => 'On', 'value' => 'animate-pulse']]]]);
    $auto_save = $this->container->get(AutoSaveManager::class);
    $auto_save->saveEntity($draft);
    self::assertArrayNotHasKey('shimmer', $this->styles->availableDefinitions());
    $previewed = $this->styles->runInPreview(fn (): array => $this->styles->availableDefinitions());
    self::assertSame('site', $previewed['shimmer']['providerType']);
    self::assertSame('animate-pulse', $previewed['shimmer']['options']['on']['value']);
    self::assertArrayNotHasKey('shimmer', $this->styles->availableDefinitions());
    $auto_save->delete($library);

    // Options reading a custom property nothing defines are reported, in
    // inline values and classes. One with a fallback, one set by a style's
    // tokens or by a Tailwind arbitrary property, and a brand kit color are
    // fine.
    $brand = Color::create([
      'name' => 'Brand',
      'cssVariable' => '--color-brand',
      'value' => ['colorSpace' => 'srgb', 'components' => [0.1, 0.4, 0.5], 'hex' => '#1a6680'],
      'weight' => 0,
    ]);
    $brand->save();
    $library->set('styles', $styles + [
      'rhythm' => ['label' => 'Rhythm', 'attribute' => 'style', 'options' => ['wide' => ['label' => 'Wide', 'value' => '--gap: var(--space-7); margin: var(--unset, 0)']]],
      'tint' => [
        'label' => 'Tint',
        'tokens' => ['type' => 'color', 'value' => 'bg-(--style-surface)', 'property' => '--style-surface'],
        'options' => [
          'soft' => ['label' => 'Soft', 'value' => 'bg-(--style-surface)/50 md:bg-(--style-surface-md)'],
          'brand' => ['label' => 'Brand', 'value' => 'bg-(--color-brand) p-[var(--nope)]'],
          'stack' => ['label' => 'Stack', 'value' => '[--stack:1rem] gap-(--stack) m-(--spacing-1\\.5)'],
        ],
      ],
    ])->save();
    $undefined_problems = fn (): array => \array_values(\array_filter(
      $this->container->get(Doctor::class)->runSystemCheck(HealthCheck::ComponentStyles)['problems'],
      static fn (array $problem): bool => str_contains($problem['description'], 'neither the global CSS'),
    ));
    $nope_problem = [
      'label' => 'Style library brand: tint',
      'description' => 'option brand reads --nope, which neither the global CSS nor a brand kit color defines',
    ];
    self::assertSame([
      [
        'label' => 'Style library brand: rhythm',
        'description' => 'option wide reads --space-7, which neither the global CSS nor a brand kit color defines',
      ],
      $nope_problem,
      [
        'label' => 'Style library brand: tint',
        'description' => 'option stack reads --spacing-1\\.5, which neither the global CSS nor a brand kit color defines',
      ],
    ], $undefined_problems());
    $global = AssetLibrary::load(AssetLibrary::GLOBAL_ID);
    self::assertInstanceOf(AssetLibrary::class, $global);
    $global->set('css', ['original' => '@theme static { --space-7: 2rem; --spacing-1\\.5: .375rem; }', 'compiled' => ':root,:host{--space-7:2rem;--spacing-1\\.5:.375rem}'])->save();
    self::assertSame([$nope_problem], $undefined_problems());
    $library->set('styles', $styles)->save();
    $brand->delete();

    // Content using an option keeps the library from removing it.
    $page = Page::create([
      'title' => 'Uses Dark',
      'components' => [[
        'uuid' => 'aaaaaaaa-0000-4000-8000-000000000009',
        'component_id' => self::component('sdc.canvas_test_styles.teaser')->id(),
        'component_version' => self::component('sdc.canvas_test_styles.teaser')->getActiveVersion(),
        'inputs' => ['heading' => 'Hello'],
        'styles' => ['surface' => ['base' => 'dark', 'md' => 'dark']],
      ],
      ],
    ]);
    $page->save();
    // Styles set before the first save are stored, not "Array".
    self::assertSame(['surface' => ['base' => 'dark', 'md' => 'dark']], self::tree(self::loadPage((int) $page->id()))->get(0)->getStyles());
    $without_dark = $library->getStyles();
    $without_dark['surface']['options'] = ['light' => ['label' => 'Light', 'value' => 'bg-white']];
    self::assertSame(['styles.surface.options.dark: The option "dark" of style "surface" is used 1 time in content or drafts. Remove it there first, or turn it off in the brand kit.'], $messages((clone $library)->set('styles', $without_dark)));
    self::assertSame(['styles.surface: The style "surface" is used 1 time in content or drafts. Remove it there first, or turn its options off in the brand kit.'], $messages((clone $library)->set('styles', [])));
    $page->delete();

    // While styles are off, other Style API consumers never see libraries.
    $this->config('canvas.settings')->set('experimental.styles', FALSE)->save();
    $definitions = [];
    (new StyleHooks($this->container->get('config.factory')))->styleAlter($definitions);
    self::assertSame([], $definitions);
  }

}
