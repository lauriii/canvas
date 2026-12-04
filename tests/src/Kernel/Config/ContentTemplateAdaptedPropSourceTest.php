<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

// cspell:ignore GRATUIT gratuit Sponsorisé Payant Lire suite Autre artykuł artykuły artykułów gratuitement bientôt

use ColinODell\PsrTestLogger\TestLogger;
use Drupal\canvas\Config\Schema\ComponentInputsMapping;
use Drupal\canvas\ConfigTranslation\CanvasAdaptedPropSourceFormElement;
use Drupal\canvas\Controller\ApiUiContentTemplateControllers;
use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\Tmgmt\ComponentInputsTranslatablesExtractor;
use Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Component\Utility\NestedArray;
use Drupal\config_translation\Form\ConfigTranslationFormBase;
use Drupal\Core\Config\ConfigException;
use Drupal\Core\Config\ConfigFactoryInterface;
use Drupal\Core\Config\ConfigManagerInterface;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Config\TypedConfigManagerInterface;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Datetime\Entity\DateFormat;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Form\FormState;
use Drupal\Core\Language\LanguageDefault;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\Logger\LoggerChannelFactoryInterface;
use Drupal\Core\Logger\RfcLogLevel;
use Drupal\Core\Render\Element;
use Drupal\Core\TypedData\TraversableTypedDataInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\locale\PluralFormulaInterface;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\ConstraintViolationsTestTrait;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use Drupal\Tests\node\Traits\NodeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Validator\ConstraintViolationInterface;

/**
 * Tests content templates whose component trees contain adapted prop sources.
 *
 * Covers, end to end: write-time validation of nested AdaptedPropSources in
 * config-owned component trees (valid ones are accepted, malformed ones are
 * reported as validation errors), rendering through the regular view builder,
 * config export/import fidelity (identical rendering after a round trip
 * through raw config data), the config dependencies of literal adapter
 * inputs and of the modules that provide adapters, and the translation of the
 * literals that visitors read.
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class ContentTemplateAdaptedPropSourceTest extends CanvasKernelTestBase {

  use ConstraintViolationsTestTrait;
  use ContentTypeCreationTrait;
  use CrawlerTrait;
  use GenerateComponentConfigTrait;
  use NodeCreationTrait;
  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'node',
    'field',
    // Provides the relative date and the date condition of the template.
    'canvas_adapters_time',
    // Provides Build URL, with the adapter API only.
    'canvas_adapters_extra',
    // Provides a transform as another module would: Shorten text.
    'canvas_test_adapters',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('user');
    $this->installEntitySchema('node');
    $this->installEntitySchema('path_alias');
    $this->installConfig(['node']);
    $this->installConfig(['canvas']);
    $this->createContentType(['type' => 'article']);
    $this->generateComponentConfig();
    $this->setUpCurrentUser(permissions: ['access content']);
  }

  public function testAdaptedPropSourcesInContentTemplate(): void {
    $static_string = fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
    $title_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    // @see \Drupal\canvas_test_adapters\Plugin\Adapter\TruncateAdapter
    $shortened_title = [
      'sourceType' => 'adapter:truncate',
      'adapterInputs' => [
        'text' => $title_field,
        'length' => ['sourceType' => 'static:field_item:integer', 'value' => 12, 'expression' => 'ℹ︎integer␟value'],
      ],
    ];
    DateFormat::create([
      'id' => 'canvas_test_format',
      'label' => 'Canvas test format',
      'pattern' => 'M j, Y',
    ])->save();
    $my_hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($my_hero instanceof Component);
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => 'e1f6fbca-e331-4506-9dba-5734194c1e59',
          'component_id' => 'sdc.canvas_test_sdc.my-hero',
          'component_version' => $my_hero->getActiveVersion(),
          'inputs' => [
            // An adapted prop source: conditional then/else on the title, fed
            // by an entity field input and static literal inputs. Its `else`
            // shortens the title, with the transform of another module.
            'heading' => [
              'sourceType' => 'adapter:equals',
              'adapterInputs' => [
                'value' => $title_field,
                'comparison' => $static_string('A gratis article'),
                'then' => $static_string('FREE!'),
                'else' => $shortened_title,
              ],
            ],
            // A chained adapted prop source: created (UNIX timestamp) → date
            // string → relative phrase.
            'subheading' => [
              'sourceType' => 'adapter:relative_date',
              'adapterInputs' => [
                'date' => [
                  'sourceType' => 'adapter:unix_to_date',
                  'adapterInputs' => [
                    'unix' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝created␞␟value',
                    ],
                  ],
                ],
              ],
            ],
            // An adapted prop source whose literal `format` input names a
            // date format config entity.
            'cta2' => [
              'sourceType' => 'adapter:format_date',
              'adapterInputs' => [
                'date' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝created␞␟value',
                ],
                'format' => $static_string('canvas_test_format'),
              ],
            ],
            // A plain entity field prop source: every content template
            // requires at least one.
            'cta1' => $title_field,
            // A transform of a submodule, on a required prop.
            'cta1href' => [
              'sourceType' => 'adapter:build_url',
              'adapterInputs' => [
                'value' => $title_field,
                'prefix' => $static_string('/search?q='),
              ],
            ],
          ],
        ],
      ],
      'status' => TRUE,
    ]);
    // Write-time validation accepts nested adapted prop sources.
    $this->assertEntityIsValid($template);
    $template->save();
    // The date format named by a literal adapter input is a dependency. So
    // is the module that provides an adapter, at any depth.
    self::assertContains('core.date_format.canvas_test_format', $template->getDependencies()['config']);
    self::assertContains('canvas_adapters_time', $template->getDependencies()['module']);
    self::assertContains('canvas_adapters_extra', $template->getDependencies()['module']);
    self::assertContains('canvas_test_adapters', $template->getDependencies()['module']);

    $node = $this->createNode([
      'type' => 'article',
      'title' => 'A gratis article',
      // TRICKY: noon, two days before the current day. `unix_to_date`
      // outputs the date in UTC, and Relative date counts a date in
      // days from the current day in the current time zone. Noon falls on
      // the same day in both, at any time this test runs.
      'created' => (new \DateTimeImmutable('today noon'))->getTimestamp() - 2 * 86400,
      'uid' => 1,
    ]);
    \assert($node instanceof NodeInterface);

    $render_template = function (NodeInterface $node, ?array &$build = NULL): string {
      $view_builder = $this->container->get(EntityTypeManagerInterface::class)->getViewBuilder('node');
      $build = $view_builder->view($node, 'full');
      return $this->crawlerForRenderArray($build)->html();
    };

    $html = $render_template($node, $build);
    // The Equals adapter matched: "FREE!" is displayed instead of the title.
    self::assertStringContainsString('FREE!', $html);
    // Build URL linked the title.
    self::assertStringContainsString('href="/search?q=A%20gratis%20article"', $html);
    // The chained Relative date adapter produced a relative phrase.
    self::assertStringContainsString('2 days ago', $html);
    // That phrase is accurate until the next day starts. Its transform records
    // that time, so that a page that shows it expires then.
    // @see \Drupal\canvas_adapters_time\EventSubscriber\CanvasOutputExpirySubscriber
    \assert(\is_array($build));
    $max_age = $build['#cache']['max-age'];
    self::assertIsInt($max_age);
    self::assertGreaterThan(0, $max_age);
    $expires = $this->container->get(TimeInterface::class)->getRequestTime() + $max_age;
    self::assertSame([[CanvasOutputExpirySubscriber::HEADER, (string) $expires, FALSE]], $build['#attached']['http_header']);
    // The Date conversion adapter used the custom date format.
    self::assertStringContainsString($this->container->get(DateFormatterInterface::class)->format($node->getCreatedTime(), 'canvas_test_format'), $html);
    // Another title selects `else`: the transform of another module shortens
    // it, at a word boundary, with an ellipsis, its declared default ending.
    $other_node = $this->createNode(['type' => 'article', 'title' => 'A very long article title', 'uid' => 1]);
    \assert($other_node instanceof NodeInterface);
    self::assertStringContainsString('A very long…', $render_template($other_node));

    // The preview of the editor evaluates that transform for an entity, and
    // validates its value against the targeted prop and its configuration
    // against the declarations of its inputs.
    $preview = function (array $source) use ($other_node): array {
      $request = Request::create('/', 'POST', content: (string) \json_encode([
        'source' => $source,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.my-hero', 'prop_name' => 'heading'],
      ]));
      $response = ApiUiContentTemplateControllers::previewPropSource($request, 'node', $other_node);
      return [$response->getStatusCode(), \json_decode((string) $response->getContent(), TRUE)];
    };
    self::assertSame([200, ['value' => 'A very long…', 'maxAge' => NULL]], $preview($shortened_title));
    $without_ending = $shortened_title;
    $without_ending['adapterInputs']['ending'] = $static_string('none');
    self::assertSame([200, ['value' => 'A very long', 'maxAge' => NULL]], $preview($without_ending));
    $too_short = $shortened_title;
    $too_short['adapterInputs']['length']['value'] = 0;
    [$status, $body] = $preview($too_short);
    self::assertSame(422, $status);
    self::assertSame(['truncate', 'length'], $body['errors'][0]['path']);
    self::assertStringStartsWith('The `length` input of the `truncate` adapter does not accept its configured value', $body['errors'][0]['message']);
    $unknown_ending = $shortened_title;
    $unknown_ending['adapterInputs']['ending'] = $static_string('dots');
    [$status, $body] = $preview($unknown_ending);
    self::assertSame(422, $status);
    self::assertSame(['truncate', 'ending'], $body['errors'][0]['path']);

    // Config export/import round trip: re-creating the template from its raw
    // (exportable) config data produces identical rendering.
    $raw_config = $this->container->get(StorageCacheInterface::class)->read('canvas.content_template.node.article.full');
    self::assertIsArray($raw_config);
    // The adapted prop sources survive serialization into config verbatim.
    // (Exported component trees are keyed by component instance UUID.)
    $exported_inputs = $raw_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs'];
    self::assertSame('adapter:equals', $exported_inputs['heading']['sourceType']);
    self::assertSame('adapter:unix_to_date', $exported_inputs['subheading']['adapterInputs']['date']['sourceType']);

    $template->delete();
    unset($raw_config['uuid'], $raw_config['_core']);
    $raw_config['component_tree'] = \array_values($raw_config['component_tree']);
    $reimported = ContentTemplate::create($raw_config);
    $this->assertEntityIsValid($reimported);
    $reimported->save();

    $node_id = $node->id();
    self::assertNotNull($node_id);
    $node = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->loadUnchanged($node_id);
    \assert($node instanceof NodeInterface);
    $reimported_html = $render_template($node);
    self::assertStringContainsString('FREE!', $reimported_html);
    self::assertStringContainsString('2 days ago', $reimported_html);

    // Deleting the date format updates the template instead of deleting it:
    // only the prop populated using that date format is reset.
    // @see \Drupal\canvas\Entity\ContentTemplate::onDependencyRemoval()
    self::assertContains('core.date_format.canvas_test_format', $reimported->getDependencies()['config']);
    DateFormat::load('canvas_test_format')?->delete();
    $updated = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $updated);
    self::assertNotContains('core.date_format.canvas_test_format', $updated->getDependencies()['config'] ?? []);
    $updated_config = $this->container->get(StorageCacheInterface::class)->read('canvas.content_template.node.article.full');
    self::assertIsArray($updated_config);
    $updated_inputs = $updated_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs'];
    self::assertSame('adapter:equals', $updated_inputs['heading']['sourceType']);
    self::assertStringNotContainsString('adapter:format_date', (string) \json_encode($updated_inputs['cta2'] ?? NULL));

    // Uninstalling the module that provides an adapter updates the template
    // too: only the prop that it populates is reset.
    self::assertContains('canvas_adapters_time', $updated->getDependencies()['module']);
    self::assertSame('adapter:relative_date', $updated_inputs['subheading']['sourceType']);
    // The User module deletes the user data of an uninstalled module.
    $this->installSchema('user', ['users_data']);
    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_adapters_time']);
    $updated = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $updated);
    self::assertNotContains('canvas_adapters_time', $updated->getDependencies()['module']);
    $updated_config = $this->container->get(StorageCacheInterface::class)->read('canvas.content_template.node.article.full');
    self::assertIsArray($updated_config);
    $updated_inputs = $updated_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs'];
    self::assertSame('adapter:equals', $updated_inputs['heading']['sourceType']);
    self::assertStringNotContainsString('adapter:relative_date', (string) \json_encode($updated_inputs['subheading'] ?? NULL));

    // Uninstalling the module of the transform in `else` removes only that
    // input: the `else` of a required prop outputs the default value of the
    // prop instead.
    self::assertContains('canvas_test_adapters', $updated->getDependencies()['module']);
    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_test_adapters']);
    $updated = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $updated);
    self::assertNotContains('canvas_test_adapters', $updated->getDependencies()['module']);
    $this->assertEntityIsValid($updated);
    $updated_config = $this->container->get(StorageCacheInterface::class)->read('canvas.content_template.node.article.full');
    self::assertIsArray($updated_config);
    self::assertSame([
      'sourceType' => 'adapter:equals',
      'adapterInputs' => [
        'value' => $title_field,
        'comparison' => $static_string('A gratis article'),
        'then' => $static_string('FREE!'),
        'else' => $static_string('There goes my hero'),
      ],
    ], $updated_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs']['heading']);

    // Uninstalling the module of the transform at the top of a required prop
    // resets that prop to its default value.
    self::assertContains('canvas_adapters_extra', $updated->getDependencies()['module']);
    self::assertSame('adapter:build_url', $updated_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs']['cta1href']['sourceType']);
    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_adapters_extra']);
    $updated = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $updated);
    self::assertNotContains('canvas_adapters_extra', $updated->getDependencies()['module']);
    $this->assertEntityIsValid($updated);
    $updated_config = $this->container->get(StorageCacheInterface::class)->read('canvas.content_template.node.article.full');
    self::assertIsArray($updated_config);
    $updated_inputs = $updated_config['component_tree']['e1f6fbca-e331-4506-9dba-5734194c1e59']['inputs'];
    self::assertStringNotContainsString('adapter:build_url', (string) \json_encode($updated_inputs['cta1href'] ?? NULL));
    self::assertSame('adapter:equals', $updated_inputs['heading']['sourceType']);
    self::assertStringContainsString('href="https://example.com"', $render_template($other_node));
  }

  /**
   * Removing a dependency of a transform removes only what depends on it.
   *
   * A field deleted as the field UI deletes it, and a module uninstalled,
   * remove the inputs whose source depends on them: an optional branch is
   * removed, a branch that a required prop needs outputs the default value of
   * the prop, and a transform whose primary input goes, or whose literals
   * only decorated what goes, goes as a whole. The translations of the
   * literals that stay are kept.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::onDependencyRemoval()
   * @see \Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem::updatePropSourcesOnDependencyRemoval()
   */
  public function testDependencyRemovalPerInput(): void {
    $this->enableModules(['language']);
    $this->installConfig(['language']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);
    FieldStorageConfig::create(['field_name' => 'field_teaser', 'entity_type' => 'node', 'type' => 'string'])->save();
    FieldConfig::create(['field_name' => 'field_teaser', 'entity_type' => 'node', 'bundle' => 'article', 'label' => 'Teaser'])->save();

    $static_string = fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
    $title_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $teaser_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝field_teaser␞␟value',
    ];
    $equals = fn (string $then, array $else): array => [
      'sourceType' => 'adapter:equals',
      'adapterInputs' => [
        'value' => $title_field,
        'comparison' => $static_string('A gratis article'),
        'then' => $static_string($then),
        'else' => $else,
      ],
    ];
    $mapping = fn (array $pairs): array => [
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => ['value' => $title_field, ...$pairs, 'default' => $static_string('Read on')],
    ];
    $uuid = 'e1f6fbca-e331-4506-9dba-5734194c1e59';
    $mapping_uuid = '0b3b2d5e-6a52-4f3e-9d2b-2f6f0a8c1d47';
    $my_hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($my_hero instanceof Component);
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $uuid,
          'component_id' => 'sdc.canvas_test_sdc.my-hero',
          'component_version' => $my_hero->getActiveVersion(),
          'inputs' => [
            // A required prop: its `else` is required too.
            'heading' => $equals('FREE!', $teaser_field),
            // An optional prop: its `else` is optional.
            'subheading' => $equals('Free to read', $teaser_field),
            // The field in the primary input.
            'cta2' => [
              'sourceType' => 'adapter:fallback',
              'adapterInputs' => [
                'value' => $teaser_field,
                'default' => $static_string('Untitled'),
              ],
            ],
            // A relative date nested in a Fallback, in a branch.
            'cta1' => $equals('Read it free', [
              'sourceType' => 'adapter:fallback',
              'adapterInputs' => [
                'value' => [
                  'sourceType' => 'adapter:relative_date',
                  'adapterInputs' => [
                    'date' => [
                      'sourceType' => 'adapter:unix_to_date',
                      'adapterInputs' => [
                        'unix' => [
                          'sourceType' => PropSource::EntityField->value,
                          'expression' => 'ℹ︎␜entity:node:article␝created␞␟value',
                        ],
                      ],
                    ],
                  ],
                ],
                'default' => $static_string('Read soon'),
              ],
            ]),
            'cta1href' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
        ],
        [
          'uuid' => $mapping_uuid,
          'component_id' => 'sdc.canvas_test_sdc.my-hero',
          'component_version' => $my_hero->getActiveVersion(),
          'inputs' => [
            // A Mapping output: it goes with its case.
            'heading' => $mapping([
              'case_1' => $static_string('A gratis article'),
              'output_1' => $static_string('FREE!'),
              'case_2' => $static_string('Another article'),
              'output_2' => [
                'sourceType' => 'adapter:fallback',
                'adapterInputs' => [
                  'value' => $teaser_field,
                  'default' => $static_string('Another one'),
                ],
              ],
            ]),
            // Literal text that only decorates the field: without the field
            // it would show on every page, so the transform goes as a whole.
            'subheading' => [
              'sourceType' => 'adapter:combine',
              'adapterInputs' => [
                'text_1' => $static_string('Sponsored by'),
                'text_2' => $teaser_field,
              ],
            ],
            'cta1href' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
        ],
      ],
      'status' => TRUE,
    ]);
    $this->assertEntityIsValid($template);
    $template->save();
    $config_name = $template->getConfigDependencyName();
    self::assertContains('field.field.node.article.field_teaser', $template->getDependencies()['config']);
    $translation = [
      'component_tree' => [
        $uuid => [
          'inputs' => [
            'heading' => ['adapterInputs' => ['then' => ['value' => 'GRATUIT !']]],
            'subheading' => ['adapterInputs' => ['then' => ['value' => 'Gratuit']]],
            'cta2' => ['adapterInputs' => ['default' => ['value' => 'Sans titre']]],
            'cta1' => ['adapterInputs' => ['then' => ['value' => 'Lire gratuitement'], 'else' => ['adapterInputs' => ['default' => ['value' => 'Lire bientôt']]]]],
          ],
        ],
        $mapping_uuid => [
          'inputs' => [
            'heading' => ['adapterInputs' => ['output_1' => ['value' => 'GRATUIT !'], 'output_2' => ['adapterInputs' => ['default' => ['value' => 'Un autre']]]]],
            'subheading' => ['adapterInputs' => ['text_1' => ['value' => 'Sponsorisé par']]],
          ],
        ],
      ],
    ];
    $language_manager->getLanguageConfigOverride('fr', $config_name)->setData($translation)->save();
    $stored_inputs = function (string $uuid) use ($config_name): array {
      $config = $this->container->get(StorageCacheInterface::class)->read($config_name);
      self::assertIsArray($config);
      return $config['component_tree'][$uuid]['inputs'];
    };

    // Each change is logged, once the template is saved.
    $logger = new TestLogger();
    $this->container->get(LoggerChannelFactoryInterface::class)->get('canvas')->addLogger($logger);
    $logged_changes = function () use ($logger, $uuid): array {
      $changes = [];
      foreach ($logger->records as ['level' => $level, 'message' => $message, 'context' => $context]) {
        self::assertSame(RfcLogLevel::WARNING, $level);
        self::assertSame('node.article.full', $context['%template']);
        $changes[] = \implode(' ', [
          $context['%uuid'] === $uuid ? 'hero' : 'mapping',
          $context['%prop'],
          $context['%input'] ?? '-',
          match (TRUE) {
            \str_contains($message, 'The prop is reset') => 'reset',
            \str_contains($message, 'output the default value') => 'default',
            default => 'removed',
          },
          $context['%dependency'],
        ]);
      }
      $logger->reset();
      return $changes;
    };
    // Listing what deleting the field would change changes nothing yet.
    // @see \Drupal\Core\Config\Entity\ConfigDependencyDeleteFormTrait::addDependencyListsToForm()
    $this->container->get(ConfigManagerInterface::class)->getConfigEntitiesToChangeOnDependencyRemoval('config', ['field.field.node.article.field_teaser']);
    self::assertSame([], $logged_changes());

    // Delete the field as the field UI does.
    // @see \Drupal\field_ui\Form\FieldConfigDeleteForm
    FieldConfig::loadByName('node', 'article', 'field_teaser')?->delete();
    $field = 'field.field.node.article.field_teaser';
    self::assertSame([
      "hero heading else default $field",
      "hero subheading else removed $field",
      "hero cta2 - reset $field",
      "mapping heading case_2 removed $field",
      "mapping heading output_2 removed $field",
      "mapping subheading - reset $field",
    ], $logged_changes());
    $template = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    self::assertNotContains('field.field.node.article.field_teaser', $template->getDependencies()['config'] ?? []);
    $this->assertEntityIsValid($template);
    $inputs = $stored_inputs($uuid);
    // The `else` of the required prop outputs the default value of the prop.
    self::assertSame($equals('FREE!', $static_string('There goes my hero')), $inputs['heading']);
    // The `else` of the optional prop is removed: it outputs nothing.
    $without_else = $equals('Free to read', []);
    unset($without_else['adapterInputs']['else']);
    self::assertSame($without_else, $inputs['subheading']);
    // The field in the primary input: the prop gets its default value.
    self::assertStringNotContainsString('adapter:fallback', (string) \json_encode($inputs['cta2']));
    self::assertSame('adapter:fallback', $inputs['cta1']['adapterInputs']['else']['sourceType']);
    self::assertSame($mapping([
      'case_1' => $static_string('A gratis article'),
      'output_1' => $static_string('FREE!'),
    ]), $stored_inputs($mapping_uuid)['heading']);
    // The text that decorated the field: the prop gets its default value.
    self::assertStringNotContainsString('adapter:combine', (string) \json_encode($stored_inputs($mapping_uuid)['subheading'] ?? NULL));
    // The translations of the literals that stay are kept.
    unset($translation['component_tree'][$uuid]['inputs']['cta2']);
    unset($translation['component_tree'][$mapping_uuid]['inputs']['subheading']);
    unset($translation['component_tree'][$mapping_uuid]['inputs']['heading']['adapterInputs']['output_2']);
    self::assertSame($translation, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());

    // Uninstall the module of the relative date: the Fallback goes with its
    // primary input, and the `else` that holds it with it.
    // The User module deletes the user data of an uninstalled module.
    $this->installSchema('user', ['users_data']);
    $this->container->get(ModuleInstallerInterface::class)->uninstall(['canvas_adapters_time']);
    self::assertSame(['hero cta1 else removed canvas_adapters_time'], $logged_changes());
    $template = ContentTemplate::load('node.article.full');
    self::assertInstanceOf(ContentTemplate::class, $template);
    self::assertNotContains('canvas_adapters_time', $template->getDependencies()['module']);
    $this->assertEntityIsValid($template);
    $inputs = $stored_inputs($uuid);
    $without_else = $equals('Read it free', []);
    unset($without_else['adapterInputs']['else']);
    self::assertSame($without_else, $inputs['cta1']);
    self::assertSame($equals('FREE!', $static_string('There goes my hero')), $inputs['heading']);
    unset($translation['component_tree'][$uuid]['inputs']['cta1']['adapterInputs']['else']);
    self::assertSame($translation, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());
  }

  /**
   * A malformed adapted prop source is a validation error at write time.
   *
   * Both when validating the config entity and when the client sends it in a
   * component instance's model (the layout PATCH/POST path).
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::parse()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::validateComponentInput()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::clientModelToInput()
   */
  public function testMalformedAdaptedPropSourcesAreInvalid(): void {
    $static_string = fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
    $title_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    // Deliberately malformed: these do not match the prop source array shapes.
    /** @var array<string, array{mixed, string}> $cases */
    $cases = [
      'unknown adapter' => [
        ['sourceType' => 'adapter:nonexistent', 'adapterInputs' => ['value' => $title_field]],
        'The `nonexistent` adapter does not exist.',
      ],
      'adapter inputs are not a mapping' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => 'value'],
        'The adapter inputs must be a mapping of input names to prop sources.',
      ],
      'unknown input name' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $title_field, 'default' => $static_string('Untitled'), 'otherwise' => $title_field]],
        'The `fallback` adapter does not have the input(s) `otherwise`.',
      ],
      'missing required input' => [
        ['sourceType' => 'adapter:equals', 'adapterInputs' => ['value' => $title_field, 'comparison' => $static_string('A gratis article')]],
        'The `equals` adapter requires the `then` input to be configured.',
      ],
      'nested input is not a valid prop source' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => ['sourceType' => 'bogus'], 'default' => $static_string('Untitled')]],
        'The `value` input of the `fallback` adapter is not a valid prop source: Unknown source type.',
      ],
      // The field input comes first: evaluating it without a host entity ends
      // the validation of the values, so only parsing can detect the setting.
      'literal setting outside its range' => [
        [
          'sourceType' => 'adapter:date_condition',
          'adapterInputs' => [
            'date' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:article␝created␞␟value'],
            'condition' => $static_string('within_next'),
            'days' => ['sourceType' => 'static:field_item:integer', 'value' => -5, 'expression' => 'ℹ︎integer␟value'],
            'then' => $static_string('Closing soon'),
            'else' => $static_string('Open'),
          ],
        ],
        'The `days` input of the `date_condition` adapter does not accept its configured value: Must have a minimum value greater than or equal to 0.',
      ],
      // A rule across inputs: a mapping case is stored with its output.
      'mapping case without its output' => [
        [
          'sourceType' => 'adapter:mapping',
          'adapterInputs' => [
            'value' => $title_field,
            'case_1' => $static_string('A gratis article'),
            'output_1' => $static_string('FREE!'),
            'case_2' => $static_string('Another article'),
            'default' => $title_field,
          ],
        ],
        'The `case_2` input of the `mapping` adapter requires the `output_2` input to be configured.',
      ],
      // A rule across inputs: a pattern references the configured text slots.
      'combine pattern that references a slot without an input' => [
        [
          'sourceType' => 'adapter:combine',
          'adapterInputs' => [
            'pattern' => $static_string('{1} by {2}'),
            'text_1' => $title_field,
          ],
        ],
        'The `pattern` input of the `combine` adapter references `{2}`, which requires the `text_2` input to be configured.',
      ],
    ];

    $uuid = 'e1f6fbca-e331-4506-9dba-5734194c1e59';
    $my_hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($my_hero instanceof Component);
    $other_inputs = [
      'cta1' => $title_field,
      'cta1href' => [
        'sourceType' => PropSource::HostEntityUrl->value,
        'absolute' => FALSE,
      ],
    ];
    foreach ($cases as $case => [$malformed_source, $expected_message]) {
      // The outcome must not depend on whether an entity field prop source is
      // listed before or after the malformed adapted prop source.
      foreach ([['heading' => $malformed_source] + $other_inputs, $other_inputs + ['heading' => $malformed_source]] as $inputs) {
        $template = ContentTemplate::create([
          'id' => 'node.article.full',
          'content_entity_type_id' => 'node',
          'content_entity_type_bundle' => 'article',
          'content_entity_type_view_mode' => 'full',
          'component_tree' => [
            [
              'uuid' => $uuid,
              'component_id' => 'sdc.canvas_test_sdc.my-hero',
              'component_version' => $my_hero->getActiveVersion(),
              'inputs' => $inputs,
            ],
          ],
          'status' => TRUE,
        ]);
        $violations = $template->getTypedData()->validate();
        self::assertSame(
          ["For component `$uuid`, prop `heading`, an invalid adapted prop source was detected: $expected_message"],
          \array_map(static fn (ConstraintViolationInterface $violation): string => (string) $violation->getMessage(), \iterator_to_array($violations)),
          $case,
        );
        self::assertStringEndsWith(".inputs.$uuid.heading", $violations->get(0)->getPropertyPath(), $case);
      }

      // The client model: a client error (422 on Canvas API routes), not an
      // uncaught exception.
      // @see \Drupal\canvas\EventSubscriber\ApiExceptionSubscriber
      try {
        $my_hero->getComponentSource()->clientModelToInput($uuid, $my_hero, ['source' => ['heading' => $malformed_source], 'resolved' => []], NULL);
        self::fail("Expected a ConstraintViolationException for: $case.");
      }
      catch (ConstraintViolationException $e) {
        $violations = $e->getConstraintViolationList();
        self::assertCount(1, $violations, $case);
        self::assertSame($expected_message, (string) $violations->get(0)->getMessage(), $case);
        self::assertSame("model.$uuid.heading", $violations->get(0)->getPropertyPath(), $case);
      }
    }

    // A well-formed transform of a required prop whose required input is an
    // empty literal has no value: the client model omits the prop, and
    // validation reports it. This holds also for a transform in a branch.
    $empty_number = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => ['sourceType' => 'static:field_item:integer', 'value' => NULL, 'expression' => 'ℹ︎integer␟value']]];
    $empty_sources = [
      'empty required input' => $empty_number,
      'empty required input of a transform in a branch' => ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $static_string(''), 'default' => $empty_number]],
    ];
    foreach ($empty_sources as $case => $empty_source) {
      $input = $my_hero->getComponentSource()->clientModelToInput($uuid, $my_hero, ['source' => ['heading' => $empty_source], 'resolved' => []], NULL);
      self::assertArrayNotHasKey('heading', $input, $case);
    }
  }

  /**
   * The literals of a transform that visitors read are translatable.
   *
   * Each one is a translatable value of its own in the config schema, stored
   * at its own key in the config translation, and rendered in the language of
   * that translation. Comparisons, Mapping cases, settings and URLs are not.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$translatable
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentInstanceInputsConfigSchemaGenerator::describeAdaptedPropSource()
   * @see \Drupal\canvas\ConfigTranslation\CanvasAdaptedPropSourceFormElement
   * @see \Drupal\canvas\Entity\ComponentTreeConfigEntityBase::filterTranslationOfAdaptedProps()
   */
  public function testTranslatableLiterals(): void {
    $this->enableModules(['language', 'config_translation']);
    ConfigurableLanguage::createFromLangcode('fr')->save();
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);

    $static_string = fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
    $title_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ];
    $uuid = 'e1f6fbca-e331-4506-9dba-5734194c1e59';
    $my_hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($my_hero instanceof Component);
    $inputs = [
      // Mapping: the outputs and the default are translatable, the cases are
      // not. The pair numbers have a gap, as after a removed row.
      'heading' => [
        'sourceType' => 'adapter:mapping',
        'adapterInputs' => [
          'value' => $title_field,
          'case_1' => $static_string('A gratis article'),
          'output_1' => $static_string('FREE!'),
          'case_3' => $static_string('Another article'),
          'output_3' => $static_string('Another one'),
          'default' => $static_string('Read on'),
        ],
      ],
      // A Compose text in a branch: its pattern is translatable, as is the
      // other branch. The comparison is not.
      'subheading' => [
        'sourceType' => 'adapter:equals',
        'adapterInputs' => [
          'value' => $title_field,
          'comparison' => $static_string('A gratis article'),
          'then' => [
            'sourceType' => 'adapter:combine',
            'adapterInputs' => [
              'pattern' => $static_string('{1} for free'),
              'text_1' => $title_field,
            ],
          ],
          'else' => $static_string('Paid'),
        ],
      ],
      // A Compose text without any field, as the editor stores it: the literal
      // `text_1` is translatable, its pattern of a placeholder only is not.
      'cta2' => [
        'sourceType' => 'adapter:combine',
        'adapterInputs' => [
          'pattern' => $static_string('{1}'),
          'text_1' => $static_string('Read more'),
        ],
      ],
      'cta1' => $title_field,
      // A URL prop: the prefix of Build URL is part of a URL, not text.
      'cta1href' => [
        'sourceType' => 'adapter:build_url',
        'adapterInputs' => [
          'value' => $title_field,
          'prefix' => $static_string('/search?q='),
        ],
      ],
    ];
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $uuid,
          'component_id' => 'sdc.canvas_test_sdc.my-hero',
          'component_version' => $my_hero->getActiveVersion(),
          'inputs' => $inputs,
        ],
      ],
      'status' => TRUE,
    ]);
    // The config schema of the literals is valid, and strictly validated.
    $this->assertEntityIsValid($template);
    $template->save();
    $config_name = $template->getConfigDependencyName();

    // Exactly the literals that visitors read are translatable, each at its
    // own key, with a label that names its input and its transform.
    $typed_config = $this->container->get(TypedConfigManagerInterface::class);
    \assert($typed_config instanceof TypedConfigManagerInterface);
    $translatable = [];
    $collect = function (TraversableTypedDataInterface $element, string $path) use (&$collect, &$translatable): void {
      foreach ($element as $key => $child) {
        if (($child->getDataDefinition()['translatable'] ?? FALSE) === TRUE) {
          $translatable["$path.$key"] = (string) $child->getDataDefinition()->getLabel();
        }
        elseif ($child instanceof TraversableTypedDataInterface) {
          $collect($child, "$path.$key");
        }
      }
    };
    $inputs_element = $typed_config->get($config_name)->get("component_tree.$uuid.inputs");
    \assert($inputs_element instanceof TraversableTypedDataInterface);
    $collect($inputs_element, 'inputs');
    self::assertSame([
      'inputs.heading.adapterInputs.output_1.value' => 'Output for “A gratis article” (Mapping)',
      'inputs.heading.adapterInputs.output_3.value' => 'Output for “Another article” (Mapping)',
      'inputs.heading.adapterInputs.default.value' => 'Default (Mapping)',
      'inputs.subheading.adapterInputs.then.adapterInputs.pattern.value' => 'Pattern (Compose text)',
      'inputs.subheading.adapterInputs.else.value' => 'Else (Equals)',
      'inputs.cta2.adapterInputs.text_1.value' => 'Text 1 (Compose text)',
    ], $translatable);

    // TMGMT extracts the same literals, with the same labels.
    $extractor = $this->container->get(ComponentInputsTranslatablesExtractor::class);
    \assert($extractor instanceof ComponentInputsTranslatablesExtractor);
    \assert($inputs_element instanceof ComponentInputsMapping);
    $extracted = [];
    $flatten = function (array $data, string $path) use (&$flatten, &$extracted): void {
      foreach (Element::children($data) as $key) {
        if (isset($data[$key]['#text'])) {
          $extracted["$path.$key"] = [(string) $data[$key]['#label'], $data[$key]['#text']];
        }
        else {
          $flatten($data[$key], "$path.$key");
        }
      }
    };
    $flatten($extractor->extractTranslatables($inputs_element, $template->get('component_tree')[$uuid]['inputs'], "component_tree.$uuid.inputs"), 'inputs');
    self::assertSame([
      'inputs.heading.adapterInputs.output_1.value' => ['Output for “A gratis article” (Mapping)', 'FREE!'],
      'inputs.heading.adapterInputs.output_3.value' => ['Output for “Another article” (Mapping)', 'Another one'],
      'inputs.heading.adapterInputs.default.value' => ['Default (Mapping)', 'Read on'],
      'inputs.subheading.adapterInputs.then.adapterInputs.pattern.value' => ['Pattern (Compose text)', '{1} for free'],
      'inputs.subheading.adapterInputs.else.value' => ['Else (Equals)', 'Paid'],
      'inputs.cta2.adapterInputs.text_1.value' => ['Text 1 (Compose text)', 'Read more'],
    ], $extracted);

    // The config translation form lists the literals of a prop at one level,
    // titled with the transform and the field it reads.
    $form_element = ConfigTranslationFormBase::createFormElement($inputs_element);
    \assert($form_element !== NULL);
    $en = $language_manager->getLanguage('en');
    $fr = $language_manager->getLanguage('fr');
    \assert($en !== NULL && $fr !== NULL);
    $raw_inputs = $template->get('component_tree')[$uuid]['inputs'];
    $parents = ['config_names', $config_name, 'component_tree', $uuid, 'inputs'];
    $build = $form_element->getTranslationBuild($en, $fr, $raw_inputs, $raw_inputs, $parents, "component_tree.$uuid.inputs");
    self::assertSame(['heading', 'subheading', 'cta2'], Element::children($build));
    self::assertSame('Heading (Mapping: Title)', (string) $build['heading']['#title']);
    self::assertSame('Sub-heading (Equals: Title)', (string) $build['subheading']['#title']);
    self::assertSame(['adapterInputs.then.adapterInputs.pattern.value', 'adapterInputs.else.value'], Element::children($build['subheading']));
    self::assertSame('Pattern (Compose text: Title)', (string) $build['subheading']['adapterInputs.then.adapterInputs.pattern.value']['translation']['widget']['#title']);
    self::assertSame('Else (Equals: Title)', (string) $build['subheading']['adapterInputs.else.value']['translation']['widget']['#title']);

    // A translated pattern that leaves out a placeholder is rejected.
    $form_state = new FormState();
    $form_state->setValue(['translation', ...$parents, 'subheading', 'adapterInputs', 'then', 'adapterInputs', 'pattern', 'value'], [0 => ['value' => 'Gratuit']]);
    // The form builder gives the group its parents.
    $element = $build['subheading'] + ['#parents' => ['translation', ...$parents, 'subheading']];
    CanvasAdaptedPropSourceFormElement::validateTranslatedLiterals($element, $form_state);
    self::assertSame(['The translation of <em class="placeholder">Sub-heading (Equals: Title)</em> is not valid: equals &gt; then &gt; combine: The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.'], \array_values(\array_map('strval', $form_state->getErrors())));
    $form_state = new FormState();
    $form_state->setValue(['translation', ...$parents, 'subheading', 'adapterInputs', 'then', 'adapterInputs', 'pattern', 'value'], [0 => ['value' => '{1} gratuit']]);
    CanvasAdaptedPropSourceFormElement::validateTranslatedLiterals($element, $form_state);
    self::assertSame([], $form_state->getErrors());

    // Translate, as the config translation form submits the field widgets:
    // only what differs from the default translation is stored, each literal
    // at its own key.
    $fr_values = $template->toArray();
    $literal_path = fn (string $prop, string ...$path): array => ['component_tree', $uuid, 'inputs', $prop, ...$path, 'value'];
    NestedArray::setValue($fr_values, $literal_path('heading', 'adapterInputs', 'output_1'), [0 => ['value' => 'GRATUIT !']]);
    NestedArray::setValue($fr_values, $literal_path('heading', 'adapterInputs', 'output_3'), [0 => ['value' => 'Un autre']]);
    NestedArray::setValue($fr_values, $literal_path('heading', 'adapterInputs', 'default'), [0 => ['value' => 'Read on']]);
    NestedArray::setValue($fr_values, $literal_path('subheading', 'adapterInputs', 'then', 'adapterInputs', 'pattern'), [0 => ['value' => '{1} gratuit']]);
    NestedArray::setValue($fr_values, $literal_path('subheading', 'adapterInputs', 'else'), [0 => ['value' => 'Payant']]);
    NestedArray::setValue($fr_values, $literal_path('cta2', 'adapterInputs', 'text_1'), [0 => ['value' => 'Lire la suite']]);
    // Not translatable: not stored.
    NestedArray::setValue($fr_values, $literal_path('subheading', 'adapterInputs', 'comparison'), 'Un article gratuit');
    NestedArray::setValue($fr_values, $literal_path('cta1href', 'adapterInputs', 'prefix'), '/recherche?q=');
    $this->saveConfigEntityTranslation($template, 'fr', $fr_values);
    $override = $language_manager->getLanguageConfigOverride('fr', $config_name);
    $expected_override = [
      'component_tree' => [
        $uuid => [
          'inputs' => [
            'heading' => ['adapterInputs' => ['output_1' => ['value' => 'GRATUIT !'], 'output_3' => ['value' => 'Un autre']]],
            'subheading' => ['adapterInputs' => ['then' => ['adapterInputs' => ['pattern' => ['value' => '{1} gratuit']]], 'else' => ['value' => 'Payant']]],
            'cta2' => ['adapterInputs' => ['text_1' => ['value' => 'Lire la suite']]],
          ],
        ],
      ],
    ];
    self::assertSame($expected_override, $override->get());
    // TMGMT submits plain values, and saves without validating: a translated
    // pattern that the adapter does not accept is not stored, the pattern of
    // the default translation is used instead.
    $tmgmt_values = $template->toArray();
    NestedArray::setValue($tmgmt_values, $literal_path('heading', 'adapterInputs', 'output_1'), 'GRATUIT !');
    NestedArray::setValue($tmgmt_values, $literal_path('heading', 'adapterInputs', 'output_3'), 'Un autre');
    NestedArray::setValue($tmgmt_values, $literal_path('subheading', 'adapterInputs', 'then', 'adapterInputs', 'pattern'), 'Gratuit');
    NestedArray::setValue($tmgmt_values, $literal_path('subheading', 'adapterInputs', 'else'), 'Payant');
    NestedArray::setValue($tmgmt_values, $literal_path('cta2', 'adapterInputs', 'text_1'), 'Lire la suite');
    $this->saveConfigEntityTranslation($template, 'fr', $tmgmt_values);
    $without_pattern = $expected_override;
    unset($without_pattern['component_tree'][$uuid]['inputs']['subheading']['adapterInputs']['then']);
    self::assertSame($without_pattern, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());
    $this->saveConfigEntityTranslation($template, 'fr', $fr_values);
    // The keys are in another order.
    self::assertEquals($expected_override, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());
    // The template with its translation is valid.
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    $this->assertEntityIsValid($template);

    // Each language renders its own literals.
    $render = function (string $langcode) use ($language_manager): array {
      $language = $language_manager->getLanguage($langcode);
      \assert($language !== NULL);
      $language_manager->setConfigOverrideLanguage($language);
      $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
      $this->container->get(ConfigFactoryInterface::class)->reset();
      $entity_type_manager->getStorage(ContentTemplate::ENTITY_TYPE_ID)->resetCache();
      $this->container->get('cache.render')->deleteAll();
      $node = $entity_type_manager->getStorage('node')->loadByProperties(['title' => 'A gratis article']);
      $build = $entity_type_manager->getViewBuilder('node')->view(\reset($node), 'full');
      $html = $this->crawlerForRenderArray($build)->html();
      return [$html, $build['#cache']['contexts'] ?? []];
    };
    $this->createNode(['type' => 'article', 'title' => 'A gratis article', 'uid' => 1]);
    [$html, $contexts] = $render('en');
    self::assertStringContainsString('FREE!', $html);
    self::assertStringContainsString('A gratis article for free', $html);
    self::assertStringContainsString('Read more', $html);
    self::assertContains('languages:language_interface', $contexts);
    [$html] = $render('fr');
    self::assertStringContainsString('GRATUIT !', $html);
    self::assertStringContainsString('A gratis article gratuit', $html);
    self::assertStringContainsString('Lire la suite', $html);
    self::assertStringNotContainsString('FREE!', $html);
    self::assertStringNotContainsString('for free', $html);
    self::assertStringNotContainsString('Read more', $html);
    $language_manager->setConfigOverrideLanguage($en);
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);

    // The default translation changes the transforms in a draft: `else` is a
    // field now, the third Mapping row is removed, and the button text is
    // plain text. The translations of what the transforms no longer have are
    // neither merged nor validated, and core removes them once it is saved.
    $edited_inputs = $inputs;
    $edited_inputs['subheading']['adapterInputs']['else'] = $title_field;
    unset($edited_inputs['heading']['adapterInputs']['case_3'], $edited_inputs['heading']['adapterInputs']['output_3']);
    $edited_inputs['cta2'] = 'Read more';
    $tree = $template->get('component_tree');
    $tree[$uuid]['inputs'] = $edited_inputs;
    $template->set('component_tree', \array_values($tree));
    $this->assertEntityIsValid($template);
    $translated_inputs = $template->getTranslatedComponentTree('fr')->getValue()[0]['inputs'];
    self::assertSame($title_field, $translated_inputs['subheading']['adapterInputs']['else']);
    self::assertSame(['value', 'case_1', 'output_1', 'default'], \array_keys($translated_inputs['heading']['adapterInputs']));
    self::assertSame('GRATUIT !', $translated_inputs['heading']['adapterInputs']['output_1']['value']);
    self::assertSame('Read more', $translated_inputs['cta2']);
    $template->save();
    self::assertSame([
      'component_tree' => [
        $uuid => [
          'inputs' => [
            'heading' => ['adapterInputs' => ['output_1' => ['value' => 'GRATUIT !']]],
            'subheading' => ['adapterInputs' => ['then' => ['adapterInputs' => ['pattern' => ['value' => '{1} gratuit']]]]],
          ],
        ],
      ],
    ], $language_manager->getLanguageConfigOverride('fr', $config_name)->get());

    // A key can come to hold another literal: the number of a removed Mapping
    // row is reused for another case, a step is replaced by another transform
    // with the same inputs, a prop translated as a whole gets a transform.
    // Their translations are neither merged into a draft nor validated, and
    // they are removed once it is saved. The translations of the other
    // literals are kept.
    $translated_inputs = [
      'heading' => ['adapterInputs' => ['output_1' => ['value' => 'GRATUIT !'], 'default' => ['value' => 'Continuer']]],
      'subheading' => ['adapterInputs' => ['then' => ['adapterInputs' => ['pattern' => ['value' => '{1} gratuit']]]]],
      'cta2' => 'Lire la suite',
    ];
    $language_manager->getLanguageConfigOverride('fr', $config_name)->setData(['component_tree' => [$uuid => ['inputs' => $translated_inputs]]])->save();
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    $reused_inputs = $edited_inputs;
    $reused_inputs['heading']['adapterInputs']['case_1'] = $static_string('Another article');
    $reused_inputs['heading']['adapterInputs']['output_1'] = $static_string('Another one');
    $reused_inputs['subheading'] = [
      'sourceType' => 'adapter:contains',
      'adapterInputs' => [
        'text' => $title_field,
        'needle' => $static_string('gratis'),
        'then' => $edited_inputs['subheading']['adapterInputs']['then'],
        'else' => $title_field,
      ],
    ];
    $reused_inputs['cta2'] = $inputs['cta2'];
    $tree = $template->get('component_tree');
    $tree[$uuid]['inputs'] = $reused_inputs;
    $template->set('component_tree', \array_values($tree));
    $this->assertEntityIsValid($template);
    $translated_inputs = $template->getTranslatedComponentTree('fr')->getValue()[0]['inputs'];
    self::assertSame('Another one', $translated_inputs['heading']['adapterInputs']['output_1']['value']);
    self::assertSame('Continuer', $translated_inputs['heading']['adapterInputs']['default']['value']);
    self::assertSame('{1} for free', $translated_inputs['subheading']['adapterInputs']['then']['adapterInputs']['pattern']['value']);
    self::assertSame($inputs['cta2'], $translated_inputs['cta2']);
    $template->save();
    $only_default = ['component_tree' => [$uuid => ['inputs' => ['heading' => ['adapterInputs' => ['default' => ['value' => 'Continuer']]]]]]];
    self::assertSame($only_default, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());

    // A translated pattern must have the placeholders of the default
    // translation, and no other: `{{1}}` is the text `{1}`. Another write
    // path than Canvas's own can store one: it is reported by validation,
    // the page renders the pattern of the default translation, and saving
    // the default translation removes it.
    $without_placeholder = $only_default;
    $without_placeholder['component_tree'][$uuid]['inputs']['subheading']['adapterInputs']['then']['adapterInputs']['pattern']['value'] = '{{1}} gratuit';
    try {
      $language_manager->getLanguageConfigOverride('fr', $config_name)->setData($without_placeholder)->save();
      $this->fail('LanguageConfigOverrideSchemaChecker should have detected an invalid save.');
    }
    catch (ConfigException $e) {
      self::assertStringContainsString('The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.', $e->getMessage());
    }
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    self::assertSame([
      '' => \sprintf('[<em class="placeholder">fr</em>] [<em class="placeholder">component_tree.%s.inputs.subheading.adapterInputs.then.adapterInputs.pattern.value</em>] The translation is not accepted by its transform: <em class="placeholder">contains &gt; then &gt; combine: The `text_1` input of the `combine` adapter requires the `pattern` input to reference it as `{1}`.</em>', $uuid),
    ], self::violationsToArray($template->getTypedData()->validate()));
    [$html] = $render('fr');
    self::assertStringContainsString('A gratis article for free', $html);
    self::assertStringContainsString('Continuer', $html);
    self::assertStringNotContainsString('gratuit', $html);
    $language_manager->setConfigOverrideLanguage($en);
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    $template->save();
    self::assertSame($only_default, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());

    // Editing a literal keeps the translations: here the comparison of the
    // Contains and the default of the Mapping.
    $translated_override = [
      'component_tree' => [
        $uuid => [
          'inputs' => [
            'heading' => ['adapterInputs' => ['output_1' => ['value' => 'Un autre'], 'default' => ['value' => 'Continuer']]],
            'subheading' => ['adapterInputs' => ['then' => ['adapterInputs' => ['pattern' => ['value' => '{1} gratuit']]]]],
          ],
        ],
      ],
    ];
    $language_manager->getLanguageConfigOverride('fr', $config_name)->setData($translated_override)->save();
    $edited_literals = $reused_inputs;
    $edited_literals['heading']['adapterInputs']['default'] = $static_string('Keep reading');
    $edited_literals['subheading']['adapterInputs']['needle'] = $static_string('free');
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    $tree = $template->get('component_tree');
    $tree[$uuid]['inputs'] = $edited_literals;
    $template->set('component_tree', \array_values($tree));
    $this->assertEntityIsValid($template);
    $translated_inputs = $template->getTranslatedComponentTree('fr')->getValue()[0]['inputs'];
    self::assertSame('Un autre', $translated_inputs['heading']['adapterInputs']['output_1']['value']);
    self::assertSame('Continuer', $translated_inputs['heading']['adapterInputs']['default']['value']);
    self::assertSame('{1} gratuit', $translated_inputs['subheading']['adapterInputs']['then']['adapterInputs']['pattern']['value']);
    $template->save();
    self::assertSame($translated_override, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());

    // A field in a branch keeps the translations of the other literals of
    // its transform: a branch is output as it is, not read. Here the default
    // of the Mapping: the translation of its literal goes, the translation
    // of the output stays.
    $other_field = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝uuid␞␟value',
    ];
    $other_branch = $edited_literals;
    $other_branch['heading']['adapterInputs']['default'] = $other_field;
    $template = ContentTemplate::load('node.article.full');
    \assert($template instanceof ContentTemplate);
    $tree = $template->get('component_tree');
    $tree[$uuid]['inputs'] = $other_branch;
    $template->set('component_tree', \array_values($tree));
    $this->assertEntityIsValid($template);
    $template->save();
    $without_default = $translated_override;
    unset($without_default['component_tree'][$uuid]['inputs']['heading']['adapterInputs']['default']);
    self::assertSame($without_default, $language_manager->getLanguageConfigOverride('fr', $config_name)->get());
    $tree[$uuid]['inputs'] = $edited_literals;
    $template->set('component_tree', \array_values($tree));
    $template->save();
    $language_manager->getLanguageConfigOverride('fr', $config_name)->setData($translated_override)->save();

    // Changing only the field that a transform reads gives its literals
    // another meaning: the Mapping looks up another field, the Compose text
    // inserts another field. The transforms, the inputs and their labels stay
    // the same. Their translations are neither merged into a draft nor
    // validated, and they are removed once it is saved.
    $other_reads = $edited_literals;
    $other_reads['heading']['adapterInputs']['value'] = $other_field;
    $other_reads['subheading']['adapterInputs']['then']['adapterInputs']['text_1'] = $other_field;
    $tree = $template->get('component_tree');
    $tree[$uuid]['inputs'] = $other_reads;
    $template->set('component_tree', \array_values($tree));
    $this->assertEntityIsValid($template);
    $translated_inputs = $template->getTranslatedComponentTree('fr')->getValue()[0]['inputs'];
    self::assertSame('Another one', $translated_inputs['heading']['adapterInputs']['output_1']['value']);
    self::assertSame('Keep reading', $translated_inputs['heading']['adapterInputs']['default']['value']);
    self::assertSame('{1} for free', $translated_inputs['subheading']['adapterInputs']['then']['adapterInputs']['pattern']['value']);
    $template->save();
    self::assertSame([], $language_manager->getLanguageConfigOverride('fr', $config_name)->get());
  }

  /**
   * A text in each plural form is translated in the forms of each language.
   *
   * The template is written in English, with two forms. Polish has three: the
   * config translation form offers three text fields, and a page in Polish
   * picks the form by the plural formula of Polish. The separators of a
   * number are not translated: they follow the language of the page.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$pluralForms
   * @see \Drupal\canvas\Plugin\Adapter\PluralAdapter
   * @see \Drupal\canvas\ConfigTranslation\CanvasAdaptedPropSourceFormElement
   */
  public function testPluralFormsTranslation(): void {
    $this->enableModules(['language', 'locale', 'config_translation']);
    ConfigurableLanguage::createFromLangcode('pl')->save();
    // Polish: 1; 2-4, 22-24 …; 0, 5-21, 25-31 ….
    $polish = ['default' => 2];
    foreach (\range(0, 199) as $n) {
      $polish[$n] = $n === 1 ? 0 : ($n % 10 >= 2 && $n % 10 <= 4 && ($n % 100 < 10 || $n % 100 >= 20) ? 1 : 2);
    }
    $plural_formula = $this->container->get(PluralFormulaInterface::class);
    \assert($plural_formula instanceof PluralFormulaInterface);
    $plural_formula->setPluralFormula('pl', 3, $polish);
    $language_manager = $this->container->get(LanguageManagerInterface::class);
    \assert($language_manager instanceof ConfigurableLanguageManagerInterface);

    $uuid = 'e1f6fbca-e331-4506-9dba-5734194c1e59';
    $my_hero = Component::load('sdc.canvas_test_sdc.my-hero');
    \assert($my_hero instanceof Component);
    $template = ContentTemplate::create([
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $uuid,
          'component_id' => 'sdc.canvas_test_sdc.my-hero',
          'component_version' => $my_hero->getActiveVersion(),
          'inputs' => [
            'heading' => [
              'sourceType' => 'adapter:plural',
              'adapterInputs' => [
                'count' => ['sourceType' => 'static:field_item:integer', 'value' => 5, 'expression' => 'ℹ︎integer␟value'],
                'forms' => ['sourceType' => 'static:field_item:string', 'value' => "@count article\x03@count articles", 'expression' => 'ℹ︎string␟value'],
              ],
            ],
            'subheading' => [
              'sourceType' => 'adapter:format_number',
              'adapterInputs' => [
                'number' => ['sourceType' => 'static:field_item:float', 'value' => 1234.5, 'expression' => 'ℹ︎float␟value'],
                'prefix' => ['sourceType' => 'static:field_item:string', 'value' => '€', 'expression' => 'ℹ︎string␟value'],
              ],
            ],
            'cta1' => 'Read more',
            'cta1href' => [
              'sourceType' => 'adapter:build_url',
              'adapterInputs' => [
                'value' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:article␝title␞␟value'],
                'prefix' => ['sourceType' => 'static:field_item:string', 'value' => '/search?q=', 'expression' => 'ℹ︎string␟value'],
              ],
            ],
          ],
        ],
      ],
      'status' => TRUE,
    ]);
    $this->assertEntityIsValid($template);
    $template->save();
    $config_name = $template->getConfigDependencyName();

    // The forms are one translatable string, like core's plural labels. The
    // separators of the number are not translatable, its prefix is.
    $typed_config = $this->container->get(TypedConfigManagerInterface::class);
    \assert($typed_config instanceof TypedConfigManagerInterface);
    $inputs_element = $typed_config->get($config_name)->get("component_tree.$uuid.inputs");
    \assert($inputs_element instanceof ComponentInputsMapping);
    $forms_element = $inputs_element->get('heading')->get('adapterInputs')->get('forms')->get('value');
    self::assertSame('plural_label', $forms_element->getDataDefinition()->getDataType());
    self::assertTrue($forms_element->getDataDefinition()['translatable']);
    self::assertSame('Text (Singular or plural)', (string) $forms_element->getDataDefinition()->getLabel());
    self::assertSame('Prefix (Format number)', (string) $inputs_element->get('subheading')->get('adapterInputs')->get('prefix')->get('value')->getDataDefinition()->getLabel());

    // TMGMT extracts the forms as one text, as it does core's plural labels.
    $extractor = $this->container->get(ComponentInputsTranslatablesExtractor::class);
    \assert($extractor instanceof ComponentInputsTranslatablesExtractor);
    $extracted = $extractor->extractTranslatables($inputs_element, $template->get('component_tree')[$uuid]['inputs'], "component_tree.$uuid.inputs");
    self::assertSame("@count article\x03@count articles", $extracted['heading']['adapterInputs']['forms']['value']['#text']);

    // The config translation form shows the two forms of English, and a text
    // field for each of the three forms of Polish.
    $form_element = ConfigTranslationFormBase::createFormElement($inputs_element);
    \assert($form_element !== NULL);
    $en = $language_manager->getLanguage('en');
    $pl = $language_manager->getLanguage('pl');
    \assert($en !== NULL && $pl !== NULL);
    $raw_inputs = $template->get('component_tree')[$uuid]['inputs'];
    $parents = ['config_names', $config_name, 'component_tree', $uuid, 'inputs'];
    $build = $form_element->getTranslationBuild($en, $pl, $raw_inputs, $raw_inputs, $parents, "component_tree.$uuid.inputs");
    $forms_build = $build['heading']['adapterInputs.forms.value'];
    self::assertSame(['Singular form', 'First plural form'], \array_map(static fn (int $i): string => (string) $forms_build['source'][$i]['#title'], Element::children($forms_build['source'])));
    self::assertSame(['Singular form', 'First plural form', '2. plural form'], \array_map(static fn (int $i): string => (string) $forms_build['translation'][$i]['#title'], Element::children($forms_build['translation'])));
    self::assertSame('textfield', $forms_build['translation'][2]['#type']);

    // Every form needs a text. No text at all is no translation.
    $element = $build['heading'] + ['#parents' => ['translation', ...$parents, 'heading']];
    $forms_parents = ['translation', ...$parents, 'heading', 'adapterInputs', 'forms', 'value'];
    $validate = function (array $forms) use ($element, $forms_parents): array {
      $form_state = new FormState();
      $form_state->setValue($forms_parents, $forms);
      CanvasAdaptedPropSourceFormElement::validateTranslatedLiterals($element, $form_state);
      return \array_values(\array_map('strval', $form_state->getErrors()));
    };
    self::assertSame(['The translation of <em class="placeholder">Heading (Singular or plural)</em> is not valid: The `forms` input of the `plural` adapter has an empty plural form.'], $validate(['@count artykuł', '', '@count artykułów']));
    self::assertSame([], $validate(['@count artykuł', '@count artykuły', '@count artykułów']));
    self::assertSame([], $validate(['', '', '']));

    // The three forms are stored as one text.
    $pl_values = $template->toArray();
    $forms_path = ['component_tree', $uuid, 'inputs', 'heading', 'adapterInputs', 'forms', 'value'];
    NestedArray::setValue($pl_values, $forms_path, ['@count artykuł', '@count artykuły', '@count artykułów']);
    $this->saveConfigEntityTranslation($template, 'pl', $pl_values);
    $translated_forms = ['component_tree' => [$uuid => ['inputs' => ['heading' => ['adapterInputs' => ['forms' => ['value' => "@count artykuł\x03@count artykuły\x03@count artykułów"]]]]]]];
    self::assertSame($translated_forms, $language_manager->getLanguageConfigOverride('pl', $config_name)->get());
    // TMGMT submits the forms as one text, and saves without validating: a
    // text with an empty form is not stored.
    NestedArray::setValue($pl_values, $forms_path, "@count artykuł\x03\x03@count artykułów");
    $this->saveConfigEntityTranslation($template, 'pl', $pl_values);
    self::assertNull($language_manager->getLanguageConfigOverride('pl', $config_name)->get("component_tree.$uuid.inputs.heading"));
    NestedArray::setValue($pl_values, $forms_path, "@count artykuł\x03@count artykuły\x03@count artykułów");
    $this->saveConfigEntityTranslation($template, 'pl', $pl_values);
    self::assertSame($translated_forms, $language_manager->getLanguageConfigOverride('pl', $config_name)->get());

    // A page in Polish picks the form by the plural formula of Polish, and
    // formats the number with the separators of Polish.
    $render = function (string $langcode) use ($language_manager): string {
      $language = $language_manager->getLanguage($langcode);
      \assert($language !== NULL);
      $language_default = $this->container->get(LanguageDefault::class);
      \assert($language_default instanceof LanguageDefault);
      $language_default->set($language);
      $language_manager->reset();
      $language_manager->setConfigOverrideLanguage($language);
      $entity_type_manager = $this->container->get(EntityTypeManagerInterface::class);
      $this->container->get(ConfigFactoryInterface::class)->reset();
      $entity_type_manager->getStorage(ContentTemplate::ENTITY_TYPE_ID)->resetCache();
      $this->container->get('cache.render')->deleteAll();
      $nodes = $entity_type_manager->getStorage('node')->loadByProperties(['title' => 'Counted']);
      $build = $entity_type_manager->getViewBuilder('node')->view(\reset($nodes), 'full');
      return $this->crawlerForRenderArray($build)->html();
    };
    $this->createNode(['type' => 'article', 'title' => 'Counted', 'uid' => 1]);
    $html = $render('en');
    self::assertStringContainsString('5 articles', $html);
    self::assertStringContainsString('€1,234.5', $html);
    $html = $render('pl');
    self::assertStringContainsString('5 artykułów', $html);
    self::assertStringContainsString(\class_exists(\NumberFormatter::class) ? "€1\u{00A0}234,5" : '€1,234.5', $html);
  }

}
