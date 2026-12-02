<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ShapeMatcher;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropShape\PropShape;
use Drupal\canvas\PropSource\HostEntityPropSource;
use Drupal\canvas\ShapeMatcher\HostEntityPropSourceMatcher;
use Drupal\Core\DependencyInjection\ContainerBuilder;
use Drupal\Core\Recipe\Recipe;
use Drupal\Core\Recipe\RecipeRunner;
use Drupal\Tests\canvas\Traits\TextWithSummaryModuleTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

#[RunTestsInSeparateProcesses]
#[CoversClass(HostEntityPropSourceMatcher::class)]
#[Group('canvas')]
#[Group('canvas_shape_matching')]
class HostEntityPropSourceMatcherTest extends PropSourceMatcherTestBase {

  use TextWithSummaryModuleTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    ...self::CANVAS_KERNEL_TEST_MINIMAL_MODULES,
    'sdc_test_all_props',
    'field',
    'node',
    // @todo Merge these components into canvas_test_code_components once the
    //   entity_reference_autocomplete field-widget client-side transform lands
    //   in https://www.drupal.org/i/3574857.
    'canvas_test_code_components_content_entity_ref',
  ];

  /**
   * {@inheritdoc}
   */
  protected string $testedPropSourceMatcherClass = HostEntityPropSourceMatcher::class;

  /**
   * {@inheritdoc}
   *
   * Populated per-iteration by test() from the data provider — the matcher's
   * output depends on host context, so each host configuration yields its
   * own expected match set.
   */
  protected array $expectedMatches = [];

  /**
   * Host entity type for performMatch(); set per-iteration by test().
   */
  private string $hostEntityType = '';

  /**
   * Host entity bundle for performMatch(); set per-iteration by test().
   */
  private string $hostEntityBundle = '';

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    // @todo Stop installing the text_with_summary module once Canvas requires Drupal 12.
    $this->enableModules(self::textWithSummaryModules());
    $this->installEntitySchema('user');
    $this->installEntitySchema('node');
    // The user_picture field and node.body storage the module depends on come
    // from a recipe, not test-only setup, so the Playwright test reuses it too.
    // Apply it before installing the module so the components' dependencies are
    // met.
    // @see tests/fixtures/recipes/canvas_test_code_components_content_entity_ref_fields
    $recipe = Recipe::createFromDirectory(__DIR__ . '/../../../fixtures/recipes/canvas_test_code_components_content_entity_ref_fields');
    RecipeRunner::processRecipe($recipe);
    $this->installConfig(['node', 'canvas_test_code_components_content_entity_ref']);
  }

  /**
   * {@inheritdoc}
   */
  public function register(ContainerBuilder $container): void {
    parent::register($container);
    $container->getDefinition(HostEntityPropSourceMatcher::class)->setPublic(TRUE);
  }

  /**
   * {@inheritdoc}
   */
  protected function performMatch(bool $is_required, PropShape $prop_shape): array {
    \assert($this->matcher instanceof HostEntityPropSourceMatcher);
    return $this->matcher->match($is_required, $prop_shape, $this->hostEntityType, $this->hostEntityBundle);
  }

  /**
   * {@inheritdoc}
   */
  public function test(): void {
    self::markTestSkipped('Replaced by testHostContext() — host context varies per case via a data provider.');
  }

  /**
   * @param array<string, mixed> $expected_matches
   */
  #[DataProvider('provideHostContexts')]
  public function testHostContext(string $host_entity_type, string $host_entity_bundle, array $expected_matches): void {
    $this->hostEntityType = $host_entity_type;
    $this->hostEntityBundle = $host_entity_bundle;
    $this->expectedMatches = $expected_matches;
    parent::test();
  }

  public static function provideHostContexts(): \Generator {
    // Article's `author` content-entity-reference targets `user` (bundle-less) — matches.
    yield 'host=user/user (matches Article)' => [
      'user',
      'user',
      [
        'type=object&$ref=json-schema-definitions://canvas.module/content-entity-reference&x-allowed-entity-type-id=user' => [
          'sourceType' => 'host-entity',
        ],
      ],
    ];
    // News listing's `featuredNews` content-entity-reference targets `node:news_item` — matches.
    // News list's `newsItems` list of content-entity-references targets `node:news_item` too, but
    // the host entity is never a source for a list prop — no match.
    yield 'host=node/news_item (matches News listing)' => [
      'node',
      'news_item',
      [
        'type=object&$ref=json-schema-definitions://canvas.module/content-entity-reference&x-allowed-bundle=news_item&x-allowed-entity-type-id=node' => [
          'sourceType' => 'host-entity',
        ],
      ],
    ];
    // Bundle mismatch via real fixture: news_item content-entity-reference vs article host bundle.
    yield 'host=node/article (bundle mismatch — rejects News listing)' => [
      'node',
      'article',
      [],
    ];
  }

  public function testNoXAllowedEntityTypeIdReturnsEmpty(): void {
    $shape = PropShape::normalize(['type' => 'string']);
    self::assertSame([], HostEntityPropSourceMatcher::match(FALSE, $shape, 'node', 'article'));
  }

  public function testTypeMismatchReturnsEmpty(): void {
    $shape = PropShape::normalize(
      JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray()
      + ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'article']
    );
    self::assertSame([], HostEntityPropSourceMatcher::match(FALSE, $shape, 'user', 'user'));
  }

  public function testTypeAndBundleMatchReturnsHostEntityPropSource(): void {
    $shape = PropShape::normalize(
      JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray()
      + ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'article']
    );
    $result = HostEntityPropSourceMatcher::match(FALSE, $shape, 'node', 'article');
    self::assertSame(
      [(new HostEntityPropSource())->toArray()],
      \array_map(fn (HostEntityPropSource $s): array => $s->toArray(), $result),
    );
  }

  /**
   * The host entity is one entity, so it is never a source for a list prop.
   *
   * The list prop has `x-allowed-entity-type-id` in `items`, not at the top
   * level. Thus, the matcher does not match it.
   *
   * @see \Drupal\canvas\ShapeMatcher\HostEntityPropSourceMatcher::match()
   */
  public function testListOfReferencesReturnsEmpty(): void {
    $item_schema = JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray()
      + ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'article'];

    $single_shape = PropShape::normalize($item_schema);
    self::assertCount(1, HostEntityPropSourceMatcher::match(FALSE, $single_shape, 'node', 'article'));

    $unlimited_list_shape = PropShape::normalize([
      'type' => 'array',
      'items' => $item_schema,
    ]);
    self::assertSame([], HostEntityPropSourceMatcher::match(FALSE, $unlimited_list_shape, 'node', 'article'));

    $limited_list_shape = PropShape::normalize([
      'type' => 'array',
      'items' => $item_schema,
      'maxItems' => 5,
    ]);
    self::assertSame([], HostEntityPropSourceMatcher::match(FALSE, $limited_list_shape, 'node', 'article'));
  }

  public function testBundleMismatchReturnsEmpty(): void {
    $shape = PropShape::normalize(
      JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray()
      + ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'page']
    );
    self::assertSame([], HostEntityPropSourceMatcher::match(FALSE, $shape, 'node', 'article'));
  }

  public function testBundleAbsentForBundlelessTargetReturnsHostEntityPropSource(): void {
    $shape = PropShape::normalize(
      JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray()
      + ['x-allowed-entity-type-id' => 'user']
    );
    $result = HostEntityPropSourceMatcher::match(FALSE, $shape, 'user', 'user');
    self::assertSame(
      [(new HostEntityPropSource())->toArray()],
      \array_map(fn (HostEntityPropSource $s): array => $s->toArray(), $result),
    );
  }

}
