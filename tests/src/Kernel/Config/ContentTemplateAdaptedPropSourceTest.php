<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\Config;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Core\Config\StorageCacheInterface;
use Drupal\Core\Datetime\DateFormatterInterface;
use Drupal\Core\Datetime\Entity\DateFormat;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\node\NodeInterface;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\canvas\Traits\CrawlerTrait;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\node\Traits\ContentTypeCreationTrait;
use Drupal\Tests\node\Traits\NodeCreationTrait;
use Drupal\Tests\user\Traits\UserCreationTrait;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use Symfony\Component\Validator\ConstraintViolationInterface;

/**
 * Tests content templates whose component trees contain adapted prop sources.
 *
 * Covers, end to end: write-time validation of nested AdaptedPropSources in
 * config-owned component trees (valid ones are accepted, malformed ones are
 * reported as validation errors), rendering through the regular view builder,
 * config export/import fidelity (identical rendering after a round trip
 * through raw config data), and the config dependencies of literal adapter
 * inputs.
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
final class ContentTemplateAdaptedPropSourceTest extends CanvasKernelTestBase {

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
            // by an entity field input and static literal inputs.
            'heading' => [
              'sourceType' => 'adapter:equals',
              'adapterInputs' => [
                'value' => $title_field,
                'comparison' => $static_string('A gratis article'),
                'then' => $static_string('FREE!'),
                'else' => $title_field,
              ],
            ],
            // A chained adapted prop source: created (UNIX timestamp) → date
            // string → relative phrase.
            'subheading' => [
              'sourceType' => 'adapter:format_date',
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
                'format' => $static_string('relative'),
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
            // TRICKY: `absolute` must be explicit: validation requires inputs
            // in their canonical (optimized) serialization.
            'cta1href' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
        ],
      ],
      'status' => TRUE,
    ]);
    // Write-time validation accepts nested adapted prop sources.
    $this->assertEntityIsValid($template);
    $template->save();
    // The date format named by a literal adapter input is a dependency.
    self::assertContains('core.date_format.canvas_test_format', $template->getDependencies()['config']);

    $node = $this->createNode([
      'type' => 'article',
      'title' => 'A gratis article',
      // TRICKY: noon, two days before the current day. `unix_to_date`
      // outputs the date in UTC, and the relative format counts a date in
      // days from the current day in the current time zone. Noon falls on
      // the same day in both, at any time this test runs.
      'created' => (new \DateTimeImmutable('today noon'))->getTimestamp() - 2 * 86400,
      'uid' => 1,
    ]);
    \assert($node instanceof NodeInterface);

    $render_template = function (NodeInterface $node): string {
      $view_builder = $this->container->get(EntityTypeManagerInterface::class)->getViewBuilder('node');
      $build = $view_builder->view($node, 'full');
      return $this->crawlerForRenderArray($build)->html();
    };

    $html = $render_template($node);
    // The Equals adapter matched: "FREE!" is displayed instead of the title.
    self::assertStringContainsString('FREE!', $html);
    // The chained Date conversion adapter produced a relative phrase.
    self::assertStringContainsString('2 days ago', $html);
    // The Date conversion adapter used the custom date format.
    self::assertStringContainsString($this->container->get(DateFormatterInterface::class)->format($node->getCreatedTime(), 'canvas_test_format'), $html);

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
  }

}
