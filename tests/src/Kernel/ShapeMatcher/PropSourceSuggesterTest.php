<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ShapeMatcher;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropShape\PropShapeRepositoryInterface;
use Drupal\canvas\PropSource\EntityFieldPropSource;
use Drupal\canvas\PropSource\HostEntityPropSource;
use Drupal\canvas\PropSource\HostEntityUrlPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\ShapeMatcher\PropSourceSuggester;
use Drupal\content_translation\BundleTranslationSettingsInterface;
use Drupal\Core\Entity\EntityFieldManagerInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\Plugin\Component;
use Drupal\Core\Theme\Component\ComponentMetadata;
use Drupal\Core\Theme\ComponentPluginManager;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\link\LinkItemInterface;
use Drupal\link\LinkTitleVisibility;
use Drupal\node\Entity\NodeType;
use Drupal\taxonomy\Entity\Vocabulary;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\field\Traits\EntityReferenceFieldCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Prop Source Suggester.
 *
 * @phpstan-import-type HostEntityUrlPropSourceArray from \Drupal\canvas\PropSource\PropSourceBase
 * @phpstan-import-type HostEntityPropSourceArray from \Drupal\canvas\PropSource\PropSourceBase
 */
#[CoversClass(PropSourceSuggester::class)]
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_shape_matching')]
class PropSourceSuggesterTest extends CanvasKernelTestBase {

  use EntityReferenceFieldCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    // The module providing the sample SDC to test all JSON schema types.
    'sdc_test_all_props',
    // All other core modules providing field types (in addition to the ones
    // installed by CanvasKernelTestBase).
    'comment',
    'datetime_range',
    'telephone',
    // Adds `content_translation_source`/`content_translation_outdated` base
    // fields when a bundle is translatable, to assert they are never suggested.
    'content_translation',
    'language',
    // Create sample configurable fields on the `node` entity type.
    'node',
    'field',
    'taxonomy',
  ];

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('node');
    $this->installEntitySchema('user');
    $this->installEntitySchema('field_storage_config');
    $this->installEntitySchema('field_config');
    // Create a "Foo" node type.
    NodeType::create([
      'name' => 'Foo',
      'type' => 'foo',
    ])->save();
    // Create a "Silly image 🤡" field on the "Foo" node type.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'type' => 'image',
      // This is the default, but being explicit is helpful in tests.
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'label' => 'Silly image 🤡',
      'bundle' => 'foo',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_before_and_after',
      'type' => 'image',
      'cardinality' => 2,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_before_and_after',
      'bundle' => 'foo',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_screenshots',
      'type' => 'image',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_screenshots',
      'bundle' => 'foo',
    ])->save();
    // Create a "event duration" field on the "Foo" node type.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_event_duration',
      'type' => 'daterange',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_event_duration',
      'bundle' => 'foo',
      'required' => TRUE,
    ])->save();
    // Create a "wall of text" field on the "Foo" node type.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_wall_of_text',
      'type' => 'text_long',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_wall_of_text',
      'bundle' => 'foo',
      'required' => TRUE,
    ])->save();
    // Create a "check it out" field on the "Foo" node type.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_check_it_out',
      'type' => 'link',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_check_it_out',
      'label' => 'Check it out!',
      'bundle' => 'foo',
      'required' => TRUE,
      'settings' => [
        'title' => LinkTitleVisibility::Optional->value,
        'link_type' => LinkItemInterface::LINK_GENERIC,
      ],
    ])->save();
    $this->installEntitySchema('taxonomy_term');
    $this->createEntityReferenceField('node', 'foo', 'field_tags', 'Tags', 'taxonomy_term', cardinality: FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED);

    // Optional, single-cardinality user profile picture field.
    // @see core/profiles/standard/config/install/field.storage.user.user_picture.yml
    FieldStorageConfig::create([
      'entity_type' => 'user',
      'field_name' => 'user_picture',
      'type' => 'image',
      'translatable' => FALSE,
      'cardinality' => 1,
    ])->save();
    // @see core/profiles/standard/config/install/field.field.user.user.user_picture.yml
    FieldConfig::create([
      'label' => 'Picture',
      'description' => '',
      'field_name' => 'user_picture',
      'entity_type' => 'user',
      'bundle' => 'user',
      'required' => FALSE,
    ])->save();

    // Optional, multi-bundle reference field.
    Vocabulary::create(['name' => 'Vocab 1', 'vid' => 'vocab_1'])->save();
    Vocabulary::create(['name' => 'Vocab 2', 'vid' => 'vocab_2'])->save();
    FieldStorageConfig::create([
      'field_name' => 'some_text',
      'type' => 'text',
      'entity_type' => 'taxonomy_term',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'field_name' => 'some_text',
      'entity_type' => 'taxonomy_term',
      'bundle' => 'vocab_2',
      'label' => 'Some text field',
    ])->save();
    $this->createEntityReferenceField(
      'node',
      'foo',
      'primary_topic',
      'Primary topic',
      'taxonomy_term',
      'default',
      ['target_bundles' => ['vocab_1', 'vocab_2']],
      cardinality: 1,
    );
  }

  /**
   * Tests .
   *
   * @param array<string, array{'required': bool, 'entity-field': array<string, string>, 'adapter': array<string, string>, 'host-entity-url': array<string, HostEntityUrlPropSourceArray>, 'host-entity': array<string, HostEntityPropSourceArray>}> $expected
   */
  #[DataProvider('provider')]
  public function test(string $component_plugin_id, string $data_type_context, array $expected): void {
    $component = \Drupal::service(ComponentPluginManager::class)->find($component_plugin_id);
    \assert($component instanceof Component);
    $suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        $component_plugin_id,
        $component->metadata,
        EntityDataDefinition::createFromDataType($data_type_context),
      );

    // All expectations that are present must be correct.
    foreach (\array_keys($expected) as $prop_name) {
      // Adapter suggestions are client-ready representations; their structure
      // is asserted once below, and the expectations here compare plugin IDs.
      // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
      foreach ($suggestions[$prop_name][PropSource::Adapter->value] as $adapter_suggestion) {
        $this->assertSame(['id', 'label', 'adapter'], \array_keys($adapter_suggestion));
        $this->assertSame(['id', 'inputs'], \array_keys($adapter_suggestion['adapter']));
        foreach ($adapter_suggestion['adapter']['inputs'] as $input) {
          $this->assertSame(['name', 'required', 'mirrorsOutput', 'schema', 'candidates', 'requiredCandidatesOnly', 'static', 'staticTextProperty'], \array_keys($input));
          foreach ($input['candidates'] as $candidate) {
            $this->assertSame(['id', 'label', 'source', 'schema', 'required'], \array_slice(\array_keys($candidate), 0, 5));
          }
        }
      }
      $this->assertSame(
        $expected[$prop_name],
        [
          'required' => $suggestions[$prop_name]['required'],
          PropSource::EntityField->value => \array_map(fn (EntityFieldPropSource $s): array => $s->toArray(), $suggestions[$prop_name][PropSource::EntityField->value]),
          PropSource::Adapter->value => \array_map(fn (array $a): string => $a['adapter']['id'], $suggestions[$prop_name][PropSource::Adapter->value]),
          PropSource::HostEntityUrl->value => \array_map(fn (HostEntityUrlPropSource $s): array => $s->toArray(), $suggestions[$prop_name][PropSource::HostEntityUrl->value]),
          PropSource::HostEntity->value => \array_map(fn (HostEntityPropSource $s): array => $s->toArray(), $suggestions[$prop_name][PropSource::HostEntity->value]),
        ],
        "Unexpected prop source suggestion for $prop_name"
      );
    }

    // Finally, the set of expectations must be complete.
    $this->assertSame(\array_keys($expected), \array_keys($suggestions));
  }

  /**
   * Integer timestamp fields are offered for `format_date`'s `date` input.
   *
   * Datetime string fields match a date-shaped input slot directly; integer
   * timestamp fields (e.g. created/changed) are offered too, unconverted:
   * `format_date` accepts timestamps as-is, which keeps their time of day.
   * (The `unix_to_date` adapter outputs a date-only string.)
   *
   * Slots that mirror a `format: date` prop get them converted by
   * `unix_to_date`; slots that mirror a `format: date-time` prop do not get
   * them at all. Multi-value timestamp fields are never offered.
   *
   * Also covers every other rule for the candidates of an adapter input slot:
   * - "any"-shaped and plain text slots
   * - settings, and the shapes an adapter lists for an input
   * - the fields considered irrelevant for a slot
   * - the key of a list field, decimal fields, email fields
   * - the creation date of a referenced entity
   *
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::getTimestampSlotCandidates()
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::isConsideredIrrelevantForSlot()
   */
  public function testTimestampFieldCandidatesForDateSlots(): void {
    // An integer, a list, a decimal and an email field. All optional and
    // single-value.
    $extra_fields = [
      'field_units' => ['integer', 'Units', []],
      'field_availability' => ['list_string', 'Availability', ['allowed_values' => ['in_stock' => 'In stock', 'sold_out' => 'Sold out']]],
      'field_exact_price' => ['decimal', 'Exact price', []],
      'field_contact' => ['email', 'Contact', []],
    ];
    foreach ($extra_fields as $field_name => [$field_type, $label, $storage_settings]) {
      FieldStorageConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'type' => $field_type,
        'settings' => $storage_settings,
      ])->save();
      FieldConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'label' => $label,
        'bundle' => 'foo',
      ])->save();
    }
    foreach (['field_single_timestamp' => 1, 'field_multiple_timestamps' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED] as $field_name => $cardinality) {
      FieldStorageConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'type' => 'timestamp',
        'cardinality' => $cardinality,
      ])->save();
      FieldConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'bundle' => 'foo',
        'required' => TRUE,
      ])->save();
    }

    $component = \Drupal::service(ComponentPluginManager::class)->find('canvas_test_sdc:date');
    \assert($component instanceof Component);
    $prop_shape_repository = $this->container->get(PropShapeRepositoryInterface::class);
    $known_prop_shapes = \array_keys($prop_shape_repository->getUniquePropShapes());
    $suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'canvas_test_sdc:date',
        $component->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );
    // Suggesting must not register the adapters' input shapes as component
    // prop shapes: that would persist them and regenerate all components.
    // @see \Drupal\canvas\PropShape\PersistentPropShapeRepository::updateCache()
    self::assertSame($known_prop_shapes, \array_keys($prop_shape_repository->getUniquePropShapes()));
    $format_date = \array_values(\array_filter(
      $suggestions['⿲canvas_test_sdc:date␟caption'][PropSource::Adapter->value],
      fn (array $suggestion): bool => $suggestion['adapter']['id'] === 'format_date',
    ))[0];
    $date_input = \array_values(\array_filter(
      $format_date['adapter']['inputs'],
      fn (array $input): bool => $input['name'] === 'date',
    ))[0];
    $sources_by_label = \array_column(self::offeredCandidates($date_input), 'source', 'label');
    // A datetime string field matches directly — no conversion attached.
    self::assertArrayHasKey('field_event_duration', $sources_by_label);
    self::assertArrayNotHasKey('adapter', $sources_by_label['field_event_duration']);
    // Timestamp fields are offered unconverted, to keep their time of day.
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝created␞␟value',
    ], $sources_by_label['Authored on']);
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝changed␞␟value',
    ], $sources_by_label['Changed']);
    // Plain strings are never date candidates.
    self::assertArrayNotHasKey('Title', $sources_by_label);
    // A timestamp is a single integer: only single-value fields qualify.
    self::assertArrayHasKey('field_single_timestamp', $sources_by_label);
    self::assertArrayNotHasKey('field_multiple_timestamps', $sources_by_label);

    // Slots mirroring the targeted prop's shape, e.g. Fallback's.
    $all_props = \Drupal::service(ComponentPluginManager::class)->find('sdc_test_all_props:all-props');
    \assert($all_props instanceof Component);
    $suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'sdc_test_all_props:all-props',
        $all_props->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );
    $mirroring_slot_candidate_labels = static function (string $prop_name) use ($suggestions): array {
      $labels = [];
      foreach ($suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value] as $suggestion) {
        foreach ($suggestion['adapter']['inputs'] as $input) {
          if ($input['mirrorsOutput']) {
            $labels = [...$labels, ...\array_column(self::offeredCandidates($input), 'label')];
          }
        }
      }
      return \array_unique($labels);
    };
    // `format: date`: timestamps are offered, converted to a date-only string.
    $date_labels = $mirroring_slot_candidate_labels('test_string_format_date');
    self::assertContains('Authored on', $date_labels);
    self::assertContains('field_single_timestamp', $date_labels);
    self::assertNotContains('field_multiple_timestamps', $date_labels);
    // `format: date-time`: a date-only string is not valid, so no timestamps.
    $date_time_labels = $mirroring_slot_candidate_labels('test_string_format_date_time');
    self::assertContains('field_event_duration', $date_time_labels);
    self::assertNotContains('Authored on', $date_time_labels);
    self::assertNotContains('field_single_timestamp', $date_time_labels);

    $slot_candidate_labels = static function (string $prop_name, string $adapter_id, string $input_name) use ($suggestions): array {
      foreach ($suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value] as $suggestion) {
        foreach ($suggestion['adapter']['inputs'] as $input) {
          if ($suggestion['adapter']['id'] === $adapter_id && $input['name'] === $input_name) {
            return \array_column(self::offeredCandidates($input), 'label');
          }
        }
      }
      return [];
    };
    $slot = static function (string $prop_name, string $adapter_id, string $input_name) use ($suggestions): array {
      foreach ($suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value] as $suggestion) {
        foreach ($suggestion['adapter']['inputs'] as $input) {
          if ($suggestion['adapter']['id'] === $adapter_id && $input['name'] === $input_name) {
            return $input;
          }
        }
      }
      self::fail("The `$adapter_id` adapter with its `$input_name` input is not offered for `$prop_name`.");
    };
    $slot_sources_by_label = static fn (string $prop_name, string $adapter_id, string $input_name): array => \array_column(self::offeredCandidates($slot($prop_name, $adapter_id, $input_name)), 'source', 'label');

    // An "any"-shaped slot offers the fields an author checks or compares:
    // text, numbers and booleans, but also URLs (a link field, an image field
    // by its URL) and dates.
    $is_set_labels = $slot_candidate_labels('test_bool_default_false', 'is_set', 'value');
    foreach (['Title', 'Units', 'Published', 'Check it out!', 'Silly image 🤡', 'field_event_duration'] as $label) {
      self::assertContains($label, $is_set_labels);
    }
    // A plain text slot also offers number fields: a number can be displayed
    // as text. It offers no boolean, URL or date.
    $text_labels = $slot_candidate_labels('test_string', 'combine', 'text_1');
    self::assertContains('Title', $text_labels);
    self::assertContains('Units', $text_labels);
    self::assertNotContains('Published', $text_labels);
    self::assertNotContains('Check it out!', $text_labels);

    // A setting offers no field: only a literal populates it, whose editor
    // follows the input's own schema.
    $settings = [
      ['format_date', 'format', 'static:field_item:string'],
      ['combine', 'separator', 'static:field_item:string'],
      ['combine', 'pattern', 'static:field_item:string'],
      ['contains', 'position', 'static:field_item:list_string'],
      ['mapping', 'case_1', 'static:field_item:string'],
      ['mapping', 'case_20', 'static:field_item:string'],
      ['format_number', 'prefix', 'static:field_item:string'],
      ['plural', 'forms', 'static:field_item:string'],
    ];
    foreach ($settings as [$adapter_id, $input_name, $expected_static_source_type]) {
      $setting = $slot('test_string', $adapter_id, $input_name);
      self::assertSame([], $setting['candidates'], "$adapter_id: $input_name");
      self::assertSame($expected_static_source_type, $setting['static']['sourceType'], "$adapter_id: $input_name");
    }
    // The outputs of a mapping offer no field either: the editor writes
    // them as literals. An output mirrors the prop, so its literal has the
    // shape of the prop, like the default, which does offer the fields of
    // the prop.
    foreach (['test_string' => 'static:field_item:string', 'test_integer' => 'static:field_item:integer', 'test_string_enum' => 'static:field_item:list_string'] as $prop_name => $expected_static_source_type) {
      $default = $slot($prop_name, 'mapping', 'default');
      foreach (['output_1', 'output_20'] as $input_name) {
        $output = $slot($prop_name, 'mapping', $input_name);
        self::assertSame([], $output['candidates'], "$prop_name: $input_name");
        self::assertTrue($output['mirrorsOutput'], "$prop_name: $input_name");
        self::assertFalse($output['required'], "$prop_name: $input_name");
        self::assertSame($default['schema'], $output['schema'], "$prop_name: $input_name");
        self::assertSame($default['static'], $output['static'], "$prop_name: $input_name");
        self::assertSame($expected_static_source_type, $output['static']['sourceType'], "$prop_name: $input_name");
      }
    }
    // An input that mirrors a prop with labeled allowed values has their
    // labels: the editor shows a value by its label.
    self::assertSame(['foo' => 'Foo', 'bar' => 'Bar'], $slot('test_string_enum', 'mapping', 'default')['schema']['meta:enum']);
    self::assertSame(['foo' => 'Foo', 'bar' => 'Bar'], $slot('test_string_enum', 'mapping', 'output_1')['schema']['meta:enum']);
    self::assertArrayNotHasKey('meta:enum', $slot('test_string', 'mapping', 'default')['schema']);
    self::assertContains('Title', $slot_candidate_labels('test_string', 'mapping', 'default'));
    // The pairs come in the order in which they are stored: a case, directly
    // followed by its output.
    $mapping_inputs = [];
    foreach ($suggestions['⿲sdc_test_all_props:all-props␟test_string'][PropSource::Adapter->value] as $suggestion) {
      if ($suggestion['adapter']['id'] === 'mapping') {
        $mapping_inputs = \array_column($suggestion['adapter']['inputs'], 'name');
      }
    }
    self::assertCount(42, $mapping_inputs);
    self::assertSame(['value', 'case_1', 'output_1', 'case_2', 'output_2'], \array_slice($mapping_inputs, 0, 5));
    self::assertSame(['case_20', 'output_20', 'default'], \array_slice($mapping_inputs, -3));

    // A slot does not offer what an author will not transform, although the
    // prop itself can be linked to it: the revision user and the revision
    // creation time, the dimensions of an image, the size and status of a
    // file. Nor what an anonymous visitor may not view, such as the status of
    // a user account: the template would fail for every visitor.
    $direct_labels = static fn (string $prop_name): array => \array_keys($suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::EntityField->value]);
    self::assertContains('Revision user → User → Name', $direct_labels('test_string'));
    self::assertContains('Silly image 🤡 → Width', $direct_labels('test_integer'));
    self::assertContains('Silly image 🤡 → File size', $direct_labels('test_integer'));
    self::assertContains('Silly image 🤡 → Status', $direct_labels('test_bool_default_false'));
    self::assertContains('Authored by → User → User status', $direct_labels('test_bool_default_false'));
    $slots = [
      'is_set: value' => $is_set_labels,
      'combine: text_1' => $text_labels,
      'contains: text' => $slot_candidate_labels('test_string', 'contains', 'text'),
      'format_date: date' => $slot_candidate_labels('test_string', 'format_date', 'date'),
      'fallback: value (text prop)' => $slot_candidate_labels('test_string', 'fallback', 'value'),
      'fallback: value (integer prop)' => $slot_candidate_labels('test_integer', 'fallback', 'value'),
      'equals: negate' => $slot_candidate_labels('test_string', 'equals', 'negate'),
    ];
    foreach ($slots as $slot_name => $labels) {
      self::assertNotSame([], $labels, $slot_name);
      foreach ($labels as $label) {
        self::assertStringNotContainsString('Revision', $label, $slot_name);
        self::assertStringNotContainsString('Width', $label, $slot_name);
        self::assertStringNotContainsString('Height', $label, $slot_name);
        self::assertStringNotContainsString('File size', $label, $slot_name);
        self::assertStringNotContainsString('Status', $label, $slot_name);
        self::assertStringNotContainsString('User status', $label, $slot_name);
      }
    }
    // The author's name and picture stay.
    self::assertContains('Authored by → User → Name', $text_labels);
    self::assertContains('Authored by → User → Picture → Alternative text', $text_labels);
    self::assertContains('Authored by → User → Picture', $is_set_labels);
    self::assertContains('Published', $slot_candidate_labels('test_string', 'equals', 'negate'));

    // A list field is offered by the label of its selected option. Where a
    // condition tests a value, its stored key is offered right after it.
    $key_source = [
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝field_availability␞␟value',
    ];
    foreach ([['equals', 'value'], ['equals', 'comparison'], ['mapping', 'value'], ['when_set', 'value']] as [$adapter_id, $input_name]) {
      $sources = $slot_sources_by_label('test_string', $adapter_id, $input_name);
      $labels = \array_keys($sources);
      $label_position = \array_search('Availability', $labels, TRUE);
      self::assertIsInt($label_position, "$adapter_id: $input_name");
      self::assertSame('Availability (key)', $labels[$label_position + 1], "$adapter_id: $input_name");
      self::assertSame(['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_availability␞␟label'], $sources['Availability']);
      self::assertSame($key_source, $sources['Availability (key)']);
    }
    self::assertContains('Availability (key)', $is_set_labels);
    // Text to display is the label: no key in a text slot, nor in a slot that
    // mirrors a text prop.
    self::assertContains('Availability', $text_labels);
    self::assertNotContains('Availability (key)', $text_labels);
    self::assertNotContains('Availability (key)', $slot_candidate_labels('test_string', 'equals', 'then'));

    // A decimal field is never shape-matched. It stores its number as text,
    // so the plain text slots offer it: with the number fields, by its
    // stored value.
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝field_exact_price␞␟value',
    ], $slot_sources_by_label('test_string', 'combine', 'text_1')['Exact price']);
    self::assertContains('Exact price', $slot_candidate_labels('test_string', 'contains', 'text'));
    self::assertContains('Exact price', $slot_candidate_labels('test_string', 'contains', 'needle'));
    // Not a condition's value, which would compare that text (`0.00` is not
    // `0`), not a number input, and not a slot that mirrors a text prop.
    self::assertNotContains('Exact price', $slot_candidate_labels('test_string', 'equals', 'value'));
    self::assertNotContains('Exact price', $slot_candidate_labels('test_string', 'format_number', 'number'));
    self::assertNotContains('Exact price', $slot_candidate_labels('test_string', 'fallback', 'value'));

    // An email address is text: plain text slots and "any"-shaped slots
    // offer email fields. The email addresses of a user account are not
    // offered: an anonymous visitor may not view them.
    $contains_text_labels = $slot_candidate_labels('test_string', 'contains', 'text');
    foreach (['combine: text_1' => $text_labels, 'is_set: value' => $is_set_labels, 'contains: text' => $contains_text_labels] as $slot_name => $labels) {
      self::assertContains('Contact', $labels, $slot_name);
      self::assertNotContains('Authored by → User → Email', $labels, $slot_name);
      self::assertNotContains('Authored by → User → Initial email', $labels, $slot_name);
    }
    self::assertContains('Authored by → User → Email', $direct_labels('test_string_format_email'));
    // A slot that mirrors a text prop offers what the prop itself is offered:
    // no numbers, no email addresses.
    self::assertContains('Title', $slot_candidate_labels('test_string', 'fallback', 'value'));
    self::assertNotContains('Units', $slot_candidate_labels('test_string', 'fallback', 'value'));
    self::assertNotContains('Contact', $slot_candidate_labels('test_string', 'fallback', 'value'));

    // The shapes an adapter lists for an input replace the derived ones:
    // Contains also searches URLs. A link field is offered by the URI it
    // stores and by its resolved URL.
    foreach (['Title', 'Units', 'Check it out!', 'Check it out! → Resolved URL', 'Silly image 🤡'] as $label) {
      self::assertContains($label, $contains_text_labels);
    }
    self::assertNotContains('Published', $contains_text_labels);
    self::assertNotContains('field_event_duration', $contains_text_labels);
    // The needle keeps the candidates of a plain text slot.
    self::assertNotContains('Check it out!', $slot_candidate_labels('test_string', 'contains', 'needle'));

    // A date slot also offers the creation date of an entity that a
    // single-value field references: when did the author register? The date
    // input of Date conversion gets the timestamp as-is.
    $date_sources = $slot_sources_by_label('test_string', 'format_date', 'date');
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝created␞␟value',
    ], $date_sources['Authored by → User → Created']);
    // The revision user is not offered, so neither is its creation date.
    self::assertArrayNotHasKey('Revision user → User → Created', $date_sources);
    // A slot that needs a date string gets it converted.
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝created␞␟value',
      'adapter' => 'unix_to_date',
    ], $slot_sources_by_label('test_string_format_date', 'fallback', 'value')['Authored by → User → Created']);
    // The value a condition tests does not offer it.
    self::assertContains('Authored on', $is_set_labels);
    self::assertNotContains('Authored by → User → Created', $is_set_labels);
    // The author is optional. A required prop needs a date that is never
    // empty, unless the adapter handles an empty date.
    self::assertArrayHasKey('Authored on', $slot_sources_by_label('test_REQUIRED_string', 'format_date', 'date'));
    self::assertArrayNotHasKey('Authored by → User → Created', $slot_sources_by_label('test_REQUIRED_string', 'format_date', 'date'));
    // Such a slot still lists every candidate, the same ones as for an
    // optional prop. It says that it only offers the ones that are never
    // empty, and every candidate says whether it is.
    $required_date_slot = $slot('test_REQUIRED_string', 'format_date', 'date');
    self::assertTrue($required_date_slot['requiredCandidatesOnly']);
    self::assertSame($slot('test_string', 'format_date', 'date')['candidates'], $required_date_slot['candidates']);
    self::assertFalse($slot('test_string', 'format_date', 'date')['requiredCandidatesOnly']);
    $date_candidates = \array_column($required_date_slot['candidates'], NULL, 'label');
    // The created and changed dates always have a value. So has a required
    // timestamp field. The author can be missing.
    self::assertTrue($date_candidates['Authored on']['required']);
    self::assertTrue($date_candidates['Changed']['required']);
    self::assertTrue($date_candidates['field_single_timestamp']['required']);
    self::assertFalse($date_candidates['Authored by → User → Created']['required']);
    // An adapter is offered when its primary input has a candidate, also
    // when none of them is never empty. Every number of this bundle can be
    // empty, so for a required prop the primary inputs of Format number and
    // of Singular or plural offer no field. They list the ones that a client
    // can offer where a later step of a chain handles an empty value: Format
    // number on the units, then Fallback.
    foreach ([['format_number', 'number'], ['plural', 'count']] as [$adapter_id, $input_name]) {
      $required_number_slot = $slot('test_REQUIRED_string', $adapter_id, $input_name);
      self::assertTrue($required_number_slot['requiredCandidatesOnly'], $adapter_id);
      self::assertSame([], self::offeredCandidates($required_number_slot), $adapter_id);
      self::assertSame($slot('test_string', $adapter_id, $input_name)['candidates'], $required_number_slot['candidates'], $adapter_id);
      self::assertFalse(\array_column($required_number_slot['candidates'], NULL, 'label')['Units']['required'], $adapter_id);
    }
    // The step that handles the empty value is offered too.
    self::assertFalse($slot('test_REQUIRED_string', 'fallback', 'value')['requiredCandidatesOnly']);
    // A timestamp is an integer, unless it is converted for a date slot.
    self::assertSame(['type' => 'integer'], $date_candidates['Authored on']['schema']);
    self::assertSame(['type' => 'integer'], $date_candidates['Authored by → User → Created']['schema']);

    // A candidate also says what the shape of its value is: a JSON schema
    // with only `type` and `format`. A field has one shape, whichever slot
    // lists it.
    $value_candidates = \array_column($slot('test_string', 'equals', 'value')['candidates'], NULL, 'label');
    self::assertSame(['id', 'label', 'source', 'schema', 'required'], \array_keys($value_candidates['Title']));
    self::assertSame(['type' => 'string'], $value_candidates['Title']['schema']);
    self::assertTrue($value_candidates['Title']['required']);
    self::assertSame(['type' => 'boolean'], $value_candidates['Published']['schema']);
    self::assertSame(['type' => 'string', 'format' => 'uri-reference'], $value_candidates['Check it out!']['schema']);
    self::assertSame(['type' => 'string', 'format' => 'email'], $value_candidates['Contact']['schema']);
    self::assertFalse($value_candidates['Contact']['required']);
    self::assertSame(['type' => 'string', 'format' => 'date'], $value_candidates['Authored on']['schema']);
    self::assertTrue($value_candidates['Authored on']['required']);
    // An integer field matches `type: integer` and `type: number`, and a
    // plain text slot lists it too. It is an integer in each of them.
    self::assertSame(['type' => 'integer'], $value_candidates['Units']['schema']);
    self::assertFalse($value_candidates['Units']['required']);
    $text_candidates = \array_column($slot('test_string', 'combine', 'text_2')['candidates'], NULL, 'label');
    self::assertSame($value_candidates['Units'], $text_candidates['Units']);
    self::assertSame($value_candidates['Units'], \array_column($slot('test_string', 'format_number', 'number')['candidates'], NULL, 'label')['Units']);
    // A decimal field evaluates to the text it stores.
    self::assertSame(['type' => 'string'], $text_candidates['Exact price']['schema']);
    self::assertFalse($text_candidates['Exact price']['required']);
    // A list field comes with its options: the values the candidate can
    // evaluate to, each with the label of its option. Offered by label,
    // those values are the labels. Offered by key, they are the keys.
    self::assertSame(['id', 'label', 'source', 'schema', 'required', 'options'], \array_keys($value_candidates['Availability']));
    self::assertSame([
      ['value' => 'In stock', 'label' => 'In stock'],
      ['value' => 'Sold out', 'label' => 'Sold out'],
    ], $value_candidates['Availability']['options']);
    self::assertSame([
      ['value' => 'in_stock', 'label' => 'In stock'],
      ['value' => 'sold_out', 'label' => 'Sold out'],
    ], $value_candidates['Availability (key)']['options']);
    self::assertSame(['type' => 'string'], $value_candidates['Availability (key)']['schema']);
    // The key is never empty when the label is: this field is optional.
    self::assertFalse($value_candidates['Availability']['required']);
    self::assertFalse($value_candidates['Availability (key)']['required']);
    self::assertSame($value_candidates['Availability'], $text_candidates['Availability']);
    // A field that matches none of the shapes of an "any"-shaped slot has
    // the type of the shape it is listed for.
    foreach ($slot('test_object_drupal_image', 'fallback', 'value')['candidates'] as $candidate) {
      self::assertSame(['type' => 'object'], $candidate['schema'], $candidate['label']);
    }

    // The transforms whose output depends on the current time are offered
    // once their module is installed. Compare date with now handles an empty
    // date: it offers the creation date of the author also for a required
    // prop. Relative date offers the dates that Date conversion offers.
    self::assertSame([], \array_intersect(['date_condition', 'relative_date'], \array_column(\array_column($suggestions['⿲sdc_test_all_props:all-props␟test_string'][PropSource::Adapter->value], 'adapter'), 'id')));
    $this->enableModules(['canvas_adapters_time']);
    $time_suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'sdc_test_all_props:all-props',
        $all_props->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );
    $time_slot = static function (string $prop_name, string $adapter_id, string $input_name) use ($time_suggestions): array {
      foreach ($time_suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value] as $suggestion) {
        foreach ($suggestion['adapter']['inputs'] as $input) {
          if ($suggestion['adapter']['id'] === $adapter_id && $input['name'] === $input_name) {
            return $input;
          }
        }
      }
      self::fail("The `$adapter_id` adapter with its `$input_name` input is not offered for `$prop_name`.");
    };
    $condition_date_labels = \array_column(self::offeredCandidates($time_slot('test_string', 'date_condition', 'date')), 'label');
    self::assertContains('Authored by → User → Created', $condition_date_labels);
    self::assertContains('Authored by → User → Created', \array_column(self::offeredCandidates($time_slot('test_REQUIRED_string', 'date_condition', 'date')), 'label'));
    self::assertFalse($time_slot('test_REQUIRED_string', 'date_condition', 'date')['requiredCandidatesOnly']);
    self::assertSame($slot('test_REQUIRED_string', 'format_date', 'date'), $time_slot('test_REQUIRED_string', 'relative_date', 'date'));
    self::assertSame([], $time_slot('test_string', 'relative_date', 'granularity')['candidates']);
    self::assertSame('static:field_item:integer', $time_slot('test_string', 'relative_date', 'granularity')['static']['sourceType']);

    // A transform of another module is offered as those of Canvas are: for
    // the props whose shape its output matches, with the fields that its
    // inputs accept. Its settings offer no field, only a literal. The
    // response describes it to the editor once, with the other adapters.
    // @see \Drupal\canvas_test_adapters\Plugin\Adapter\TruncateAdapter
    $this->enableModules(['canvas_test_adapters']);
    $module_suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'sdc_test_all_props:all-props',
        $all_props->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );
    $offered_inputs = static fn (string $prop_name): array => \array_column(\array_column($module_suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value], 'adapter'), 'inputs', 'id');
    self::assertArrayHasKey('truncate', $offered_inputs('test_string'));
    self::assertArrayNotHasKey('truncate', $offered_inputs('test_string_format_uri'));
    self::assertArrayNotHasKey('truncate', $offered_inputs('test_integer'));
    $truncate_slots = \array_column($offered_inputs('test_REQUIRED_string')['truncate'], NULL, 'name');
    self::assertSame(['text', 'length', 'ending'], \array_keys($truncate_slots));
    // An empty text leaves the prop empty: a required prop offers the fields
    // that are never empty.
    self::assertTrue($truncate_slots['text']['requiredCandidatesOnly']);
    self::assertContains('Title', \array_column(self::offeredCandidates($truncate_slots['text']), 'label'));
    self::assertNotContains('Units', \array_column(self::offeredCandidates($truncate_slots['text']), 'label'));
    // An optional prop offers every field that the text accepts, a number
    // too.
    self::assertContains('Units', \array_column(\array_column($offered_inputs('test_string')['truncate'], NULL, 'name')['text']['candidates'], 'label'));
    foreach (['length', 'ending'] as $setting) {
      self::assertSame([], $truncate_slots[$setting]['candidates'], $setting);
      self::assertIsArray($truncate_slots[$setting]['static'], $setting);
    }
    self::assertSame('static:field_item:integer', $truncate_slots['length']['static']['sourceType']);
    $response = $this->container->get(PropSourceSuggester::class)->structureSuggestionsForHierarchicalResponse($module_suggestions);
    self::assertContains('truncate', \array_column(\array_column(\array_filter($response['props']['test_string'], static fn (array $item): bool => isset($item['adapter'])), 'adapter'), 'id'));
    self::assertSame('Shorten text', $response['adapters']['truncate']['label']);
    self::assertSame(['label' => 'Maximum length', 'description' => 'In characters, including the ending.'], $response['adapters']['truncate']['inputs']['length']);

    // The transforms of Extra Transforms are offered once their module is
    // installed, as those of any other module: Calculate for a number prop,
    // Build URL for a URL prop. Their settings offer no field, only a
    // literal.
    // @see \Drupal\canvas_adapters_extra\Plugin\Adapter\CalculateAdapter
    // @see \Drupal\canvas_adapters_extra\Plugin\Adapter\BuildUrlAdapter
    self::assertArrayNotHasKey('calculate', $offered_inputs('test_number'));
    self::assertArrayNotHasKey('build_url', $offered_inputs('test_string_format_uri_reference'));
    $this->enableModules(['canvas_adapters_extra']);
    $extra_suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'sdc_test_all_props:all-props',
        $all_props->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );
    $offered_extra_inputs = static fn (string $prop_name): array => \array_column(\array_column($extra_suggestions["⿲sdc_test_all_props:all-props␟$prop_name"][PropSource::Adapter->value], 'adapter'), 'inputs', 'id');
    self::assertArrayHasKey('calculate', $offered_extra_inputs('test_number'));
    self::assertArrayNotHasKey('calculate', $offered_extra_inputs('test_string'));
    self::assertArrayHasKey('build_url', $offered_extra_inputs('test_string_format_uri_reference'));
    self::assertArrayNotHasKey('build_url', $offered_extra_inputs('test_string'));
    $calculate_slots = \array_column($offered_extra_inputs('test_number')['calculate'], NULL, 'name');
    self::assertSame(['a', 'operation', 'b'], \array_keys($calculate_slots));
    foreach (['a', 'b'] as $operand) {
      self::assertContains('Units', \array_column($calculate_slots[$operand]['candidates'], 'label'), $operand);
    }
    $build_url_slots = \array_column($offered_extra_inputs('test_string_format_uri_reference')['build_url'], NULL, 'name');
    self::assertSame(['value', 'prefix', 'suffix'], \array_keys($build_url_slots));
    self::assertContains('Title', \array_column($build_url_slots['value']['candidates'], 'label'));
    foreach ([[$calculate_slots, 'operation'], [$build_url_slots, 'prefix'], [$build_url_slots, 'suffix']] as [$slots, $setting]) {
      self::assertSame([], $slots[$setting]['candidates'], $setting);
      self::assertIsArray($slots[$setting]['static'], $setting);
    }
    $extra_response = $this->container->get(PropSourceSuggester::class)->structureSuggestionsForHierarchicalResponse($extra_suggestions);
    self::assertSame('Calculate', (string) $extra_response['adapters']['calculate']['label']);
    self::assertArrayHasKey('build_url', $extra_response['adapters']);
    self::assertContains('build_url', \array_column(\array_column(\array_filter($extra_response['props']['test_string_format_uri_reference'], static fn (array $item): bool => isset($item['adapter'])), 'adapter'), 'id'));
    self::assertContains('calculate', \array_column(\array_column(\array_filter($extra_response['props']['test_number'], static fn (array $item): bool => isset($item['adapter'])), 'adapter'), 'id'));
  }

  /**
   * Lists the candidates that an adapter input slot offers.
   *
   * A slot lists every candidate. A slot whose emptiness would leave a
   * required prop without a value only offers the ones that are never empty.
   *
   * @param array<string, mixed> $input
   *   An adapter input slot, as ::suggest() returns it.
   *
   * @return list<array<string, mixed>>
   *   The candidates that the slot offers.
   */
  private static function offeredCandidates(array $input): array {
    return \array_values(\array_filter(
      $input['candidates'],
      static fn (array $candidate): bool => !$input['requiredCandidatesOnly'] || $candidate['required'],
    ));
  }

  /**
   * Never suggests content_translation's bookkeeping base fields.
   *
   * When a bundle is translatable, content_translation adds the fixed-name
   * `content_translation_source` and `content_translation_outdated` base fields
   * to the entity type. These are bookkeeping fields that are never meaningful
   * to display, so they must not be offered as prop sources.
   *
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::isConsideredIrrelevant()
   */
  public function testTranslationMetadataFieldsAreConsideredIrrelevant(): void {
    // Make the "Foo" node type translatable so content_translation adds its
    // bookkeeping base fields to the node entity type.
    \Drupal::service(BundleTranslationSettingsInterface::class)->setEnabled('node', 'foo', TRUE);
    $this->container->get(EntityFieldManagerInterface::class)->clearCachedFieldDefinitions();

    // Guard: the base fields exist, so there is something to omit. Without this,
    // the omission assertion below would also pass if the fields were never
    // created (e.g. if enabling translation silently failed).
    // `content_translation_outdated` is a boolean, matched by boolean props.
    $field_definitions = $this->container->get(EntityFieldManagerInterface::class)->getFieldDefinitions('node', 'foo');
    self::assertArrayHasKey('content_translation_source', $field_definitions);
    self::assertArrayHasKey('content_translation_outdated', $field_definitions);

    $component = \Drupal::service(ComponentPluginManager::class)->find('sdc_test_all_props:all-props');
    \assert($component instanceof Component);
    $suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest(
        'sdc_test_all_props:all-props',
        $component->metadata,
        EntityDataDefinition::createFromDataType('entity:node:foo'),
      );

    // No prop is offered a source expression that reads either bookkeeping
    // field. `content_translation_outdated` is a boolean, so absent this
    // heuristic it surfaces for the component's boolean props. The
    // `content_translation_source` assertion is defensive: it is a `language`
    // field, which the suggester does not currently match to any prop shape, so
    // it guards against a future regression rather than a field offered today.
    foreach ($suggestions as $prop_name => $suggestion) {
      foreach ($suggestion[PropSource::EntityField->value] as $source) {
        $expression = (string) $source->expression;
        self::assertStringNotContainsString('content_translation_source', $expression, "Prop $prop_name should not be offered content_translation_source.");
        self::assertStringNotContainsString('content_translation_outdated', $expression, "Prop $prop_name should not be offered content_translation_outdated.");
      }
    }
  }

  public static function provider(): \Generator {
    yield 'a component with a required "image" object-shaped prop' => [
      'canvas_test_sdc:image',
      'entity:node:foo',
      [
        '⿲canvas_test_sdc:image␟image' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
          ],
          PropSource::Adapter->value => [
            'image_apply_style',
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'image_url_rel_to_abs',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];

    yield 'a component with an optional "image" object-shaped-prop' => [
      'canvas_test_sdc:image-optional-with-example',
      'entity:node:foo',
      [
        '⿲canvas_test_sdc:image-optional-with-example␟image' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            'Silly image 🤡' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            'Primary topic → Taxonomy term → Revision user' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟{src↝entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths,alt↝entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:user␝user_picture␞␟width,height↝entity␜␜entity:user␝user_picture␞␟height}',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
          ],
          PropSource::Adapter->value => [
            'image_apply_style',
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'image_url_rel_to_abs',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];

    // 💡 Demonstrate it is possible to reuse a Canvas-defined prop shape, add a
    // new computed property to a field type, and match that, too. (This
    // particular computed property happens to be added by Canvas itself, but
    // any module can follow this pattern.)
    yield 'the image-srcset-candidate-template-uri component' => [
      'canvas_test_sdc:image-srcset-candidate-template-uri',
      'entity:node:foo',
      [
        '⿲canvas_test_sdc:image-srcset-candidate-template-uri␟image' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
          ],
          PropSource::Adapter->value => [
            'image_apply_style',
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'image_url_rel_to_abs',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲canvas_test_sdc:image-srcset-candidate-template-uri␟srcSetCandidateTemplate' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → srcset template' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟srcset_candidate_uri_template',
            ],
            'Silly image 🤡 → srcset template' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟srcset_candidate_uri_template',
            ],
            'Revision user → User → Picture → srcset template' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟srcset_candidate_uri_template',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];

    yield 'the tags component' => [
      'canvas_test_sdc:tags',
      'entity:node:foo',
      [
        '⿲canvas_test_sdc:tags␟tags' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'field_screenshots → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟alt',
            ],
            'field_screenshots → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟title',
            ],
            'Tags → Taxonomy term → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_tags␞␟entity␜␜entity:taxonomy_term␝name␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];

    yield 'a component with a `type: string, format: date`-shaped prop' => [
      'canvas_test_sdc:date',
      'entity:node:foo',
      [
        '⿲canvas_test_sdc:date␟date' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored on' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node␝created␞␟value',
              PropSource::Adapter->value => 'unix_to_date',
            ],
            'field_event_duration → End date value' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟end_value',
            ],
            'field_event_duration' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟value',
            ],
            'Changed' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node␝changed␞␟value',
              PropSource::Adapter->value => 'unix_to_date',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
            'unix_to_date',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲canvas_test_sdc:date␟caption' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝title␞␟value',
            ],
            'Authored by → User → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝name␞␟value',
            ],
            'Authored by → User → Picture → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
            ],
            'Authored by → User → Picture → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟title',
            ],
            'Check it out! → Link text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟title',
            ],
            'Silly image 🤡 → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟alt',
            ],
            'Silly image 🤡 → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟title',
            ],
            'Primary topic → Taxonomy term → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝name␞␟value',
            ],
            'Revision user → User → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝name␞␟value',
            ],
            'Revision user → User → Picture → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
            ],
            'Revision user → User → Picture → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟title',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'combine',
            'contains',
            'format_date',
            'equals',
            'fallback',
            'format_number',
            'when_set',
            'mapping',
            'plural',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];

    yield 'the "ALL PROPS" test component' => [
      'sdc_test_all_props:all-props',
      'entity:node:foo',
      [
        '⿲sdc_test_all_props:all-props␟test_bool_default_false' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → User status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝status␞␟value',
            ],
            "Published" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝status␞␟value',
            ],
            "Silly image 🤡 → Status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝status␞␟value',
            ],
            'Primary topic → Taxonomy term → Published' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝status␞␟value',
            ],
            "Revision user → User → User status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝status␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'is_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_bool_default_true' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → User status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝status␞␟value',
            ],
            "Published" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝status␞␟value',
            ],
            "Silly image 🤡 → Status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝status␞␟value',
            ],
            'Primary topic → Taxonomy term → Published' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝status␞␟value',
            ],
            "Revision user → User → User status" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝status␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'is_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Title" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝title␞␟value',
            ],
            'Authored by → User → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝name␞␟value',
            ],
            'Authored by → User → Picture → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
            ],
            'Authored by → User → Picture → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟title',
            ],
            'Check it out! → Link text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟title',
            ],
            "Silly image 🤡 → Alternative text" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟alt',
            ],
            "Silly image 🤡 → Title" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟title',
            ],
            'Primary topic → Taxonomy term → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝name␞␟value',
            ],
            'Revision user → User → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝name␞␟value',
            ],
            'Revision user → User → Picture → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
            ],
            'Revision user → User → Picture → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟title',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'combine',
            'contains',
            'format_date',
            'equals',
            'fallback',
            'format_number',
            'when_set',
            'mapping',
            'plural',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_multiline' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "Title" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝title␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'combine',
            'contains',
            'format_date',
            'equals',
            'fallback',
            'format_number',
            'when_set',
            'mapping',
            'plural',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_enum' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_integer_enum' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_date_time' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_event_duration → End date value" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟end_value',
            ],
            "field_event_duration" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_date' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored on' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node␝created␞␟value',
              PropSource::Adapter->value => 'unix_to_date',
            ],
            "field_event_duration → End date value" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟end_value',
            ],
            "field_event_duration" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟value',
            ],
            'Changed' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node␝changed␞␟value',
              PropSource::Adapter->value => 'unix_to_date',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
            'unix_to_date',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_time' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_duration' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_email' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → Initial email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝init␞␟value',
            ],
            "Authored by → User → Email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝mail␞␟value',
            ],
            "Revision user → User → Initial email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝init␞␟value',
            ],
            "Revision user → User → Email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝mail␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_idn_email' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → Initial email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝init␞␟value',
            ],
            "Authored by → User → Email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝mail␞␟value',
            ],
            "Revision user → User → Initial email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝init␞␟value',
            ],
            "Revision user → User → Email" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝mail␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_hostname' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_idn_hostname' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_ipv4' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_ipv6' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uuid' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝uuid␞␟value',
            ],
            "Authored by → Target UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟target_uuid',
            ],
            "Silly image 🤡 → UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uuid␞␟value',
            ],
            'Primary topic → Taxonomy term → Revision user → Target UUID' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟target_uuid',
            ],
            'Primary topic → Taxonomy term → UUID' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝uuid␞␟value',
            ],
            'Primary topic → Target UUID' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟target_uuid',
            ],
            "Revision user → User → UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝uuid␞␟value',
            ],
            "Revision user → Target UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟target_uuid',
            ],
            "UUID" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uuid␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string_format_uri' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "Silly image 🤡 → URI" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Absolute URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => TRUE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string_format_uri_reference_web_links' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            'Check it out! → Resolved URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url',
            ],
            "Silly image 🤡 → URI → Root-relative file URL" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Relative URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            "Silly image 🤡 → URI" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Absolute URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => TRUE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_image' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            "Silly image 🤡 → URI → Root-relative file URL" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Revision user → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'image_extract_url',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_image_using_ref' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            "Silly image 🤡 → URI → Root-relative file URL" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Revision user → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'image_extract_url',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_public_stream_wrapper' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            "Silly image 🤡 → URI" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_public_stream_wrapper_using_ref' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            "Silly image 🤡 → URI" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_reference' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Authored by → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟url',
            ],
            'Check it out!' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟uri',
            ],
            'Check it out! → Resolved URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url',
            ],
            'Silly image 🤡 → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Silly image 🤡 → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟url',
            ],
            'Primary topic → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟url',
            ],
            'Revision user → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Revision user → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟url',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Relative URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_iri' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Silly image 🤡 → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Absolute URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => TRUE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_iri_reference' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Authored by → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Authored by → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟url',
            ],
            'Check it out!' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟uri',
            ],
            'Check it out! → Resolved URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url',
            ],
            'Silly image 🤡 → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Silly image 🤡 → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Primary topic → Taxonomy term → Revision user → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟url',
            ],
            'Primary topic → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟url',
            ],
            'Revision user → User → Picture → URI → Root-relative file URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟url',
            ],
            'Revision user → User → Picture → URI' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟entity␜␜entity:file␝uri␞␟value',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
            ],
            'Revision user → URL' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟url',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [
            'Relative URL' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
          ],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_uri_template' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_json_pointer' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_relative_json_pointer' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_format_regex' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_integer' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟height',
            ],
            'Authored by → User → Picture → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟width',
            ],
            "Silly image 🤡 → File size" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            "Silly image 🤡 → Height" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟height',
            ],
            "Silly image 🤡 → Width" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟width',
            ],
            'Primary topic → Taxonomy term → Weight' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝weight␞␟value',
            ],
            'Revision user → User → Picture → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟height',
            ],
            'Revision user → User → Picture → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟width',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'day_count',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_integer_range_minimum' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_integer_range_minimum_maximum_timestamps' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "Authored by → User → Last access" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝access␞␟value',
            ],
            "Authored by → User → Changed" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝changed␞␟value',
            ],
            "Authored by → User → Created" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝created␞␟value',
            ],
            "Authored by → User → Last login" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝login␞␟value',
            ],
            'Authored on' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝created␞␟value',
            ],
            'Changed' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝changed␞␟value',
            ],
            "Silly image 🤡 → Changed" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝changed␞␟value',
            ],
            "Silly image 🤡 → Created" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝created␞␟value',
            ],
            'Primary topic → Taxonomy term → Changed' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝changed␞␟value',
            ],
            'Primary topic → Taxonomy term → Revision create time' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_created␞␟value',
            ],
            "Revision create time" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_timestamp␞␟value',
            ],
            "Revision user → User → Last access" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝access␞␟value',
            ],
            "Revision user → User → Changed" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝changed␞␟value',
            ],
            "Revision user → User → Created" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝created␞␟value',
            ],
            "Revision user → User → Last login" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝login␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_integer_by_the_dozen' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_number' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟height',
            ],
            'Authored by → User → Picture → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟width',
            ],
            "Silly image 🤡 → File size" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            "Silly image 🤡 → Height" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟height',
            ],
            "Silly image 🤡 → Width" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟width',
            ],
            'Primary topic → Taxonomy term → Weight' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝weight␞␟value',
            ],
            'Revision user → User → Picture → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟height',
            ],
            'Revision user → User → Picture → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟width',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_object_drupal_image' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'Authored by → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            "Silly image 🤡" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            'Primary topic → Taxonomy term → Revision user' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝revision_user␞␟{src↝entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths,alt↝entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:user␝user_picture␞␟width,height↝entity␜␜entity:user␝user_picture␞␟height}',
            ],
            'Revision user → User → Picture' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
          ],
          PropSource::Adapter->value => [
            'image_apply_style',
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'image_url_rel_to_abs',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_object_drupal_image_ARRAY' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_before_and_after" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_object_drupal_video' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_object_drupal_document' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_object_drupal_date_range' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_event_duration" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟{from↠value,to↠end_value}',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_html_inline' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_html_block' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_wall_of_text" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_wall_of_text␞␟processed',
            ],
            'Primary topic → Taxonomy term → Some text field' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term:vocab_2␝some_text␞␟processed',
            ],
            'Primary topic → Taxonomy term → Description' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝description␞␟processed',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_string_html' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_wall_of_text" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_wall_of_text␞␟processed',
            ],
            'Primary topic → Taxonomy term → Some text field' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term:vocab_2␝some_text␞␟processed',
            ],
            'Primary topic → Taxonomy term → Description' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝primary_topic␞␟entity␜␜entity:taxonomy_term␝description␞␟processed',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string_html_inline' => [
          'required' => TRUE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string_html_block' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "field_wall_of_text" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_wall_of_text␞␟processed',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_REQUIRED_string_html' => [
          'required' => TRUE,
          PropSource::EntityField->value => [
            "field_wall_of_text" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_wall_of_text␞␟processed',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_integer' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_screenshots → File size" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            "field_screenshots → Height" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟height',
            ],
            "field_screenshots → Width" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟width',
            ],
            'Tags → Taxonomy term → Weight' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_tags␞␟entity␜␜entity:taxonomy_term␝weight␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_integer_minItems' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'field_screenshots → File size' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            'field_screenshots → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟height',
            ],
            'field_screenshots → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟width',
            ],
            'Tags → Taxonomy term → Weight' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_tags␞␟entity␜␜entity:taxonomy_term␝weight␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_integer_maxItems' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            "field_before_and_after → File size" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            "field_before_and_after → Height" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟height',
            ],
            "field_before_and_after → Width" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟width',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_integer_minItemsMultiple' => [
          'required' => FALSE,
          PropSource::EntityField->value => [],
          PropSource::Adapter->value => [
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_integer_minMaxItems' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'field_before_and_after → File size' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟entity␜␜entity:file␝filesize␞␟value',
            ],
            'field_before_and_after → Height' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟height',
            ],
            'field_before_and_after → Width' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_before_and_after␞␟width',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
        '⿲sdc_test_all_props:all-props␟test_array_string' => [
          'required' => FALSE,
          PropSource::EntityField->value => [
            'field_screenshots → Alternative text' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟alt',
            ],
            'field_screenshots → Title' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_screenshots␞␟title',
            ],
            'Tags → Taxonomy term → Name' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:foo␝field_tags␞␟entity␜␜entity:taxonomy_term␝name␞␟value',
            ],
          ],
          PropSource::Adapter->value => [
            'compare',
            'contains',
            'equals',
            'fallback',
            'when_set',
            'mapping',
          ],
          PropSource::HostEntityUrl->value => [],
          PropSource::HostEntity->value => [],
        ],
      ],
    ];
  }

  /**
   * Tests the `HostEntity` bucket is populated iff the host satisfies the prop's `x-allowed-*` constraints.
   *
   * @param array<string, string> $constraints
   *   The `x-allowed-entity-type-id` (and optionally `x-allowed-bundle`).
   * @param string $host_data_type
   *   The host entity data type, e.g. `entity:node:foo` or `entity:user:user`.
   * @param bool $expect_match
   *   Whether the HostEntity bucket should contain a `HostEntityPropSource`.
   *
   * @see \Drupal\canvas\ShapeMatcher\HostEntityPropSourceMatcher
   */
  #[DataProvider('provideHostEntityPropSourceCases')]
  public function testHostEntityPropSourceSuggestion(array $constraints, string $host_data_type, bool $expect_match, ?string $expected_label): void {
    $bucket = $this->suggestHostEntityBucketForReferenceProp('test:host', 'ref', $constraints, EntityDataDefinition::createFromDataType($host_data_type));

    if ($expect_match) {
      $this->assertCount(1, $bucket);
      $this->assertNotNull($expected_label);
      $this->assertArrayHasKey($expected_label, $bucket);
    }
    else {
      $this->assertSame([], $bucket);
    }
  }

  public static function provideHostEntityPropSourceCases(): \Generator {
    yield 'bundleless target (user); host=user:user → match' => [
      'constraints' => ['x-allowed-entity-type-id' => 'user'],
      'host_data_type' => 'entity:user:user',
      'expect_match' => TRUE,
      'expected_label' => 'This user',
    ];
    yield 'bundleless target (user); host=node:foo → entity-type mismatch' => [
      'constraints' => ['x-allowed-entity-type-id' => 'user'],
      'host_data_type' => 'entity:node:foo',
      'expect_match' => FALSE,
      'expected_label' => NULL,
    ];
    yield 'bundled target (node:foo); host=node:foo → match' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'foo'],
      'host_data_type' => 'entity:node:foo',
      'expect_match' => TRUE,
      'expected_label' => 'This Foo content item',
    ];
    yield 'bundled target (node:foo); host=user:user → entity-type mismatch' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'foo'],
      'host_data_type' => 'entity:user:user',
      'expect_match' => FALSE,
      'expected_label' => NULL,
    ];
    // Bundle mismatch path: the host node bundle differs from the prop's
    // `x-allowed-bundle` on the same entity type.
    yield 'bundled target (node:article); host=node:foo → bundle mismatch' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'article'],
      'host_data_type' => 'entity:node:foo',
      'expect_match' => FALSE,
      'expected_label' => NULL,
    ];
  }

  /**
   * Returns the HostEntity bucket for a synthetic single-prop entity-ref component.
   *
   * @param string $plugin_id
   *   A synthetic component plugin id (only used for CPE strings).
   * @param string $prop_name
   *   The prop name.
   * @param array<string, string> $constraints
   *   The `x-allowed-entity-type-id` (and optionally `x-allowed-bundle`).
   * @param \Drupal\Core\Entity\TypedData\EntityDataDefinition $host_entity_type
   *   The host entity type + bundle data definition.
   *
   * @return array<string, HostEntityPropSource>
   */
  private function suggestHostEntityBucketForReferenceProp(string $plugin_id, string $prop_name, array $constraints, EntityDataDefinition $host_entity_type): array {
    $prop_shape = JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray() + $constraints;
    $definition = [
      'machineName' => $plugin_id,
      'extension_type' => 'module',
      'id' => $plugin_id,
      'provider' => 'canvas',
      'name' => $plugin_id,
      'props' => [
        'type' => 'object',
        'properties' => [
          $prop_name => $prop_shape + ['title' => $prop_name],
        ],
      ],
      'library' => [],
      'path' => '',
      'template' => 'phony',
    ];
    $metadata = new ComponentMetadata($definition, app_root: '', enforce_schemas: FALSE);
    $suggestions = $this->container->get(PropSourceSuggester::class)
      ->suggest($plugin_id, $metadata, $host_entity_type);
    $cpe = "⿲{$plugin_id}␟{$prop_name}";
    return $suggestions[$cpe][PropSource::HostEntity->value];
  }

}
