<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel;

use ColinODell\PsrTestLogger\TestLogger;
use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\Pattern;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Style\ComponentStyles;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Extension\ThemeInstallerInterface;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Logger\RfcLogLevel;
use Drupal\Core\Render\RendererInterface;
use Drupal\Core\Url;
use Drupal\Tests\canvas\TestSite\CanvasTestSetup;
use Drupal\Tests\canvas\Traits\AutoSaveRequestTestTrait;
use Drupal\Tests\canvas\Traits\CanvasFieldTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\ConstraintViolationInterface;

/**
 * Tests editing a stored Pattern config entity via the layout controller.
 *
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::get
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::post
 * @legacy-covers \Drupal\canvas\Controller\ApiLayoutController::patch
 * @legacy-covers \Drupal\canvas\Controller\ApiConfigControllers::post
 * @legacy-covers \Drupal\canvas\Controller\ApiConfigControllers::patch
 */
#[Group('canvas')]
#[Group('#slow')]
#[RunTestsInSeparateProcesses]
final class PatternLayoutTest extends ApiLayoutControllerTestBase {

  use AutoSaveRequestTestTrait;
  use CanvasFieldTrait;

  private const string PATTERN_ID = 'test_pattern';
  private const string COMPONENT_UUID = '5f71027b-d9d3-4f3d-8990-a6502c0ba676';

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
   * Creates a stored Pattern with a single heading component.
   */
  private static function createPattern(string $label = 'Original name'): Pattern {
    $pattern = Pattern::create([
      'id' => self::PATTERN_ID,
      'label' => $label,
      'status' => TRUE,
    ]);
    $pattern->setComponentTree([
      [
        'uuid' => self::COMPONENT_UUID,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => '8c01a2bdb897a810',
        'inputs' => [
          'text' => 'Original heading',
          'element' => 'h1',
        ],
      ],
    ])->save();
    self::assertCount(0, $pattern->getTypedData()->validate());
    return $pattern;
  }

  private static function getPatternLayoutUrl(string $route_name = 'canvas.api.layout.get.pattern'): string {
    return Url::fromRoute($route_name, ['entity' => self::PATTERN_ID])->toString();
  }

  /**
   * Stores a draft of the pattern with its component tree emptied.
   */
  private function createEmptyTreeDraft(): void {
    $url = self::getPatternLayoutUrl();
    // Load current state.
    $getResponse = $this->parentRequest(Request::create($url));
    $originalContent = $getResponse->getContent();
    self::assertIsString($originalContent);

    // POST a modified tree (component removed), reusing the autoSaves handshake.
    $postArray = \json_decode($this->filterLayoutForPost($originalContent), TRUE);
    $postArray['layout'][0]['components'] = [];
    $postArray['model'] = new \stdClass();
    $this->request(Request::create($url, method: 'POST', content: \json_encode($postArray, JSON_THROW_ON_ERROR)));
  }

  /**
   * GET returns the pattern's tree in a single content region, plus its name.
   */
  public function testGet(): void {
    $pattern = self::createPattern();
    $response = $this->request(Request::create(self::getPatternLayoutUrl()));
    $data = self::decodeResponse($response);

    // The layout is a single "content" region (patterns have no global regions).
    self::assertArrayHasKey('layout', $data);
    self::assertCount(1, $data['layout']);
    self::assertSame('region', $data['layout'][0]['nodeType']);
    self::assertSame('content', $data['layout'][0]['id']);
    self::assertCount(1, $data['layout'][0]['components']);
    self::assertSame(self::COMPONENT_UUID, $data['layout'][0]['components'][0]['uuid']);

    // Patterns carry no entity form fields (the name is edited separately, via
    // the config API, not the layout flow), but the response schemas of both
    // layout routes require the key, as for page variants.
    self::assertSame([], $data['entity_form_fields']);
    self::assertTrue($data['isPublished']);
    // An existing pattern is not considered new.
    self::assertFalse($data['isNew']);
    self::assertNotEmpty($data['html']);
    // The generic layout route accepts patterns and serves the same response.
    // The pattern editor (/canvas/pattern/{id}) uses only the route above.
    $generic_url = Url::fromRoute('canvas.api.layout.get', ['entity_type' => Pattern::ENTITY_TYPE_ID, 'entity' => self::PATTERN_ID])->toString();
    $generic_data = self::decodeResponse($this->request(Request::create($generic_url)));
    self::assertSame(\array_diff_key($data, ['html' => TRUE]), \array_diff_key($generic_data, ['html' => TRUE]));
    // No draft exists yet.
    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertTrue($autoSave->getAutoSaveEntity($pattern)->isEmpty());
  }

  /**
   * A linked pattern renders the pattern's current tree in another tree.
   *
   * @legacy-covers \Drupal\canvas\Plugin\Canvas\ComponentSource\PatternComponent::renderComponent
   */
  public function testLinkedPatternRenders(): void {
    $pattern = self::createPattern();
    $link_uuid = 'c2a1e8a4-0a4b-4b8e-9a51-0e4c7f1d6a01';
    $host = Pattern::create(['id' => 'host', 'label' => 'Host']);
    $host->setComponentTree([
      [
        'uuid' => $link_uuid,
        'component_id' => 'pattern.' . self::PATTERN_ID,
        'component_version' => Component::load('pattern.' . self::PATTERN_ID)?->getActiveVersion(),
        'inputs' => [],
      ],
    ]);
    self::assertCount(0, $host->getTypedData()->validate());
    $host->save();
    $render = function (bool $is_preview) use (&$build): string {
      $host = Pattern::load('host');
      \assert($host instanceof Pattern);
      $build = $host->getComponentTree()->toRenderable($host, $is_preview);
      return (string) $this->container->get(RendererInterface::class)->renderInIsolation($build);
    };

    // The pattern's tree renders in the host, and its changes invalidate the
    // host's render cache.
    self::assertStringContainsString('Original heading', $render(FALSE));
    self::assertContains('config:canvas.pattern.' . self::PATTERN_ID, $build['#cache']['tags']);
    $pattern->setComponentTree(self::headingTree('Updated heading'))->save();
    self::assertStringContainsString('Updated heading', $render(FALSE));

    // A preview renders the pattern's draft, and the editor can select only
    // the linked pattern as a whole.
    $draft = Pattern::load(self::PATTERN_ID);
    \assert($draft instanceof Pattern);
    $this->container->get(AutoSaveManager::class)->saveEntity($draft->setComponentTree(self::headingTree('Draft heading')));
    $preview = $render(TRUE);
    self::assertStringContainsString('Draft heading', $preview);
    self::assertStringContainsString('<!-- canvas-start-' . $link_uuid . ' -->', $preview);
    self::assertStringNotContainsString('canvas-start-' . self::COMPONENT_UUID, $preview);
    self::assertStringContainsString('Updated heading', $render(FALSE));

    // A cycle written to config bypasses validation: rendering stops at it.
    $logger = new TestLogger();
    $this->container->get(LoggerChannelFactoryInterface::class)->get('canvas')->addLogger($logger);
    $tree = self::headingTree('Cycle heading');
    $tree[] = [
      'uuid' => 'c2a1e8a4-0a4b-4b8e-9a51-0e4c7f1d6a02',
      'component_id' => 'pattern.host',
      'component_version' => Component::load('pattern.host')?->getActiveVersion(),
      'inputs' => [],
    ];
    $this->config('canvas.pattern.' . self::PATTERN_ID)->set('component_tree', $tree)->save();
    self::assertSame(1, \substr_count($render(FALSE), 'Cycle heading'));
    self::assertTrue($logger->hasRecordThatPasses(
      static fn (array $record): bool => ($record['context']['@chain'] ?? NULL) === 'test_pattern → host → test_pattern',
      RfcLogLevel::WARNING,
    ));
  }

  /**
   * Builds a pattern tree with the single heading component.
   *
   * @return list<array<string, mixed>>
   *   The component tree items.
   */
  private static function headingTree(string $text): array {
    return [
      [
        'uuid' => self::COMPONENT_UUID,
        'component_id' => 'sdc.canvas_test_sdc.heading',
        'component_version' => '8c01a2bdb897a810',
        'inputs' => [
          'text' => $text,
          'element' => 'h1',
        ],
      ],
    ];
  }

  /**
   * POST stores an edited component tree as a draft without touching config.
   */
  public function testPostStoresDraftWithoutTouchingConfig(): void {
    $pattern = self::createPattern();
    $this->createEmptyTreeDraft();

    // A draft with the emptied tree was created...
    $autoSave = $this->container->get(AutoSaveManager::class);
    $draftData = $autoSave->getAutoSaveEntity($pattern);
    self::assertFalse($draftData->isEmpty());
    $draft = $draftData->entity;
    self::assertInstanceOf(Pattern::class, $draft);
    self::assertNull($draft->getComponentTree()->getComponentTreeItemByUuid(self::COMPONENT_UUID));

    // ...but the stored config entity still has the component until publish.
    $stored = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $stored);
    self::assertNotNull($stored->getComponentTree()->getComponentTreeItemByUuid(self::COMPONENT_UUID));
  }

  /**
   * PATCH updates a single component instance in the pattern draft.
   */
  public function testPatchComponent(): void {
    $pattern = self::createPattern();
    $url = self::getPatternLayoutUrl();
    $patchUrl = self::getPatternLayoutUrl('canvas.api.layout.patch.pattern');

    $getResponse = $this->request(Request::create($url));
    $data = self::decodeResponse($getResponse);
    self::assertArrayHasKey(self::COMPONENT_UUID, $data['model']);
    $model = $data['model'][self::COMPONENT_UUID];
    $model['resolved']['text'] = 'Updated heading';

    $patchArray = [
      'model' => $model,
      'componentType' => 'sdc.canvas_test_sdc.heading@8c01a2bdb897a810',
      'componentInstanceUuid' => self::COMPONENT_UUID,
    ] + $this->getPatchContentsDefaults([$pattern], addRegions: FALSE);

    $response = $this->request(Request::create($patchUrl, method: 'PATCH', content: \json_encode($patchArray, JSON_THROW_ON_ERROR)));
    $patched = self::decodeResponse($response);
    self::assertSame('Updated heading', $patched['model'][self::COMPONENT_UUID]['resolved']['text']);

    // The change lives in a draft; the stored config is untouched.
    $stored = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $stored);
    $storedText = $stored->getComponentTree()->getComponentTreeItemByUuid(self::COMPONENT_UUID);
    self::assertNotNull($storedText);
  }

  /**
   * Renaming a pattern with a pending draft keeps both the draft and the name.
   *
   * A rename is a config PATCH: it is published immediately, while layout edits
   * wait in the auto-save draft. The draft's snapshot contains every config
   * entity property, including the label, so it must be updated by the rename —
   * publishing an outdated snapshot would restore the pre-rename label.
   *
   * @see \Drupal\canvas\AutoSave\AutoSaveManager::onCanvasConfigEntitySave()
   * @see ui/src/features/pattern/RenamePatternDialog.tsx
   */
  public function testRenameWithPendingDraft(): void {
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, AutoSaveManager::PUBLISH_PERMISSION]);
    $pattern = self::createPattern('Original name');
    $this->createEmptyTreeDraft();
    $autoSave = $this->container->get(AutoSaveManager::class);
    self::assertSame('Original name', $autoSave->getAutoSaveEntity($pattern)->entity?->label());

    // Rename the pattern the way the rename dialog does: only the name is sent,
    // because a config entity ID is immutable.
    $renameUrl = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Pattern::ENTITY_TYPE_ID,
      'canvas_config_entity' => self::PATTERN_ID,
    ])->toString();
    $renameResponse = $this->request(Request::create($renameUrl, method: 'PATCH', content: \json_encode(['name' => 'Renamed'], JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_OK, $renameResponse->getStatusCode());

    // The new name is stored right away, and the draft survives the rename: its
    // snapshot now carries the new label too.
    $renamed = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $renamed);
    self::assertSame('Renamed', $renamed->label());
    $draftData = $autoSave->getAutoSaveEntity($pattern, TRUE);
    self::assertFalse($draftData->isEmpty());
    self::assertSame('Renamed', $draftData->entity?->label());
    self::assertSame(['Renamed'], \array_column($this->getAutoSaveStatesFromServer(), 'label'));

    // Publishing the draft applies the layout change and keeps the new name.
    self::assertSame(Response::HTTP_OK, $this->makePublishAllRequest()->getStatusCode());
    $published = Pattern::load(self::PATTERN_ID);
    self::assertInstanceOf(Pattern::class, $published);
    self::assertSame('Renamed', $published->label());
    self::assertNull($published->getComponentTree()->getComponentTreeItemByUuid(self::COMPONENT_UUID));
  }

  /**
   * A pattern's ID is immutable: the config PATCH endpoint rejects changing it.
   */
  public function testConfigPatchCannotChangeId(): void {
    self::createPattern();
    $url = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Pattern::ENTITY_TYPE_ID,
      'canvas_config_entity' => self::PATTERN_ID,
    ])->toString();

    try {
      $this->request(Request::create($url, method: 'PATCH', content: \json_encode(['id' => 'renamed_id'], JSON_THROW_ON_ERROR)));
      $this->fail('Expected exception');
    }
    catch (ConstraintViolationException $e) {
      self::assertSame(["The 'id' property cannot be changed."], \array_map(
        static fn (ConstraintViolationInterface $violation): string => (string) $violation->getMessage(),
        \iterator_to_array($e->getConstraintViolationList()),
      ));
    }

    self::assertInstanceOf(Pattern::class, Pattern::load(self::PATTERN_ID));
    self::assertNull(Pattern::load('renamed_id'));
  }

  /**
   * The config API enforces the style permissions, as the layout API does.
   *
   * "Save as pattern" and a pattern PATCH write the component tree directly,
   * so the response reports the styles that were not stored. A PATCH without
   * a style permission keeps the styles the pattern already has.
   */
  public function testConfigApiStylePermissionsEnforced(): void {
    $this->config('canvas.settings')->set('experimental.styles', TRUE)->save();
    self::createPattern();
    $layout = self::decodeResponse($this->request(Request::create(self::getPatternLayoutUrl())));
    $node = $layout['layout'][0]['components'][0];

    // Without "use component styles", a saved pattern keeps no styles.
    $post_url = Url::fromRoute('canvas.api.config.post', [
      'canvas_config_entity_type_id' => Pattern::ENTITY_TYPE_ID,
    ])->toString();
    $response = $this->request(Request::create($post_url, method: 'POST', content: \json_encode([
      'name' => 'Styled',
      'layout' => [['styles' => ['spacing' => 'large']] + $node],
      'model' => $layout['model'],
    ], JSON_THROW_ON_ERROR)));
    self::assertSame(Response::HTTP_CREATED, $response->getStatusCode());
    $body = self::decodeResponse($response);
    self::assertSame([self::COMPONENT_UUID => ['styles' => [], 'reason' => 'new_instance']], $body['stylesRestored']);
    $pattern_id = $body['id'];
    $stored_styles = static fn (): array => Pattern::load($pattern_id)?->getComponentTree()->getComponentTreeItemByUuid(self::COMPONENT_UUID)?->getStyles() ?? [];
    self::assertSame([], $stored_styles());

    // Without "use custom style values", a new custom value is not stored.
    $patch_url = Url::fromRoute('canvas.api.config.patch', [
      'canvas_config_entity_type_id' => Pattern::ENTITY_TYPE_ID,
      'canvas_config_entity' => $pattern_id,
    ])->toString();
    $patch = static fn (): Request => Request::create($patch_url, method: 'PATCH', content: \json_encode([
      'layout' => [['styles' => ['spacing' => 'large', 'gap' => '=24px']] + $node],
      'model' => $layout['model'],
    ], JSON_THROW_ON_ERROR));
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, ComponentStyles::USE_PERMISSION]);
    $body = self::decodeResponse($this->request($patch()));
    self::assertSame([self::COMPONENT_UUID => ['styles' => ['spacing' => 'large'], 'reason' => 'custom_permission']], $body['stylesRestored']);
    self::assertSame(['spacing' => 'large'], $stored_styles());

    // With both permissions, every style is stored and none is reported.
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, ComponentStyles::USE_PERMISSION, ComponentStyles::CUSTOM_PERMISSION]);
    $body = self::decodeResponse($this->request($patch()));
    self::assertArrayNotHasKey('stylesRestored', $body);
    self::assertEquals(['spacing' => 'large', 'gap' => '=24px'], $stored_styles());

    // Without "use component styles", the stored styles are kept.
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION]);
    $body = self::decodeResponse($this->request(Request::create($patch_url, method: 'PATCH', content: \json_encode([
      'layout' => [['styles' => ['spacing' => 'small']] + $node],
      'model' => $layout['model'],
    ], JSON_THROW_ON_ERROR))));
    self::assertEquals([self::COMPONENT_UUID => ['styles' => ['spacing' => 'large', 'gap' => '=24px'], 'reason' => 'permission']], $body['stylesRestored']);
    self::assertEquals(['spacing' => 'large', 'gap' => '=24px'], $stored_styles());

    // Without "use custom style values", a stored custom value is kept.
    $this->setUpCurrentUser([], [Pattern::ADMIN_PERMISSION, ComponentStyles::USE_PERMISSION]);
    $body = self::decodeResponse($this->request(Request::create($patch_url, method: 'PATCH', content: \json_encode([
      'layout' => [['styles' => ['gap' => '=24px']] + $node],
      'model' => $layout['model'],
    ], JSON_THROW_ON_ERROR))));
    self::assertArrayNotHasKey('stylesRestored', $body);
    self::assertSame(['gap' => '=24px'], $stored_styles());

    // With a style source, a new entry that would not render is not stored:
    // the test component accepts no styles. The stored entry stays.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_style_polyfill', 'canvas_test_styles']);
    $body = self::decodeResponse($this->request(Request::create($patch_url, method: 'PATCH', content: \json_encode([
      'layout' => [['styles' => ['gap' => '=24px', 'spacing' => 'large']] + $node],
      'model' => $layout['model'],
    ], JSON_THROW_ON_ERROR))));
    self::assertSame([self::COMPONENT_UUID => ['styles' => ['gap' => '=24px'], 'reason' => 'unavailable_choice']], $body['stylesRestored']);
    self::assertSame(['gap' => '=24px'], $stored_styles());
  }

}
