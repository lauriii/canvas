<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\PropSource;

use Drupal\canvas\Element\RenderSafeComponentContainer;
use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Component\Serialization\Json;
use Drupal\Component\Utility\Xss;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\datetime\Plugin\Field\FieldType\DateTimeItem;
use Drupal\node\Entity\NodeType;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

#[CoversClass(AdaptedPropSource::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[Group('canvas_data_model__prop_expressions')]
#[RunTestsInSeparateProcesses]
class AdaptedPropSourceTest extends PropSourceTestBase {

  public function test(): void {
    // 2. user created access

    // 1. daterange
    // A simple static example.
    $simple_static_example = AdaptedPropSource::parse([
      'sourceType' => 'adapter:day_count',
      'adapterInputs' => [
        'oldest' => [
          'sourceType' => 'static:field_item:daterange',
          'value' => [
            'value' => '2020-04-16',
            'end_value' => '2024-11-04',
          ],
          'expression' => 'ℹ︎daterange␟value',
        ],
        'newest' => [
          'sourceType' => 'static:field_item:daterange',
          'value' => [
            'value' => '2020-04-16',
            'end_value' => '2024-11-04',
          ],
          'expression' => 'ℹ︎daterange␟end_value',
        ],
      ],
    ]);
    // First, get the string representation and parse it back, to prove
    // serialization and deserialization works.
    $json_representation = (string) $simple_static_example;
    $this->assertSame('{"sourceType":"adapter:day_count","adapterInputs":{"oldest":{"sourceType":"static:field_item:daterange","value":{"value":"2020-04-16","end_value":"2024-11-04"},"expression":"ℹ︎daterange␟value"},"newest":{"sourceType":"static:field_item:daterange","value":{"value":"2020-04-16","end_value":"2024-11-04"},"expression":"ℹ︎daterange␟end_value"}}}', $json_representation);
    $simple_static_example = PropSource::parse(json_decode($json_representation, TRUE));
    $this->assertInstanceOf(AdaptedPropSource::class, $simple_static_example);
    // The contained information read back out.
    $this->assertSame('adapter:day_count', $simple_static_example->getSourceType());
    // Test the functionality of a EntityFieldPropSource:
    // - evaluate it to populate an SDC prop
    $user = User::create(['name' => 'John Doe', 'created' => 694695600, 'access' => 1720602713]);
    // TRICKY: entities must be saved for them to have cache tags.
    $user->save();
    self::assertEquals(
      new EvaluationResult(
        1663,
        (new CacheableMetadata())->setCacheTags(['user:1']),
      ),
      $simple_static_example->evaluate($user, is_required: TRUE),
    );
    self::assertSame([
      'module' => [
        'canvas',
        'datetime_range',
        'datetime_range',
      ],
    ], $simple_static_example->calculateDependencies());

    // A simple entity field example.
    $simple_entity_field_example = AdaptedPropSource::parse([
      'sourceType' => 'adapter:day_count',
      'adapterInputs' => [
        'oldest' => [
          'sourceType' => 'adapter:unix_to_date',
          'adapterInputs' => [
            'unix' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝created␞␟value',
            ],
          ],
        ],
        'newest' => [
          'sourceType' => 'adapter:unix_to_date',
          'adapterInputs' => [
            'unix' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝access␞␟value',
            ],
          ],
        ],
      ],
    ]);
    // First, get the string representation and parse it back, to prove
    // serialization and deserialization works.
    $json_representation = (string) $simple_entity_field_example;
    $this->assertSame('{"sourceType":"adapter:day_count","adapterInputs":{"oldest":{"sourceType":"adapter:unix_to_date","adapterInputs":{"unix":{"sourceType":"entity-field","expression":"ℹ︎␜entity:user␝created␞␟value"}}},"newest":{"sourceType":"adapter:unix_to_date","adapterInputs":{"unix":{"sourceType":"entity-field","expression":"ℹ︎␜entity:user␝access␞␟value"}}}}}', $json_representation);
    $simple_entity_field_example = PropSource::parse(json_decode($json_representation, TRUE));
    $this->assertInstanceOf(AdaptedPropSource::class, $simple_entity_field_example);
    // The contained information read back out.
    $this->assertSame('adapter:day_count', $simple_entity_field_example->getSourceType());
    // Test the functionality of a EntityFieldPropSource:
    // - evaluate it to populate an SDC prop
    $this->setUpCurrentUser(permissions: ['access user profiles', 'administer users']);
    self::assertEquals(
      new EvaluationResult(
        11874,
        (new CacheableMetadata())
          ->setCacheTags(['user:1'])
          ->setCacheContexts(['user.permissions'])),
      $simple_entity_field_example->evaluate($user, is_required: TRUE)
    );
    self::assertSame([
      'module' => [
        'canvas',
        'canvas',
        'user',
        'canvas',
        'user',
      ],
    ], $simple_entity_field_example->calculateDependencies($user));

    // A complex example.
    $complex_example = AdaptedPropSource::parse([
      'sourceType' => 'adapter:day_count',
      'adapterInputs' => [
        'oldest' => [
          'sourceType' => 'static:field_item:datetime',
          'sourceTypeSettings' => [
            'storage' => [
              'datetime_type' => DateTimeItem::DATETIME_TYPE_DATE,
            ],
          ],
          'value' => '2020-04-16',
          'expression' => 'ℹ︎datetime␟value',
        ],
        'newest' => [
          'sourceType' => 'adapter:unix_to_date',
          'adapterInputs' => [
            'unix' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝access␞␟value',
            ],
          ],
        ],
      ],
    ]);
    // First, get the string representation and parse it back, to prove
    // serialization and deserialization works.
    $json_representation = (string) $complex_example;
    $this->assertSame('{"sourceType":"adapter:day_count","adapterInputs":{"oldest":{"sourceType":"static:field_item:datetime","value":"2020-04-16","expression":"ℹ︎datetime␟value","sourceTypeSettings":{"storage":{"datetime_type":"date"}}},"newest":{"sourceType":"adapter:unix_to_date","adapterInputs":{"unix":{"sourceType":"entity-field","expression":"ℹ︎␜entity:user␝access␞␟value"}}}}}', $json_representation);
    $complex_example = PropSource::parse(json_decode($json_representation, TRUE));
    $this->assertInstanceOf(AdaptedPropSource::class, $complex_example);
    // The contained information read back out.
    $this->assertSame('adapter:day_count', $complex_example->getSourceType());
    // Test the functionality of a EntityFieldPropSource:
    // - evaluate it to populate an SDC prop
    self::assertEquals(
      new EvaluationResult(
        1546,
        (new CacheableMetadata())
          ->setCacheTags(['user:1'])
          ->setCacheContexts(['user.permissions']),
      ),
      $complex_example->evaluate($user, is_required: TRUE)
    );
    self::assertSame([
      'module' => [
        'canvas',
        'datetime',
        'canvas',
        'user',
      ],
    ], $complex_example->calculateDependencies($user));

    // Since #3548749, multi-property fields with only a single stored property
    // are serialized differently. Test backward compatibility with the old
    // format.
    $array_representation_prior_to_3548749 = [
      'sourceType' => 'adapter:day_count',
      'adapterInputs' => [
        'oldest' => [
          'sourceType' => 'static:field_item:datetime',
          'value' => [
            'value' => '2020-04-16',
          ],
          'expression' => 'ℹ︎datetime␟value',
          'sourceTypeSettings' => [
            'storage' => [
              'datetime_type' => DateTimeItem::DATETIME_TYPE_DATE,
            ],
          ],
        ],
        'newest' => [
          'sourceType' => 'adapter:unix_to_date',
          'adapterInputs' => [
            'unix' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝access␞␟value',
            ],
          ],
        ],
      ],
    ];
    $complex_example_bc = PropSource::parse($array_representation_prior_to_3548749);
    // Original state: the value is an array, which explicitly lists the main
    // property (also "value") as the sole key-value pair.
    // @phpstan-ignore staticMethod.alreadyNarrowedType
    self::assertSame(['value' => '2020-04-16'], $array_representation_prior_to_3548749['adapterInputs']['oldest']['value']);
    $this->assertInstanceOf(AdaptedPropSource::class, $complex_example_bc);
    // The contained information read back out.
    $this->assertSame('adapter:day_count', $complex_example_bc->getSourceType());
    // Test the functionality of a EntityFieldPropSource:
    // - evaluate it to populate an SDC prop
    self::assertEquals(
      new EvaluationResult(
        1546,
        (new CacheableMetadata())
          ->setCacheTags(['user:1'])
          ->setCacheContexts(['user.permissions']),
      ),
      $complex_example_bc->evaluate($user, is_required: TRUE)
    );
    self::assertSame([
      'module' => [
        'canvas',
        'datetime',
        'canvas',
        'user',
      ],
    ], $complex_example_bc->calculateDependencies($user));
    // Updated state: the value is no longer an array, but a single value: the
    // value of the main property.
    // This proves that editing a StaticPropSource automatically updates it.
    self::assertSame('2020-04-16', $complex_example_bc->toArray()['adapterInputs']['oldest']['value']);
  }

  /**
   * A structurally invalid adapted prop source is rejected when parsed.
   *
   * Once the adapter is known, the error says which transform of the tree
   * failed, and which input.
   *
   * @param array{sourceType: string, adapterInputs: mixed} $source
   * @param string $expected_message
   *   The start of the expected message.
   * @param list<string>|null $expected_location
   *   The expected location of the error of a transform, or NULL when the
   *   error is not one.
   */
  #[DataProvider('providerMalformed')]
  public function testParseRejectsMalformedStructure(array $source, string $expected_message, ?array $expected_location = NULL): void {
    try {
      PropSource::parse($source);
      $this->fail('Not rejected.');
    }
    catch (\LogicException $e) {
      $this->assertStringStartsWith($expected_message, $e->getMessage());
      $this->assertSame($expected_location, $e instanceof AdapterInputException ? $e->getLocation() : NULL);
    }
  }

  public static function providerMalformed(): \Generator {
    $date = [
      'sourceType' => 'static:field_item:daterange',
      'value' => ['value' => '2020-04-16', 'end_value' => '2024-11-04'],
      'expression' => 'ℹ︎daterange␟value',
    ];
    yield 'unknown adapter' => [
      ['sourceType' => 'adapter:nonexistent', 'adapterInputs' => []],
      'The `nonexistent` adapter does not exist.',
    ];
    yield 'adapter inputs are not a mapping' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => 'oldest'],
      'The adapter inputs must be a mapping of input names to prop sources.',
    ];
    yield 'unknown input name' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => ['oldest' => $date, 'middle' => $date]],
      'The `day_count` adapter does not have the input(s) `middle`.',
      ['day_count', 'middle'],
    ];
    yield 'missing required input' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => ['newest' => $date]],
      'The `day_count` adapter requires the `oldest` input to be configured.',
      ['day_count', 'oldest'],
    ];
    yield 'input is not a prop source' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => ['oldest' => '2020-04-16', 'newest' => $date]],
      'The `oldest` input of the `day_count` adapter must be a prop source.',
      ['day_count', 'oldest'],
    ];
    yield 'input of an unknown prop source type' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => ['oldest' => ['sourceType' => 'bogus'], 'newest' => $date]],
      'The `oldest` input of the `day_count` adapter is not a valid prop source: Unknown source type.',
      ['day_count', 'oldest'],
    ];
    // A variable number of inputs is a set of numbered pairs: a rule across
    // inputs is the adapter's own.
    // @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::validateConfiguredInputs()
    $text = fn (string $value): array => ['sourceType' => 'static:field_item:string', 'value' => $value, 'expression' => 'ℹ︎string␟value'];
    yield 'mapping without a case' => [
      ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $text('a'), 'default' => $text('z')]],
      'The `mapping` adapter requires at least one case with its output (`case_1` and `output_1`) to be configured.',
      ['mapping'],
    ];
    yield 'mapping case without its output' => [
      ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $text('a'), 'case_1' => $text('a'), 'output_1' => $text('A'), 'case_2' => $text('b')]],
      'The `case_2` input of the `mapping` adapter requires the `output_2` input to be configured.',
      ['mapping', 'case_2'],
    ];
    yield 'mapping output without its case' => [
      ['sourceType' => 'adapter:mapping', 'adapterInputs' => ['value' => $text('a'), 'case_1' => $text('a'), 'output_1' => $text('A'), 'output_2' => $text('B')]],
      'The `output_2` input of the `mapping` adapter requires the `case_2` input to be configured.',
      ['mapping', 'output_2'],
    ];
    yield 'combine pattern that references a slot without an input' => [
      ['sourceType' => 'adapter:combine', 'adapterInputs' => ['text_1' => $text('a'), 'pattern' => $text('{1} {2}')]],
      'The `pattern` input of the `combine` adapter references `{2}`, which requires the `text_2` input to be configured.',
      ['combine', 'pattern'],
    ];
    yield 'combine text input that the pattern does not reference' => [
      ['sourceType' => 'adapter:combine', 'adapterInputs' => ['text_1' => $text('a'), 'text_2' => $text('b'), 'pattern' => $text('{1}')]],
      'The `text_2` input of the `combine` adapter requires the `pattern` input to reference it as `{2}`.',
      ['combine', 'text_2'],
    ];
    yield 'combine pattern with a brace that is not doubled' => [
      ['sourceType' => 'adapter:combine', 'adapterInputs' => ['text_1' => $text('a'), 'pattern' => $text('{1} {b}')]],
      'The `pattern` input of the `combine` adapter does not accept its configured value: a `{` must be part of a placeholder (`{1}` to `{10}`) or doubled (`{{`, `}}`).',
      ['combine', 'pattern'],
    ];
    // The error of a nested transform starts with the path to it, outermost
    // first.
    yield 'malformed nested adapted prop source' => [
      ['sourceType' => 'adapter:day_count', 'adapterInputs' => ['oldest' => ['sourceType' => 'adapter:unix_to_date', 'adapterInputs' => []], 'newest' => $date]],
      'day_count > oldest > unix_to_date: The `unix_to_date` adapter requires the `unix` input to be configured.',
      ['day_count', 'oldest', 'unix_to_date', 'unix'],
    ];
    $integer = fn (int $value): array => ['sourceType' => 'static:field_item:integer', 'value' => $value, 'expression' => 'ℹ︎integer␟value'];
    $too_many_decimals = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $integer(3), 'decimals' => $integer(9)]];
    yield 'a step of a chain' => [
      ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $too_many_decimals, 'default' => $text('z')]],
      'fallback > value > format_number: The `decimals` input of the `format_number` adapter does not accept its configured value: ',
      ['fallback', 'value', 'format_number', 'decimals'],
    ];
    yield 'a step of a chain in a branch' => [
      ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $text('a'), 'default' => ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $too_many_decimals, 'default' => $text('z')]]]],
      'fallback > default > fallback > value > format_number: The `decimals` input',
      ['fallback', 'default', 'fallback', 'value', 'format_number', 'decimals'],
    ];
    yield 'a transform pill of a Compose text' => [
      ['sourceType' => 'adapter:combine', 'adapterInputs' => ['pattern' => $text('{1} items'), 'text_1' => $too_many_decimals]],
      'combine > text_1 > format_number: The `decimals` input',
      ['combine', 'text_1', 'format_number', 'decimals'],
    ];
    yield 'an input of a nested transform that is not a valid prop source' => [
      ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => ['sourceType' => 'bogus']]], 'default' => $text('z')]],
      'fallback > value > format_number: The `number` input of the `format_number` adapter is not a valid prop source: Unknown source type.',
      ['fallback', 'value', 'format_number', 'number'],
    ];
  }

  /**
   * An error while evaluating says which transform of the tree failed.
   *
   * The path is prefixed while the error passes through each transform that
   * holds the failing one, also in a branch and in a transform pill of a
   * Compose text. The log of a component that fails to render says it too.
   */
  public function testEvaluationErrorPath(): void {
    $text = fn (string $value): array => ['sourceType' => 'static:field_item:string', 'value' => $value, 'expression' => 'ℹ︎string␟value'];
    // Text is not a number. Only evaluation finds out: a field could hold
    // the text.
    $not_a_number = ['sourceType' => 'adapter:format_number', 'adapterInputs' => ['number' => $text('many')]];
    $cases = [
      'the transform itself' => [$not_a_number, ['format_number', 'number']],
      'a step of a chain' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $not_a_number, 'default' => $text('z')]],
        ['fallback', 'value', 'format_number', 'number'],
      ],
      'a selected branch' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $text(''), 'default' => $not_a_number]],
        ['fallback', 'default', 'format_number', 'number'],
      ],
      'a transform pill of a Compose text' => [
        ['sourceType' => 'adapter:combine', 'adapterInputs' => ['pattern' => $text('{1} items, {2}'), 'text_1' => $text('Some'), 'text_2' => $not_a_number]],
        ['combine', 'text_2', 'format_number', 'number'],
      ],
      'a transform pill in a step of a chain' => [
        ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => ['sourceType' => 'adapter:combine', 'adapterInputs' => ['pattern' => $text('{1} items'), 'text_1' => $not_a_number]], 'default' => $text('z')]],
        ['fallback', 'value', 'combine', 'text_1', 'format_number', 'number'],
      ],
    ];
    foreach ($cases as $case => [$source, $expected_location]) {
      try {
        PropSource::parse($source)->evaluate(NULL, is_required: FALSE);
        $this->fail("Not rejected: $case");
      }
      catch (AdapterInputException $e) {
        $this->assertSame($expected_location, $e->getLocation(), $case);
        $this->assertSame('The `number` input must be a number.', $e->getReason(), $case);
        $path = \implode(' > ', \array_slice($expected_location, 0, -1));
        $this->assertSame($path === 'format_number' ? $e->getReason() : "$path: {$e->getReason()}", $e->getMessage(), $case);
      }
    }

    // A component that fails to render logs the path, also when the error of
    // the transform caused another exception.
    \assert(isset($e));
    $this->config('system.logging')->set('error_level', ERROR_REPORTING_DISPLAY_VERBOSE)->save();
    $build = RenderSafeComponentContainer::handleComponentException(new \RuntimeException('Rendering failed.', previous: $e), 'test', FALSE, 'some-uuid', new CacheableMetadata());
    $this->assertStringContainsString(Xss::filterAdmin('Rendering failed. (transform: fallback > value > combine > text_1 > format_number > number)'), (string) $build['#markup']);
  }

  /**
   * The chain link rule, by the cases that the editor is tested with too.
   *
   * @see tests/fixtures/prop-adapters/chain-link.json
   * @see ui/tests/vitest/unit/adapters/chain.test.ts
   */
  public function testChainLinkRule(): void {
    $fixture = Json::decode((string) \file_get_contents(\dirname(__DIR__, 3) . '/fixtures/prop-adapters/chain-link.json'));
    // The editor reads the cases with these declarations of the adapters:
    // they are the ones of the plugins.
    $adapter_manager = $this->container->get(AdapterManager::class);
    foreach ($fixture['adapters'] as $adapter_id => $expected) {
      $definition = $adapter_manager->getDefinition($adapter_id);
      $inputs = [];
      foreach ($definition['inputs'] as $input_name => $input) {
        \assert($input instanceof AdapterInput);
        $inputs[] = ['name' => $input_name] + \array_filter(['required' => $input->required, 'mirrorsOutput' => $input->mirrorsOutput]);
      }
      $this->assertSame($expected, ['editor' => $definition['editor'] ?? NULL, 'inputs' => $inputs], $adapter_id);
    }
    foreach ($fixture['cases'] as ['label' => $label, 'source' => $source, 'steps' => $expected_steps]) {
      $steps = [];
      $current = PropSource::parse($source);
      while ($current instanceof AdaptedPropSource) {
        $chain_input = $current->getChainLinkInputName();
        \array_unshift($steps, ['adapter' => $current->asChoice(), 'chainInput' => $chain_input]);
        $current = $chain_input === NULL ? NULL : $current->getInputPropSource($chain_input);
      }
      $this->assertSame($expected_steps, $steps, $label);
    }
  }

  /**
   * The badge of a linked prop names the parts of its source.
   *
   * @see \Drupal\canvas\Element\LinkedProp
   */
  public function testDescribe(): void {
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    $article = EntityDataDefinition::createFromDataType('entity:node:article');
    $text = fn (string $value): array => ['sourceType' => 'static:field_item:string', 'value' => $value, 'expression' => 'ℹ︎string␟value'];
    $title = ['sourceType' => 'entity-field', 'expression' => 'ℹ︎␜entity:node:article␝title␞␟value'];
    $created = ['sourceType' => 'entity-field', 'expression' => 'ℹ︎␜entity:node:article␝created␞␟value'];

    // A condition without branches is described by its operator.
    $is_set = ['sourceType' => 'adapter:is_set', 'adapterInputs' => ['value' => $title]];
    $source = PropSource::parse($is_set);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame('Is set / not set: Title', (string) $source->label($article));
    $this->assertSame([
      'transforms' => [['id' => 'is_set', 'label' => 'Is set / not set', 'hint' => 'Is set', 'path' => []]],
      'field' => ['label' => 'Title', 'source' => $title, 'path' => ['value']],
    ], $source->describe($article));
    foreach ([TRUE => 'Is not set', FALSE => 'Is set'] as $negate => $hint) {
      $is_set['adapterInputs']['negate'] = ['sourceType' => 'static:field_item:boolean', 'value' => (bool) $negate, 'expression' => 'ℹ︎boolean␟value'];
      $source = PropSource::parse($is_set);
      \assert($source instanceof AdaptedPropSource);
      $this->assertSame($hint, $source->describe($article)['transforms'][0]['hint']);
    }

    // A chain, stored in another order than the adapters declare their
    // inputs: the label and the description follow the declarations.
    $source = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => [
        'default' => $text('Not yet'),
        'value' => [
          'sourceType' => 'adapter:format_date',
          'adapterInputs' => ['format' => $text('medium'), 'date' => $created],
        ],
      ],
    ]);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame('Fallback: Date conversion: Authored on', (string) $source->label($article));
    $this->assertSame([
      'transforms' => [
        ['id' => 'fallback', 'label' => 'Fallback', 'hint' => NULL, 'path' => []],
        ['id' => 'format_date', 'label' => 'Date conversion', 'hint' => NULL, 'path' => ['value']],
      ],
      'field' => ['label' => 'Authored on', 'source' => $created, 'path' => ['value', 'date']],
    ], $source->describe($article));

    // A field in a branch that is stored before the primary input is not
    // the field that the transform reads.
    $source = PropSource::parse([
      'sourceType' => 'adapter:equals',
      'adapterInputs' => ['then' => $created, 'value' => $title, 'comparison' => $text('News')],
    ]);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame('Equals: Title', (string) $source->label($article));
    $this->assertSame(['value'], $source->describe($article)['field']['path'] ?? NULL);

    // A transform of literals only reads no field.
    $source = PropSource::parse([
      'sourceType' => 'adapter:combine',
      'adapterInputs' => ['pattern' => $text('{1}'), 'text_1' => $text('Hello')],
    ]);
    \assert($source instanceof AdaptedPropSource);
    $this->assertSame('Compose text', (string) $source->label($article));
    $this->assertSame([
      'transforms' => [['id' => 'combine', 'label' => 'Compose text', 'hint' => NULL, 'path' => []]],
      'field' => NULL,
    ], $source->describe($article));
  }

}
