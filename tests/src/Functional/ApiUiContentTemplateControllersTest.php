<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Functional;

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\PropSource\PropSource;
use Drupal\Core\Entity\EntityDisplayRepositoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\Core\Session\AccountInterface;
use Drupal\Core\Url;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\canvas\Traits\GenerateComponentConfigTrait;
use Drupal\Tests\canvas\Traits\OpenApiSpecTrait;
use Drupal\user\UserInterface;
use GuzzleHttp\RequestOptions;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tests Api Ui Content Template Controllers.
 */
#[RunTestsInSeparateProcesses]
#[Group('canvas')]
#[Group('canvas_shape_matching')]
final class ApiUiContentTemplateControllersTest extends HttpApiTestBase {

  use GenerateComponentConfigTrait;
  use OpenApiSpecTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    'canvas',
    'node',
    'canvas_test_sdc',
    'canvas_test_code_components',
  ];

  /**
   * {@inheritdoc}
   */
  protected $defaultTheme = 'stark';

  protected readonly UserInterface $limitedPermissionsUser;

  protected function setUp(): void {
    parent::setUp();
    $this->generateComponentConfig();
    $this->createContentType(['type' => 'article', 'name' => 'Article']);

    // Required, single-cardinality image field.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'type' => 'image',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'label' => 'Silly image 🤡',
      'bundle' => 'article',
      'required' => TRUE,
    ])->save();

    // Required, multiple-cardinality image field.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_screenshots',
      'type' => 'image',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_screenshots',
      'bundle' => 'article',
      'required' => TRUE,
    ])->save();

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

    // Optional, multiple-cardinality tags field.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_tags',
      'type' => 'entity_reference',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_tags',
      'label' => 'Tags',
      'bundle' => 'article',
      'required' => FALSE,
    ])->save();

    // Required, single-cardinality datetime field: makes the Date conversion
    // adapter offerable for the article bundle's required text props.
    // @see ::testAdapterSuggestions()
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_event_date',
      'type' => 'datetime',
      'cardinality' => 1,
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_event_date',
      'label' => 'Event date',
      'bundle' => 'article',
      'required' => TRUE,
    ])->save();

    // Set explicitly the form display components to ensure the suggestions
    // sorting is as expected.
    $form_display = \Drupal::service(EntityDisplayRepositoryInterface::class)
      ->getFormDisplay('node', 'article');
    $weight = 10;
    foreach (['field_silly_image', 'uid', 'field_screenshots', 'user_picture', 'field_tags'] as $form_display_component_id) {
      $form_component = $form_display->getComponent($form_display_component_id);
      $form_component['weight'] = $weight;
      $form_display->setComponent($form_display_component_id, $form_component);
      $weight += 5;
    }
    $form_display->save();

    $account = $this->createUser([
      ContentTemplate::ADMIN_PERMISSION,
      'edit any article content',
      'view own unpublished content',
    ]);
    \assert($account instanceof UserInterface);
    $this->drupalLogin($account);

    $user2 = $this->createUser(['view media']);
    \assert($user2 instanceof UserInterface);
    $this->limitedPermissionsUser = $user2;
  }

  /**
   * Tests suggest prop sources.
   *
   * @see \Drupal\Tests\canvas\Kernel\PropSourceSuggesterTest
   */
  #[DataProvider('providerSuggestPropSources')]
  public function testSuggestPropSources(string $component_config_entity_id, string $content_entity_type_id, string $bundle, array $expected): void {
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/$content_entity_type_id/$bundle/$component_config_entity_id"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );
    // The suggestions are keyed by prop name. Next to them is what the input
    // slots of the adapter suggestions refer to, and the catalog of the
    // adapters.
    self::assertIsArray($json);
    self::assertSame(['props', 'candidates', 'candidateSets', 'staticTemplates', 'adapters'], \array_keys($json));
    self::assertPoolIsConsistent($json);
    $json = $json['props'];
    // Adapter suggestions are appended after all direct matches for every
    // prop. Assert that invariant, then strip them: the direct-match
    // expectations below stay readable, and the adapter representations
    // themselves are covered by ::testAdapterSuggestions().
    foreach ($json as $prop_name => $prop_suggestions) {
      $is_adapter = \array_map(
        fn (array $suggestion): bool => \array_key_exists('adapter', $suggestion),
        $prop_suggestions,
      );
      $first_adapter = \array_search(TRUE, $is_adapter, TRUE);
      if ($first_adapter !== FALSE) {
        self::assertNotContains(FALSE, \array_slice($is_adapter, (int) $first_adapter), "Direct suggestions must precede adapter suggestions for prop `$prop_name`.");
      }
      $json[$prop_name] = \array_values(\array_filter(
        $prop_suggestions,
        fn (array $suggestion): bool => !\array_key_exists('adapter', $suggestion),
      ));
    }
    $this->assertSame($expected, $json);
  }

  /**
   * Asserts that the adapter input slots of a response refer to what it holds.
   *
   * An input slot refers to a candidate set and to a static template, and a
   * candidate set to candidates. The response validation against
   * `openapi.yml` cannot check that the response holds what is referred to,
   * nor that it holds nothing else and nothing twice.
   *
   * @param array<string, mixed> $json
   *   The decoded response of the suggestions endpoint.
   */
  private static function assertPoolIsConsistent(array $json): void {
    $used_sets = [];
    $used_templates = [];
    foreach ($json['props'] as $prop_name => $prop_suggestions) {
      foreach ($prop_suggestions as $suggestion) {
        // Input slots that repeat are described once, as a group.
        $inputs = [];
        foreach ($suggestion['adapter']['inputs'] ?? [] as $input) {
          $inputs = [...$inputs, ...($input['inputs'] ?? [$input])];
        }
        // The catalog describes every suggested adapter and its inputs.
        if (isset($suggestion['adapter'])) {
          self::assertArrayHasKey($suggestion['adapter']['id'], $json['adapters'], $prop_name);
        }
        foreach ($inputs as $input) {
          self::assertArrayHasKey($input['name'], $json['adapters'][$suggestion['adapter']['id']]['inputs'], "$prop_name: {$suggestion['adapter']['id']}");
          if ($input['candidates'] !== NULL) {
            self::assertArrayHasKey($input['candidates'], $json['candidateSets'], "$prop_name: {$suggestion['adapter']['id']}: {$input['name']}");
            $used_sets[$input['candidates']] = TRUE;
          }
          if ($input['static'] !== NULL) {
            self::assertArrayHasKey($input['static'], $json['staticTemplates'], "$prop_name: {$suggestion['adapter']['id']}: {$input['name']}");
            $used_templates[$input['static']] = TRUE;
          }
        }
      }
    }
    // Every static template is used, and no two are the same.
    self::assertEqualsCanonicalizing(\array_keys($used_templates), \array_keys($json['staticTemplates']));
    self::assertSame(\array_unique($json['staticTemplates'], SORT_REGULAR), $json['staticTemplates']);
    foreach ($json['staticTemplates'] as $template_id => $template) {
      self::assertSame(['source', 'textProperty'], \array_keys($template), $template_id);
      // A template has no value yet: none, or an empty list for a prop with
      // several values.
      self::assertContains($template['source']['value'], [NULL, []], $template_id);
    }
    // Every candidate set is used, and no two list the same candidates.
    self::assertEqualsCanonicalizing(\array_keys($used_sets), \array_keys($json['candidateSets']));
    self::assertSame(\array_unique($json['candidateSets'], SORT_REGULAR), $json['candidateSets']);
    $used_candidates = [];
    foreach ($json['candidateSets'] as $set_id => $candidate_ids) {
      self::assertNotSame([], $candidate_ids, $set_id);
      self::assertSame(\array_unique($candidate_ids), $candidate_ids, $set_id);
      foreach ($candidate_ids as $candidate_id) {
        self::assertArrayHasKey($candidate_id, $json['candidates'], $set_id);
        $used_candidates[$candidate_id] = TRUE;
      }
    }
    // Every candidate is used, and no two are the same.
    self::assertEqualsCanonicalizing(\array_keys($used_candidates), \array_keys($json['candidates']));
    self::assertSame(\array_unique($json['candidates'], SORT_REGULAR), $json['candidates']);
    foreach ($json['candidates'] as $candidate_id => $candidate) {
      self::assertSame(['label', 'source', 'schema', 'required'], \array_slice(\array_keys($candidate), 0, 4), (string) $candidate_id);
      self::assertSame([], \array_diff(\array_keys($candidate), ['label', 'source', 'schema', 'required', 'options']), (string) $candidate_id);
    }
  }

  /**
   * Lists the candidates that an adapter input slot of a response offers.
   *
   * This is what a client does: a slot offers the candidates of the candidate
   * set it refers to. A slot that says so only offers the ones that are
   * never empty.
   *
   * @param array<string, mixed> $json
   *   The decoded response of the suggestions endpoint.
   * @param array<string, mixed> $input
   *   An adapter input slot of that response.
   *
   * @return list<array<string, mixed>>
   *   The candidates the slot offers, in the order in which they are
   *   offered, each with its ID.
   */
  private static function candidatesOf(array $json, array $input): array {
    $candidates = \array_map(
      static fn (string $candidate_id): array => ['id' => $candidate_id] + $json['candidates'][$candidate_id],
      $input['candidates'] === NULL ? [] : $json['candidateSets'][$input['candidates']],
    );
    return \array_values(\array_filter(
      $candidates,
      static fn (array $candidate): bool => !($input['requiredCandidatesOnly'] ?? FALSE) || $candidate['required'],
    ));
  }

  /**
   * Gets the static template of an adapter input slot of a response.
   *
   * @param array<string, mixed> $json
   *   The decoded response of the suggestions endpoint.
   * @param array<string, mixed> $input
   *   An adapter input slot of that response.
   *
   * @return array{source: array<string, mixed>, textProperty: string|null}
   *   The static template the slot refers to.
   */
  private static function staticTemplateOf(array $json, array $input): array {
    self::assertIsString($input['static'], $input['name']);
    return $json['staticTemplates'][$input['static']];
  }

  /**
   * Tests the adapter suggestions in the prop sources response.
   *
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   */
  public function testAdapterSuggestions(): void {
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/node/article/sdc.canvas_test_sdc.heading"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );
    self::assertIsArray($json);
    self::assertPoolIsConsistent($json);

    $adapters_for_prop = fn (string $prop_name): array => \array_values(\array_filter(
      $json['props'][$prop_name],
      fn (array $suggestion): bool => \array_key_exists('adapter', $suggestion),
    ));

    // The `text` prop is a required plain string: all text-producing adapters
    // whose primary input has field candidates match (Date conversion both
    // via the bundle's required datetime field and via the always-populated
    // created/changed timestamps), plus the parametric ones (whose output
    // mirrors designated inputs), in alphabetical label order. The adapters
    // that transform a number are absent: the bundle has no number field,
    // and the dimensions of its image are not offered to an adapter.
    $text_adapters = $adapters_for_prop('text');
    self::assertSame(
      ['Compose text', 'Contains', 'Date conversion', 'Equals', 'Fallback', 'If set', 'Mapping'],
      \array_column($text_adapters, 'label'),
    );

    // The `style` prop is an optional enum-constrained string: only
    // parametric adapters whose primary input has candidates are offered — no
    // direct field suggestions exist, yet the prop is still adaptable (e.g.
    // via Mapping, an option field driving a variant). Fallback is absent:
    // its primary `value` input mirrors the enum shape, which no field
    // matches, so there is nothing to fall back from.
    $style_adapters = $adapters_for_prop('style');
    self::assertSame(
      ['Contains', 'Equals', 'If set', 'Mapping'],
      \array_column($style_adapters, 'label'),
    );

    // Inspect the full representation of the Equals adapter for `text`.
    $equals = \array_values(\array_filter($text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'equals'))[0];
    self::assertSame(['id', 'label', 'adapter'], \array_keys($equals));
    $inputs = \array_combine(
      \array_column($equals['adapter']['inputs'], 'name'),
      $equals['adapter']['inputs'],
    );
    self::assertSame(['value', 'comparison', 'then', 'else', 'negate'], \array_keys($inputs));
    // Required flags. TRICKY: `text` is a REQUIRED prop, so the conditional's
    // `else` becomes required too — otherwise a non-matching value would
    // produce an empty value for a prop that must not be empty.
    self::assertTrue($inputs['value']['required']);
    self::assertTrue($inputs['comparison']['required']);
    self::assertTrue($inputs['then']['required']);
    self::assertTrue($inputs['else']['required']);
    self::assertFalse($inputs['negate']['required']);
    // For the OPTIONAL `style` prop, `else` remains optional.
    $style_equals = \array_values(\array_filter($style_adapters, fn (array $s): bool => $s['adapter']['id'] === 'equals'))[0];
    $style_else = \array_values(\array_filter($style_equals['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'else'))[0];
    self::assertFalse($style_else['required']);
    // Parametric: `then`/`else` mirror the targeted prop's shape.
    self::assertTrue($inputs['then']['mirrorsOutput']);
    self::assertTrue($inputs['else']['mirrorsOutput']);
    self::assertFalse($inputs['value']['mirrorsOutput']);
    self::assertSame(['type' => 'string'], $inputs['then']['schema']);
    // "Any"-shaped inputs have no schema…
    self::assertNull($inputs['value']['schema']);
    self::assertSame(['type' => 'boolean'], $inputs['negate']['schema']);
    // …but they do get candidates (the union of primitive-shaped fields) and
    // a (string) static template.
    // An input slot does not carry that template either: it refers to it.
    // The compared values and the outputs of this text prop are typed as
    // text, so they refer to the same template.
    self::assertSame('static:field_item:string', self::staticTemplateOf($json, $inputs['value'])['source']['sourceType']);
    self::assertSame('static:field_item:boolean', self::staticTemplateOf($json, $inputs['negate'])['source']['sourceType']);
    self::assertSame($inputs['value']['static'], $inputs['then']['static']);
    self::assertNotSame($inputs['value']['static'], $inputs['negate']['static']);
    // The value of a text or of a boolean is stored as it is typed.
    self::assertNull(self::staticTemplateOf($json, $inputs['value'])['textProperty']);
    self::assertNull(self::staticTemplateOf($json, $inputs['negate'])['textProperty']);
    // An input slot does not carry its candidates: it refers to a candidate
    // set, which lists candidates. Both inputs of the compared values offer
    // the same fields, so they refer to the same set.
    self::assertIsString($inputs['value']['candidates']);
    self::assertSame($inputs['value']['candidates'], $inputs['comparison']['candidates']);
    self::assertNotSame($inputs['value']['candidates'], $inputs['then']['candidates']);
    $value_candidates = self::candidatesOf($json, $inputs['value']);
    $value_candidate_labels = \array_column($value_candidates, 'label');
    self::assertContains('Title', $value_candidate_labels);
    $title_candidate = \array_values(\array_filter($value_candidates, fn (array $c): bool => $c['label'] === 'Title'))[0];
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
    ], $title_candidate['source']);
    // A candidate says what its value is like: its shape, and whether it is
    // never empty.
    self::assertSame(['id', 'label', 'source', 'schema', 'required'], \array_keys($title_candidate));
    self::assertSame(['type' => 'string'], $title_candidate['schema']);
    self::assertTrue($title_candidate['required']);
    $author_name = \array_values(\array_filter($value_candidates, fn (array $c): bool => $c['label'] === 'Authored by → User → Name'))[0];
    self::assertFalse($author_name['required']);
    // The compared value may be empty, so its slot offers every candidate.
    // `text` is a REQUIRED prop, so its outputs may not: `then` only offers
    // the candidates that are never empty.
    self::assertArrayNotHasKey('requiredCandidatesOnly', $inputs['value']);
    self::assertTrue($inputs['then']['requiredCandidatesOnly']);
    self::assertSame(['Title'], \array_column(self::candidatesOf($json, $inputs['then']), 'label'));
    // Its candidate set lists the optional fields too.
    $then_listed_labels = \array_map(
      fn (string $candidate_id): string => $json['candidates'][$candidate_id]['label'],
      $json['candidateSets'][$inputs['then']['candidates']],
    );
    self::assertContains('Authored by → User → Name', $then_listed_labels);
    // For the OPTIONAL `style` prop, no slot leaves out a candidate.
    foreach ($style_equals['adapter']['inputs'] as $input) {
      self::assertArrayNotHasKey('requiredCandidatesOnly', $input, $input['name']);
    }
    // The same candidate is offered for the other prop too: it is sent once.
    $style_value = \array_values(\array_filter($style_equals['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'value'))[0];
    self::assertContains($title_candidate['id'], $json['candidateSets'][$style_value['candidates']]);
    // The author's name is offered. The fields of the author that an
    // anonymous visitor may not view are not, nor is the revision user.
    self::assertContains('Authored by → User → Name', $value_candidate_labels);
    self::assertNotContains('Authored by → User → User status', $value_candidate_labels);
    self::assertNotContains('Revision user → User → Name', $value_candidate_labels);

    // The Date conversion adapter's `date` input offers both `format: date`
    // and `format: date-time` fields — but never plain strings. Integer
    // timestamp fields are offered too, unconverted: that keeps their time of
    // day.
    $format_date = \array_values(\array_filter($text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'format_date'))[0];
    $date_input = \array_values(\array_filter($format_date['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'date'))[0];
    $date_candidates = self::candidatesOf($json, $date_input);
    self::assertContains('Event date', \array_column($date_candidates, 'label'));
    self::assertNotContains('Title', \array_column($date_candidates, 'label'));
    $authored_on = \array_values(\array_filter($date_candidates, fn (array $c): bool => $c['label'] === 'Authored on'))[0];
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝created␞␟value',
    ], $authored_on['source']);
    // The format is a setting: it offers no field, only a literal.
    $format_input = \array_values(\array_filter($format_date['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'format'))[0];
    self::assertNull($format_input['candidates']);
    self::assertSame('static:field_item:string', self::staticTemplateOf($json, $format_input)['source']['sourceType']);
    self::assertTrue($authored_on['required']);
    self::assertSame(['type' => 'integer'], $authored_on['schema']);
    self::assertNotContains('Authored by → User → Created', \array_column($date_candidates, 'label'));

    // The transforms whose output depends on the current time are offered
    // once their module is installed: Compare date with now for any prop,
    // Relative date for text.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_adapters_time']);
    $time_json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/node/article/sdc.canvas_test_sdc.heading"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );
    self::assertIsArray($time_json);
    self::assertPoolIsConsistent($time_json);
    $time_adapters_for_prop = fn (string $prop_name): array => \array_values(\array_filter(
      $time_json['props'][$prop_name],
      fn (array $suggestion): bool => \array_key_exists('adapter', $suggestion),
    ));
    $time_text_adapters = $time_adapters_for_prop('text');
    self::assertSame(
      ['Compare date with now', 'Compose text', 'Contains', 'Date conversion', 'Equals', 'Fallback', 'If set', 'Mapping', 'Relative date'],
      \array_column($time_text_adapters, 'label'),
    );
    self::assertSame(
      ['Compare date with now', 'Contains', 'Equals', 'If set', 'Mapping'],
      \array_column($time_adapters_for_prop('style'), 'label'),
    );
    $input_of = fn (array $suggestions, string $adapter_id, string $input_name): array => \array_values(\array_filter(
      \array_values(\array_filter($suggestions, fn (array $s): bool => $s['adapter']['id'] === $adapter_id))[0]['adapter']['inputs'],
      fn (array $i): bool => ($i['name'] ?? NULL) === $input_name,
    ))[0];
    $date_input = $input_of($time_text_adapters, 'format_date', 'date');
    // The creation date of the author is a date too. The author is optional,
    // so it is offered where an empty date is handled (a condition), not for
    // the date this REQUIRED prop displays.
    $condition_date_input = $input_of($time_text_adapters, 'date_condition', 'date');
    $author_created = \array_values(\array_filter(self::candidatesOf($time_json, $condition_date_input), fn (array $c): bool => $c['label'] === 'Authored by → User → Created'))[0];
    self::assertSame([
      'sourceType' => PropSource::EntityField->value,
      'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝created␞␟value',
    ], $author_created['source']);
    self::assertFalse($author_created['required']);
    // Both date inputs list the same candidates, so they refer to the same
    // candidate set. The date this REQUIRED prop displays only offers the
    // ones that are never empty.
    self::assertSame($condition_date_input['candidates'], $date_input['candidates']);
    self::assertTrue($date_input['requiredCandidatesOnly']);
    self::assertArrayNotHasKey('requiredCandidatesOnly', $condition_date_input);
    // A relative date displays the date as Date conversion does: the same
    // candidates, of which this REQUIRED prop offers the ones that are never
    // empty.
    $relative_date_input = $input_of($time_text_adapters, 'relative_date', 'date');
    self::assertSame($date_input['candidates'], $relative_date_input['candidates']);
    self::assertTrue($relative_date_input['requiredCandidatesOnly']);
    self::assertNull($input_of($time_text_adapters, 'relative_date', 'granularity')['candidates']);

    // An adapter with a variable number of values declares numbered inputs.
    // The slots that repeat are described once, with the number of times
    // they repeat: the twenty case/output pairs of Mapping.
    $mapping = \array_values(\array_filter($text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'mapping'))[0];
    self::assertSame(['value', NULL, 'default'], \array_map(fn (array $i): ?string => $i['name'] ?? NULL, $mapping['adapter']['inputs']));
    $pairs = $mapping['adapter']['inputs'][1];
    self::assertSame(['repeat', 'inputs'], \array_keys($pairs));
    self::assertSame(20, $pairs['repeat']);
    self::assertSame(['case_1', 'output_1'], \array_column($pairs['inputs'], 'name'));
    [$case, $output] = $pairs['inputs'];
    self::assertNull($case['candidates']);
    self::assertFalse($case['mirrorsOutput']);
    self::assertSame('static:field_item:string', self::staticTemplateOf($json, $case)['source']['sourceType']);
    self::assertNull($output['candidates']);
    self::assertTrue($output['mirrorsOutput']);
    self::assertFalse($output['required']);
    // And the text inputs of Compose text. TRICKY: `text` is a REQUIRED
    // prop, so the required `text_1` differs from the nine that follow it.
    $combine = \array_values(\array_filter($text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'combine'))[0];
    self::assertSame(['text_1', NULL, 'separator', 'pattern'], \array_map(fn (array $i): ?string => $i['name'] ?? NULL, $combine['adapter']['inputs']));
    self::assertTrue($combine['adapter']['inputs'][0]['required']);
    $texts = $combine['adapter']['inputs'][1];
    self::assertSame(9, $texts['repeat']);
    self::assertSame(['text_2'], \array_column($texts['inputs'], 'name'));
    self::assertFalse($texts['inputs'][0]['required']);
    self::assertContains('Authored by → User → Name', \array_column(self::candidatesOf($json, $texts['inputs'][0]), 'label'));

    // A literal is stored in the form of its field type. A URL is stored as a
    // link, with the URL as its `uri` property: the template says which
    // property holds the text a human types.
    $link_json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/node/article/js.canvas_test_code_components_with_link_prop"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );
    self::assertIsArray($link_json);
    self::assertPoolIsConsistent($link_json);
    $link_equals = \array_values(\array_filter($link_json['props']['link'], fn (array $s): bool => ($s['adapter']['id'] ?? NULL) === 'equals'))[0];
    $link_then = \array_values(\array_filter($link_equals['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'then'))[0];
    $link_template = self::staticTemplateOf($link_json, $link_then);
    self::assertSame('static:field_item:link', $link_template['source']['sourceType']);
    self::assertSame('uri', $link_template['textProperty']);
    // The comparison of the same adapter is typed and stored as text.
    $link_comparison = \array_values(\array_filter($link_equals['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'comparison'))[0];
    self::assertSame(['sourceType' => 'static:field_item:string', 'value' => NULL, 'expression' => 'ℹ︎string␟value'], self::staticTemplateOf($link_json, $link_comparison)['source']);
    self::assertNull(self::staticTemplateOf($link_json, $link_comparison)['textProperty']);

    // Even where no datetime fields exist — the `user` bundle — Date
    // conversion is offered: the always-populated created/changed timestamps
    // are datetime data too. The `access`/`login` timestamps are not
    // offered: they are optional while this prop is REQUIRED, and an
    // anonymous visitor may not view them.
    $user_json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/user/user/sdc.canvas_test_sdc.heading"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );
    self::assertIsArray($user_json);
    self::assertPoolIsConsistent($user_json);
    $user_text_adapters = \array_values(\array_filter($user_json['props']['text'], fn (array $s): bool => \array_key_exists('adapter', $s)));
    $user_text_adapter_labels = \array_column($user_text_adapters, 'label');
    self::assertContains('Date conversion', $user_text_adapter_labels);
    self::assertContains('Equals', $user_text_adapter_labels);
    $user_format_date = \array_values(\array_filter($user_text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'format_date'))[0];
    $user_date_input = \array_values(\array_filter($user_format_date['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'date'))[0];
    $user_date_candidates = self::candidatesOf($user_json, $user_date_input);
    $user_date_candidate_labels = \array_column($user_date_candidates, 'label');
    self::assertContains('Created', $user_date_candidate_labels);
    self::assertContains('Changed', $user_date_candidate_labels);
    self::assertNotContains('Last access', $user_date_candidate_labels);
    self::assertNotContains('Last login', $user_date_candidate_labels);
    foreach ($user_date_candidates as $candidate) {
      self::assertArrayNotHasKey('adapter', $candidate['source']);
    }
    // Nor does any other input offer a field of the account that an anonymous
    // visitor may not view: its email addresses, its status, its last access.
    $user_equals = \array_values(\array_filter($user_text_adapters, fn (array $s): bool => $s['adapter']['id'] === 'equals'))[0];
    $user_value_input = \array_values(\array_filter($user_equals['adapter']['inputs'], fn (array $i): bool => $i['name'] === 'value'))[0];
    self::assertSame(
      ['Name', 'Picture → Alternative text', 'Picture → Title', 'Picture → URI → Root-relative file URL', 'Picture → URI', 'Picture', 'Created', 'Changed'],
      \array_column(self::candidatesOf($user_json, $user_value_input), 'label'),
    );
  }

  /**
   * Tests the prop source preview endpoint.
   *
   * @see \Drupal\canvas\Controller\ApiUiContentTemplateControllers::previewPropSource()
   */
  public function testPreviewPropSource(): void {
    // TRICKY: noon, two days before the current day. `unix_to_date` outputs
    // the date in UTC, and Relative date counts a date in days from the
    // current day in the current time zone. Noon falls on the same day in
    // both, at any time this test runs.
    $two_days_ago = (new \DateTimeImmutable('today noon'))->getTimestamp() - 2 * 86400;
    $node = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node')->create([
      'type' => 'article',
      'title' => 'Hello world',
      'created' => $two_days_ago,
    ]);
    $node->save();
    $url = Url::fromUri("base:/canvas/api/v0/ui/content_template/prop-source-preview/node/" . $node->id());

    // An adapted prop source combining an entity field input and a static
    // literal input.
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => 'adapter:combine',
          'adapterInputs' => [
            'text_1' => [
              'sourceType' => 'static:field_item:string',
              'expression' => 'ℹ︎string␟value',
              'value' => 'Published: ',
            ],
            'text_2' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
            ],
            'separator' => [
              'sourceType' => 'static:field_item:string',
              'expression' => 'ℹ︎string␟value',
              'value' => '',
            ],
          ],
        ],
      ],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => 'Published: Hello world', 'maxAge' => NULL], $json);

    // The same value as the editor writes it: the literal text is one
    // pattern, with a placeholder for the field.
    $composed_with_pattern = [
      'sourceType' => 'adapter:combine',
      'adapterInputs' => [
        'pattern' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
          'value' => 'Published: {1} {{draft}}',
        ],
        'text_1' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
        ],
      ],
    ];
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => ['source' => $composed_with_pattern],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => 'Published: Hello world {draft}', 'maxAge' => NULL], $json);
    // A pattern that does not match its inputs is a configuration error.
    $composed_with_pattern['adapterInputs']['pattern']['value'] = 'Published: {1} by {2}';
    $response = $this->makeApiRequest('POST', $url, [
      RequestOptions::JSON => ['source' => $composed_with_pattern],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(422, $response->getStatusCode(), (string) $response->getBody());
    $this->assertSame(['errors' => [['message' => 'The `pattern` input of the `combine` adapter references `{2}`, which requires the `text_2` input to be configured.', 'path' => ['combine', 'pattern']]]], \json_decode((string) $response->getBody(), TRUE));

    // A chained adapter: created (UNIX timestamp) → date string → relative,
    // with the transform of the Canvas Time-Based Transforms module.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_adapters_time']);
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => [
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
      ],
    ], 200, NULL, NULL, NULL, NULL);
    // The value says for how long it is accurate: at most until the next day.
    self::assertIsArray($json);
    $this->assertSame('2 days ago', $json['value']);
    self::assertIsInt($json['maxAge']);
    self::assertGreaterThan(0, $json['maxAge']);
    self::assertLessThanOrEqual(86400, $json['maxAge']);

    // A transform of the tree that fails is located by its path: each
    // transform on the way to it and the input that holds the next, outermost
    // first, then the failing input. The message does not repeat the path.
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => 'adapter:fallback',
          'adapterInputs' => [
            'value' => [
              'sourceType' => 'adapter:combine',
              'adapterInputs' => [
                'pattern' => [
                  'sourceType' => 'static:field_item:string',
                  'expression' => 'ℹ︎string␟value',
                  'value' => '{1} items',
                ],
                'text_1' => [
                  'sourceType' => 'adapter:format_number',
                  'adapterInputs' => [
                    'number' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
                    ],
                  ],
                ],
              ],
            ],
            'default' => [
              'sourceType' => 'static:field_item:string',
              'expression' => 'ℹ︎string␟value',
              'value' => 'None',
            ],
          ],
        ],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    $this->assertSame(['errors' => [['message' => 'The `number` input must be a number.', 'path' => ['fallback', 'value', 'combine', 'text_1', 'format_number', 'number']]]], $json);

    // An invalid configuration: a structured error, not a 500.
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => 'adapter:nonexistent',
          'adapterInputs' => [],
        ],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    self::assertIsArray($json);
    self::assertStringContainsString('does not exist', $json['errors'][0]['message']);
    // The adapter is not known: no transform of the tree failed.
    $this->assertSame([], $json['errors'][0]['path']);

    // A missing `source` key. (Bypass the OpenAPI request validator, which
    // would reject this test-only invalid request in dev environments before
    // the controller sees it.)
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => ['no_source' => TRUE],
      RequestOptions::HEADERS => ['X-NO-OPENAPI-VALIDATION' => '1'],
    ], 400, NULL, NULL, NULL, NULL);
    $this->assertSame(['errors' => ['The request body must contain a `source` key with a prop source array representation.']], $json);

    // When the request names the targeted component prop, the evaluated value
    // is validated against it, like when storing the component tree. Only the
    // targeted prop is validated: the component's other required props are
    // not reported as missing.
    $title_with_fallback = [
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => [
        'value' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝title␞␟value',
        ],
        'default' => [
          'sourceType' => 'static:field_item:string',
          'expression' => 'ℹ︎string␟value',
          'value' => 'primary',
        ],
      ],
    ];
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $title_with_fallback,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'text'],
      ],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => 'Hello world', 'maxAge' => NULL], $json);
    // The `style` prop is an enum that does not contain the evaluated value:
    // an error rather than a preview of a value that cannot be stored.
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $title_with_fallback,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    self::assertIsArray($json);
    self::assertCount(1, $json['errors']);
    self::assertStringContainsString('enumeration', $json['errors'][0]['message']);
    // The targeted prop does not accept the value: the value as a whole.
    $this->assertSame([], $json['errors'][0]['path']);
    // A literal the source can output unchanged is validated too, even when
    // this entity evaluates to another input: `else` is not in the enum.
    $literal = static fn (string $value): array => [
      'sourceType' => 'static:field_item:string',
      'expression' => 'ℹ︎string␟value',
      'value' => $value,
    ];
    $style_by_title = [
      'sourceType' => 'adapter:equals',
      'adapterInputs' => [
        'value' => $title_with_fallback['adapterInputs']['value'],
        'comparison' => $literal('Hello world'),
        'then' => $literal('primary'),
        'else' => $literal('tertiary'),
      ],
    ];
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $style_by_title,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    self::assertIsArray($json);
    self::assertCount(1, $json['errors']);
    self::assertStringContainsString('enumeration', $json['errors'][0]['message']);
    // The targeted prop does not accept the value: the value as a whole.
    $this->assertSame([], $json['errors'][0]['path']);
    $style_by_title['adapterInputs']['else'] = $literal('secondary');
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $style_by_title,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => 'primary', 'maxAge' => NULL], $json);
    // Every output of a Mapping is such a literal: the output of a case that
    // this entity does not match is validated too.
    $style_by_case = [
      'sourceType' => 'adapter:mapping',
      'adapterInputs' => [
        'value' => $title_with_fallback['adapterInputs']['value'],
        'case_1' => $literal('Hello world'),
        'output_1' => $literal('primary'),
        'case_3' => $literal('Another title'),
        'output_3' => $literal('tertiary'),
        'default' => $literal('secondary'),
      ],
    ];
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $style_by_case,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    self::assertIsArray($json);
    self::assertCount(1, $json['errors']);
    self::assertStringContainsString('enumeration', $json['errors'][0]['message']);
    // The targeted prop does not accept the value: the value as a whole.
    $this->assertSame([], $json['errors'][0]['path']);
    $style_by_case['adapterInputs']['output_3'] = $literal('secondary');
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $style_by_case,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => 'primary', 'maxAge' => NULL], $json);
    // A case is stored with its output: a structural error, like any other.
    unset($style_by_case['adapterInputs']['output_3']);
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $style_by_case,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.heading', 'prop_name' => 'style'],
      ],
    ], 422, NULL, NULL, NULL, NULL);
    $this->assertSame(['errors' => [['message' => 'The `case_3` input of the `mapping` adapter requires the `output_3` input to be configured.', 'path' => ['mapping', 'case_3']]]], $json);
    // A target that does not exist.
    $json = $this->assertExpectedResponse('POST', $url, [
      RequestOptions::JSON => [
        'source' => $title_with_fallback,
        'target' => ['component_id' => 'sdc.canvas_test_sdc.nope', 'prop_name' => 'text'],
      ],
    ], 400, NULL, NULL, NULL, NULL);
    $this->assertSame(['errors' => ['The `target` key must refer to an existing version of a component that defines its inputs using JSON Schema.']], $json);

    // An entity is previewed as its label, but only if the current user may
    // view it. This holds for an entity referenced by the host entity as well
    // as for one referenced by a static prop source, whose target the client
    // controls.
    $node_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage('node');
    $inaccessible = $node_storage->create([
      'type' => 'article',
      'title' => 'Secret',
      'status' => 0,
      'uid' => $this->limitedPermissionsUser->id(),
    ]);
    $inaccessible->save();
    $referencing = $node_storage->create([
      'type' => 'article',
      'title' => 'Referencing',
      'uid' => $this->limitedPermissionsUser->id(),
      'field_tags' => [$node->id(), $inaccessible->id()],
    ]);
    $referencing->save();
    $referencing_url = Url::fromUri("base:/canvas/api/v0/ui/content_template/prop-source-preview/node/" . $referencing->id());
    $json = $this->assertExpectedResponse('POST', $referencing_url, [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝field_tags␞␟entity',
        ],
      ],
    ], 200, NULL, NULL, NULL, NULL);
    $this->assertSame(['value' => ['Hello world', NULL], 'maxAge' => NULL], $json);
    foreach ([[$node, 'Hello world'], [$inaccessible, NULL]] as [$referenced, $expected_value]) {
      $json = $this->assertExpectedResponse('POST', $url, [
        RequestOptions::JSON => [
          'source' => [
            'sourceType' => 'static:field_item:entity_reference',
            'expression' => 'ℹ︎entity_reference␟entity',
            'value' => ['target_id' => $referenced->id()],
            'sourceTypeSettings' => ['storage' => ['target_type' => 'node']],
          ],
        ],
      ], 200, NULL, NULL, NULL, NULL);
      $this->assertSame(['value' => $expected_value, 'maxAge' => NULL], $json);
    }

    // Access denial is a 403, not an invalid configuration (422). (Assert only
    // status and body: cacheability debug headers on POST error responses
    // vary by core version.)
    // 1. Evaluating traverses into an entity the current user may not view:
    // the author of this node is another user, and the current user lacks the
    // permission to view user profiles.
    $response = $this->makeApiRequest('POST', $referencing_url, [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝name␞␟value',
        ],
      ],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(403, $response->getStatusCode(), (string) $response->getBody());
    $json = \json_decode((string) $response->getBody(), TRUE);
    self::assertIsArray($json);
    self::assertStringContainsString('Access denied to entity while evaluating expression', $json['errors'][0]);
    // 2. The current user may not view the host entity.
    $response = $this->makeApiRequest('POST', Url::fromUri("base:/canvas/api/v0/ui/content_template/prop-source-preview/node/" . $inaccessible->id()), [
      RequestOptions::JSON => ['source' => $title_with_fallback],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(403, $response->getStatusCode(), (string) $response->getBody());
    // 3. Evaluating reads a field the current user may not view: users may
    // view their own account, but not its `init` field.
    \assert($this->loggedInUser instanceof AccountInterface);
    $own = $node_storage->create([
      'type' => 'article',
      'title' => 'Own',
      'uid' => $this->loggedInUser->id(),
    ]);
    $own->save();
    $response = $this->makeApiRequest('POST', Url::fromUri("base:/canvas/api/v0/ui/content_template/prop-source-preview/node/" . $own->id()), [
      RequestOptions::JSON => [
        'source' => [
          'sourceType' => PropSource::EntityField->value,
          'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝init␞␟value',
        ],
      ],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(403, $response->getStatusCode(), (string) $response->getBody());

    // A structurally malformed adapted prop source is a configuration error.
    $response = $this->makeApiRequest('POST', $url, [
      RequestOptions::JSON => ['source' => ['sourceType' => 'adapter:combine', 'adapterInputs' => 'malformed']],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(422, $response->getStatusCode(), (string) $response->getBody());
    $this->assertSame(['errors' => [['message' => 'The adapter inputs must be a mapping of input names to prop sources.', 'path' => []]]], \json_decode((string) $response->getBody(), TRUE));

    // An unexpected failure (here: an expression that cannot be parsed) is a
    // 500 with a generic message: the internal error message, which can
    // contain server paths, is logged instead.
    $response = $this->makeApiRequest('POST', $url, [
      RequestOptions::JSON => ['source' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'garbage']],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(500, $response->getStatusCode(), (string) $response->getBody());
    $this->assertSame(['message' => 'The prop source could not be evaluated due to an unexpected error.'], \json_decode((string) $response->getBody(), TRUE));

    // Without the necessary permission: 403. (Assert only status and body:
    // cacheability debug headers on POST error responses vary by core
    // version.)
    $this->drupalLogin($this->limitedPermissionsUser);
    $response = $this->makeApiRequest('POST', $url, [
      RequestOptions::JSON => ['source' => ['sourceType' => 'adapter:is_set', 'adapterInputs' => []]],
      RequestOptions::HEADERS => ['X-CSRF-Token' => $this->drupalGet('session/token')],
    ]);
    $this->assertSame(403, $response->getStatusCode());
    $json = \json_decode((string) $response->getBody(), TRUE);
    $this->assertSame(['errors' => [\sprintf("The '%s' permission is required.", ContentTemplate::ADMIN_PERMISSION)]], $json);
  }

  public static function providerSuggestPropSources(): \Generator {
    $choice_article_title = [
      'source' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:article␝title␞␟value'],
      'label' => "Title",
    ];
    $choice_article_image = [
      'source' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}'],
      'label' => "Silly image 🤡",
    ];
    $choice_article_author_name = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝name␞␟value',
      ],
      'label' => 'Name',
    ];
    $choice_article_author_picture_alt = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
      ],
      'label' => 'Alternative text',
    ];
    $choice_article_author_picture_title = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝user_picture␞␟title',
      ],
      'label' => 'Title',
    ];
    $choice_article_revision_user_name = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟entity␜␜entity:user␝name␞␟value',
      ],
      'label' => 'Name',
    ];
    $choice_article_revision_user_picture_alt = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟alt',
      ],
      'label' => 'Alternative text',
    ];
    $choice_article_revision_user_picture_title = [
      'source' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟title',
      ],
      'label' => 'Title',
    ];
    $hash_for_choice = fn (array $choice) =>  \hash('xxh64', $choice['source']['expression']);

    yield 'a simple primitive example (sdc.canvas_test_sdc.heading, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.heading',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'text' => [
          ['id' => $hash_for_choice($choice_article_title)] + $choice_article_title,
        ],
        'style' => [],
        'element' => [],
      ],
    ];
    yield 'a simple primitive example (sdc.canvas_test_sdc.heading, entity:user:user)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.heading',
      'content_entity_type_id' => 'user',
      'bundle' => 'user',
      'expected' => [
        'text' => [
          [
            'id' => '67f45d35294a49e0',
            'source' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝name␞␟value',
            ],
            'label' => 'Name',
          ],
        ],
        'style' => [],
        'element' => [],
      ],
    ];

    yield 'a propless example (sdc.canvas_test_sdc.druplicon, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.druplicon',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [],
    ];
    yield 'a propless example (sdc.canvas_test_sdc.druplicon, entity:user:user)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.druplicon',
      'content_entity_type_id' => 'user',
      'bundle' => 'user',
      'expected' => [],
    ];

    yield 'a simple object example (sdc.canvas_test_sdc.image-required-with-example, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.image-required-with-example',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'image' => [
          ['id' => $hash_for_choice($choice_article_image)] + $choice_article_image,
        ],
      ],
    ];
    yield 'an OPTIONAL simple object example (sdc.canvas_test_sdc.image-optional-with-example, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.image-optional-with-example',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'image' => [
          ['id' => $hash_for_choice($choice_article_image)] + $choice_article_image,
          [
            'items' => [
              [
                'items' => [
                  [
                    'id' => '0bded99fb661deb7',
                    'source' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Authored by',
          ],
          [
            'items' => [
              [
                'items' => [
                  [
                    'id' => '32b7fa7b2bad34a6',
                    'source' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Revision user',
          ],
        ],
      ],
    ];
    yield 'a simple object example (sdc.canvas_test_sdc.image-required-with-example, entity:user:user)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.image-required-with-example',
      'content_entity_type_id' => 'user',
      'bundle' => 'user',
      'expected' => [
        'image' => [],
      ],
    ];
    yield 'an OPTIONAL simple object example (sdc.canvas_test_sdc.image-optional-with-example, entity:user:user)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.image-optional-with-example',
      'content_entity_type_id' => 'user',
      'bundle' => 'user',
      'expected' => [
        'image' => [
          [
            'id' => '57e3db5a8919b50e',
            'source' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:user␝user_picture␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            'label' => 'Picture',
          ],
        ],
      ],
    ];

    yield 'an OPTIONAL array of strings example (sdc.canvas_test_sdc.tags, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.tags',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'tags' => [
          [
            'items' => [
              [
                'id' => '6f972dac9b3e8954',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_screenshots␞␟alt',
                ],
                'label' => 'Alternative text',
              ],
              [
                'id' => '1138e38cc9e6b7dd',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_screenshots␞␟title',
                ],
                'label' => 'Title',
              ],
            ],
            'label' => 'field_screenshots',
          ],
          [
            'items' => [
              [
                'items' => [
                  [
                    'id' => '563f6a4e0001da4c',
                    'source' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝field_tags␞␟entity␜␜entity:node␝title␞␟value',
                    ],
                    'label' => 'Title',
                  ],
                ],
                'label' => 'Content',
              ],
            ],
            'label' => 'Tags',
          ],
        ],
      ],
    ];

    yield 'an array of object values example (sdc.canvas_test_sdc.image-gallery, entity:node:article)' => [
      'component_config_entity_id' => 'sdc.canvas_test_sdc.image-gallery',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'caption' => [
          ['id' => $hash_for_choice($choice_article_title)] + $choice_article_title,
          [
            'items' => [
              [
                'id' => '82ec95693bc89080',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟alt',
                ],
                'label' => "Alternative text",
              ],
              [
                'id' => '1409e675864fd2e6',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟title',
                ],
                'label' => "Title",
              ],
            ],
            'label' => 'Silly image 🤡',
          ],
          [
            'items' => [
              [
                'items' => [
                  ['id' => $hash_for_choice($choice_article_author_name)] + $choice_article_author_name,
                  [
                    'items' => [
                      ['id' => $hash_for_choice($choice_article_author_picture_alt)] + $choice_article_author_picture_alt,
                      ['id' => $hash_for_choice($choice_article_author_picture_title)] + $choice_article_author_picture_title,
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Authored by',
          ],
          [
            'items' => [
              [
                'items' => [
                  ['id' => $hash_for_choice($choice_article_revision_user_name)] + $choice_article_revision_user_name,
                  [
                    'items' => [
                      ['id' => $hash_for_choice($choice_article_revision_user_picture_alt)] + $choice_article_revision_user_picture_alt,
                      ['id' => $hash_for_choice($choice_article_revision_user_picture_title)] + $choice_article_revision_user_picture_title,
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Revision user',
          ],
        ],
        'images' => [
          [
            'id' => '441f35fe6e2feefd',
            "source" => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝field_screenshots␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}',
            ],
            'label' => "field_screenshots",
          ],
        ],
      ],
    ];

    yield 'a simple code component with link prop (js.canvas_test_code_components_with_link_prop, entity:node:article)' => [
      'component_config_entity_id' => 'js.canvas_test_code_components_with_link_prop',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [
        'text' => [
          ['id' => $hash_for_choice($choice_article_title)] + $choice_article_title,
          [
            'items' => [
              [
                'id' => '82ec95693bc89080',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟alt',
                ],
                'label' => "Alternative text",
              ],
              [
                'id' => '1409e675864fd2e6',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟title',
                ],
                'label' => "Title",
              ],
            ],
            'label' => 'Silly image 🤡',
          ],
          [
            'items' => [
              [
                'items' => [
                  ['id' => $hash_for_choice($choice_article_author_name)] + $choice_article_author_name,
                  [
                    'items' => [
                      ['id' => $hash_for_choice($choice_article_author_picture_alt)] + $choice_article_author_picture_alt,
                      ['id' => $hash_for_choice($choice_article_author_picture_title)] + $choice_article_author_picture_title,
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Authored by',
          ],
          [
            'items' => [
              [
                'items' => [
                  ['id' => $hash_for_choice($choice_article_revision_user_name)] + $choice_article_revision_user_name,
                  [
                    'items' => [
                      ['id' => $hash_for_choice($choice_article_revision_user_picture_alt)] + $choice_article_revision_user_picture_alt,
                      ['id' => $hash_for_choice($choice_article_revision_user_picture_title)] + $choice_article_revision_user_picture_title,
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
            ],
            'label' => 'Revision user',
          ],
        ],
        'link' => [
          [
            'id' => '4999dcb72722c69a',
            'source' => [
              'sourceType' => PropSource::EntityField->value,
              'expression' => 'ℹ︎␜entity:node:article␝field_silly_image␞␟src_with_alternate_widths',
            ],
            'label' => 'Silly image 🤡',
          ],
          [
            'items' => [
              [
                'items' => [
                  [
                    'id' => '134a8de6cbb83338',
                    'source' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
              [
                'id' => '40aec6943bb1f70a',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝uid␞␟url',
                ],
                'label' => 'URL',
              ],
            ],
            'label' => 'Authored by',
          ],
          [
            'items' => [
              [
                'items' => [
                  [
                    'id' => '5b16c0771fff7364',
                    'source' => [
                      'sourceType' => PropSource::EntityField->value,
                      'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟entity␜␜entity:user␝user_picture␞␟src_with_alternate_widths',
                    ],
                    'label' => 'Picture',
                  ],
                ],
                'label' => 'User',
              ],
              [
                'id' => 'f406165063d98f55',
                'source' => [
                  'sourceType' => PropSource::EntityField->value,
                  'expression' => 'ℹ︎␜entity:node:article␝revision_uid␞␟url',
                ],
                'label' => 'URL',
              ],
            ],
            'label' => 'Revision user',
          ],
          [
            'id' => '51af7eb3ee57c3a5',
            'source' => [
              'sourceType' => PropSource::HostEntityUrl->value,
              'absolute' => FALSE,
            ],
            'label' => 'Relative URL',
          ],
        ],
      ],
    ];

    yield 'a simple code component with no props (js.canvas_test_code_components_with_no_props, entity:node:article)' => [
      'component_config_entity_id' => 'js.canvas_test_code_components_with_no_props',
      'content_entity_type_id' => 'node',
      'bundle' => 'article',
      'expected' => [],
    ];
  }

  /**
 * Tests suggest prop sources client errors.
 */
  #[TestWith(["a/b/c", 404, "The component c does not exist."])]
  #[TestWith(["a/b/sdc.canvas_test_sdc.image", 404, "The `a` content entity type does not exist."])]
  #[TestWith(["node/b/sdc.canvas_test_sdc.image", 404, "The `node` content entity type does not have a `b` bundle."])]
  #[TestWith(["node/article/block.user_login_block", 400, "Only components that define their inputs using JSON Schema and use fields to populate their inputs are currently supported."])]
  public function testSuggestPropSourcesClientErrors(string $trail, int $expected_status_code, string $expected_error_message): void {
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri('base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/' . $trail),
      request_options: [],
      expected_status: $expected_status_code,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: "UNCACHEABLE (no cacheability)",
    );
    $this->assertSame(['errors' => [$expected_error_message]], $json);

    // When performing the same request without the necessary permission,
    // expect a 403 with a message stating which permission is needed.
    // Testing this for each client error case proves no information is divulged
    // to unauthorized requests. Note also that Page Cache accelerates these.
    $this->drupalLogin($this->limitedPermissionsUser);
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri('base:/canvas/api/v0/ui/content_template/suggestions/prop-sources/' . $trail),
      request_options: [],
      expected_status: Response::HTTP_FORBIDDEN,
      expected_cache_contexts: ['user.permissions'],
      expected_cache_tags: ['4xx-response', 'http_response'],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (403)',
    );
    $this->assertSame(['errors' => [\sprintf("The '%s' permission is required.", ContentTemplate::ADMIN_PERMISSION)]], $json);
  }

  public function testSuggestPreviewContentEntities(): void {
    $content_entity_type_id = 'node';
    $bundle = 'article';

    // There are no entities, so we get an empty list.
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'http_response',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );
    $this->assertSame([], $json);

    // As soon as we create some, we are going to return those.
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage($content_entity_type_id);
    for ($i = 1; $i <= 5; ++$i) {
      $entity_storage->create([
        'title' => 'Entity ' . $i,
        'type' => $bundle,
        'changed' => \time() - ($i * 15000),
      ])->save();
    }

    $expected = [
      1 => ['id' => '1', 'label' => 'Entity 1', 'editUrl' => '/node/1/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      2 => ['id' => '2', 'label' => 'Entity 2', 'editUrl' => '/node/2/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      3 => ['id' => '3', 'label' => 'Entity 3', 'editUrl' => '/node/3/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      4 => ['id' => '4', 'label' => 'Entity 4', 'editUrl' => '/node/4/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      5 => ['id' => '5', 'label' => 'Entity 5', 'editUrl' => '/node/5/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
    ];
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . ':4',
        $content_entity_type_id . ':5',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );
    $this->assertSame($expected, $json);

    // Just because there is a new node doesn't MISS the cache and returns the new one.
    $entity_storage->create([
      'title' => 'Entity LAST',
      'type' => $bundle,
      'changed' => \time() - 5000,
    ])->save();
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . ':4',
        $content_entity_type_id . ':5',
        $content_entity_type_id . ':6',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );
    $expected = [6 => ['id' => '6', 'label' => 'Entity LAST', 'editUrl' => '/node/6/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL]] + $expected;
    $this->assertSame($expected, $json);

    /** @var \Drupal\node\NodeInterface $updated_entity */
    $updated_entity = $entity_storage->load(3);
    $updated_entity->setTitle('Updated article')
      ->save();
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . ':4',
        $content_entity_type_id . ':5',
        $content_entity_type_id . ':6',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );
    $expected = [
      3 => ['id' => '3', 'label' => 'Updated article', 'editUrl' => '/node/3/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      6 => ['id' => '6', 'label' => 'Entity LAST', 'editUrl' => '/node/6/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      1 => ['id' => '1', 'label' => 'Entity 1', 'editUrl' => '/node/1/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      2 => ['id' => '2', 'label' => 'Entity 2', 'editUrl' => '/node/2/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      4 => ['id' => '4', 'label' => 'Entity 4', 'editUrl' => '/node/4/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      5 => ['id' => '5', 'label' => 'Entity 5', 'editUrl' => '/node/5/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
    ];
    $this->assertSame($expected, $json);

    // Test with unpublished content entities - they should also appear in the list.
    $entity_storage->create([
      'title' => 'Unpublished Entity 1',
      'type' => $bundle,
      'status' => 0,
      'changed' => \time() + 5000,
    ])->save();
    $entity_storage->create([
      'title' => 'Unpublished Entity 2',
      'type' => $bundle,
      'status' => 0,
      'changed' => \time() + 10000,
    ])->save();
    // Test the 10-entity limit: create additional entities to exceed the limit.
    // The oldest entities (by changed time) should be excluded from the response.
    $entity_storage->create([
      'title' => 'New Entity 9',
      'type' => $bundle,
      'status' => 1,
      'changed' => \time() + 15000,
    ])->save();
    $entity_storage->create([
      'title' => 'New Entity 10',
      'type' => $bundle,
      'status' => 1,
      'changed' => \time() + 20000,
    ])->save();
    $entity_storage->create([
      'title' => 'New Entity 11',
      'type' => $bundle,
      'status' => 1,
      'changed' => \time() + 25000,
    ])->save();

    // Unpublished entities should be included in the response.
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':10',
        $content_entity_type_id . ':11',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . ':4',
        $content_entity_type_id . ':6',
        $content_entity_type_id . ':7',
        $content_entity_type_id . ':8',
        $content_entity_type_id . ':9',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (poor cacheability)',
    );
    // Expected should now include the unpublished nodes and exclude
    // the oldest ones to maintain the 10-entity limit.
    $expected = [
      11 => ['id' => '11', 'label' => 'New Entity 11', 'editUrl' => '/node/11/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      10 => ['id' => '10', 'label' => 'New Entity 10', 'editUrl' => '/node/10/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      9 => ['id' => '9', 'label' => 'New Entity 9', 'editUrl' => '/node/9/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      8 => ['id' => '8', 'label' => 'Unpublished Entity 2', 'editUrl' => '/node/8/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      7 => ['id' => '7', 'label' => 'Unpublished Entity 1', 'editUrl' => '/node/7/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      3 => ['id' => '3', 'label' => 'Updated article', 'editUrl' => '/node/3/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      6 => ['id' => '6', 'label' => 'Entity LAST', 'editUrl' => '/node/6/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      1 => ['id' => '1', 'label' => 'Entity 1', 'editUrl' => '/node/1/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      2 => ['id' => '2', 'label' => 'Entity 2', 'editUrl' => '/node/2/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      4 => ['id' => '4', 'label' => 'Entity 4', 'editUrl' => '/node/4/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
    ];
    $this->assertSame($expected, $json);

    // Exposing a slot on the bundle's `full` template makes its entities
    // editable in Canvas, like the "Edit in Canvas" entity operation.
    $component = Component::load('sdc.canvas_test_sdc.props-slots');
    \assert($component instanceof Component);
    $host_uuid = '414f6e2e-fa5f-4e37-b0c2-8a4bcb2b573b';
    $this->createComponentTreeField($content_entity_type_id, $bundle, 'canvas_slot_main');
    ContentTemplate::create([
      'content_entity_type_id' => $content_entity_type_id,
      'content_entity_type_bundle' => $bundle,
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [
        [
          'uuid' => $host_uuid,
          'component_id' => 'sdc.canvas_test_sdc.props-slots',
          'component_version' => $component->getActiveVersion(),
          'inputs' => ['heading' => 'Host'],
        ],
      ],
      'exposed_slots' => [
        'canvas_slot_main' => [
          'component_uuid' => $host_uuid,
          'slot_name' => 'the_body',
          'label' => 'Main content',
        ],
      ],
    ])->setStatus(TRUE)->save();
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: ['user'],
      expected_cache_tags: [
        'config:canvas.content_template.node.article.full',
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':10',
        $content_entity_type_id . ':11',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . ':4',
        $content_entity_type_id . ':6',
        $content_entity_type_id . ':7',
        $content_entity_type_id . ':8',
        $content_entity_type_id . ':9',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (poor cacheability)',
    );
    \assert(\is_array($json));
    $this->assertSame(
      \array_map(static fn (int|string $id): string => "/canvas/editor/node/$id", \array_keys($expected)),
      \array_values(\array_column($json, 'canvasUrl')),
    );
  }

  /**
   * Tests that users without 'view own unpublished content' permission cannot see unpublished content.
   */
  public function testSuggestPreviewWithoutUnpublishedPermission(): void {
    $content_entity_type_id = 'node';
    $bundle = 'article';

    // Create a user WITHOUT 'view own unpublished content' permission.
    $user_without_permission = $this->createUser([
      ContentTemplate::ADMIN_PERMISSION,
      'edit any article content',
    ]);
    \assert($user_without_permission instanceof UserInterface);

    // Create published and unpublished content entities.
    $entity_storage = $this->container->get(EntityTypeManagerInterface::class)->getStorage($content_entity_type_id);

    // Create published entities.
    for ($i = 1; $i <= 3; ++$i) {
      $entity_storage->create([
        'title' => 'Published Entity ' . $i,
        'type' => $bundle,
        'status' => 1,
        'uid' => $user_without_permission->id(),
        'changed' => \time() - $i * 1000,
      ])->save();
    }

    // Create unpublished entities owned by the user.
    for ($i = 1; $i <= 2; ++$i) {
      $entity_storage->create([
        'title' => 'Unpublished Entity ' . $i,
        'type' => $bundle,
        'status' => 0,
        'uid' => $user_without_permission->id(),
        'changed' => \time() + $i * 1000,
      ])->save();
    }

    // Login as the user without 'view own unpublished content' permission.
    $this->drupalLogin($user_without_permission);

    // Request the preview suggestions.
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'config:core.extension',
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );

    // Only published entities should be returned,
    // unpublished entities 4 and 5 should NOT be included.
    $expected = [
      1 => ['id' => '1', 'label' => 'Published Entity 1', 'editUrl' => '/node/1/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      2 => ['id' => '2', 'label' => 'Published Entity 2', 'editUrl' => '/node/2/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
      3 => ['id' => '3', 'label' => 'Published Entity 3', 'editUrl' => '/node/3/edit', 'canvasUrl' => NULL, 'manageFieldsUrl' => NULL],
    ];
    $this->assertSame($expected, $json);

    // With Field UI, a user who may administer the bundle's fields but not
    // edit its content gets the "Manage fields" URL and no edit URL.
    $this->container->get(ModuleInstallerInterface::class)->install(['field_ui']);
    $field_administrator = $this->createUser([
      ContentTemplate::ADMIN_PERMISSION,
      'administer node fields',
    ]);
    \assert($field_administrator instanceof UserInterface);
    $this->drupalLogin($field_administrator);
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: Url::fromUri("base:/canvas/api/v0/ui/content_template/suggestions/preview/$content_entity_type_id/$bundle"),
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: [
        'user.node_grants:view',
        'user.permissions',
      ],
      expected_cache_tags: [
        'content_template_list',
        'entity_bundles',
        'entity_field_info',
        'http_response',
        $content_entity_type_id . ':1',
        $content_entity_type_id . ':2',
        $content_entity_type_id . ':3',
        $content_entity_type_id . '_list:' . $bundle,
      ],
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'MISS',
    );
    $manage_fields_url = '/admin/structure/types/manage/article/fields';
    $this->assertSame([
      1 => ['id' => '1', 'label' => 'Published Entity 1', 'editUrl' => NULL, 'canvasUrl' => NULL, 'manageFieldsUrl' => $manage_fields_url],
      2 => ['id' => '2', 'label' => 'Published Entity 2', 'editUrl' => NULL, 'canvasUrl' => NULL, 'manageFieldsUrl' => $manage_fields_url],
      3 => ['id' => '3', 'label' => 'Published Entity 3', 'editUrl' => NULL, 'canvasUrl' => NULL, 'manageFieldsUrl' => $manage_fields_url],
    ], $json);
  }

  /**
   * The `search` module's node view modes, removed as of Drupal 11.4.
   *
   * Drupal 11.4 moved node-specific search functionality out of the Search
   * module, including the `search_index` and `search_result` view modes. They
   * were moved into a new `search_node` submodule, which this test does
   * install.
   *
   * @return array<string, array{label: string, hasTemplate: bool}>
   *
   * @see https://www.drupal.org/node/3587564
   * @see https://www.drupal.org/node/3590298
   */
  private static function expectSearchViewModesOnDrupal113(): array {
    if (version_compare(\Drupal::VERSION, '11.4', '>=')) {
      return [];
    }
    return [
      'search_index' => [
        'label' => 'Search index',
        'hasTemplate' => FALSE,
      ],
      'search_result' => [
        'label' => 'Search result highlighting input',
        'hasTemplate' => FALSE,
      ],
    ];
  }

  public function testViewModesList(): void {
    $view_modes_url = Url::fromUri('base:/canvas/api/v0/ui/content_template/view_modes');

    // 1. Test endpoint response when no Template entities are available.
    $json = $this->assertExpectedResponse(
      method: 'GET',
      url: $view_modes_url,
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );

    // All View Modes for Article bundle are returned, no ContentTemplates exist.
    // entity_test has no non-default view modes so it does not appear.
    self::assertEquals([
      'node' => [
        'article' => [
          'teaser' => [
            'label' => 'Teaser',
            'hasTemplate' => FALSE,
          ],
          'full' => [
            'label' => 'Full content',
            'hasTemplate' => FALSE,
          ],
          'rss' => [
            'label' => 'RSS',
            'hasTemplate' => FALSE,
          ],
          ...self::expectSearchViewModesOnDrupal113(),
        ],
      ],
      'user' => [
        'user' => [
          'compact' => [
            'label' => 'Compact',
            'hasTemplate' => FALSE,
          ],
          'full' => [
            'label' => 'User account',
            'hasTemplate' => FALSE,
          ],
        ],
      ],
    ], $json);

    $template_data = [
      'id' => 'node.article.full',
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => 'article',
      'content_entity_type_view_mode' => 'full',
      'component_tree' => [],
    ];

    // 2. Create ContentTemplate for Full View Mode of Article bundle.
    $template = ContentTemplate::create($template_data);
    $template->save();

    // 3. Test endpoint response, validate Full View Mode `hasTemplate` property of TRUE.
    $json = self::assertExpectedResponse(
      method: 'GET',
      url: $view_modes_url,
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );

    self::assertEquals([
      'node' => [
        'article' => [
          'teaser' => [
            'label' => 'Teaser',
            'hasTemplate' => FALSE,
          ],
          'full' => [
            'label' => 'Full content',
            'hasTemplate' => TRUE,
          ],
          'rss' => [
            'label' => 'RSS',
            'hasTemplate' => FALSE,
          ],
          ...self::expectSearchViewModesOnDrupal113(),
        ],
      ],
      'user' => [
        'user' => [
          'compact' => [
            'label' => 'Compact',
            'hasTemplate' => FALSE,
          ],
          'full' => [
            'label' => 'User account',
            'hasTemplate' => FALSE,
          ],
        ],
      ],
    ], $json);

    // 4. Create ContentTemplate for Teaser View Mode.
    $template_data['content_entity_type_view_mode'] = 'teaser';
    $template_data['id'] = 'node.article.teaser';
    $template = ContentTemplate::create($template_data);
    $template->save();

    // 5. Test endpoint response, validate Full and Teaser View Modes have `hasTemplate` property values of TRUE.
    $json = self::assertExpectedResponse(
      method: 'GET',
      url: $view_modes_url,
      request_options: [],
      expected_status: Response::HTTP_OK,
      expected_cache_contexts: NULL,
      expected_cache_tags: NULL,
      expected_page_cache: 'UNCACHEABLE (request policy)',
      expected_dynamic_page_cache: 'UNCACHEABLE (no cacheability)',
    );

    self::assertEquals([
      'node' => [
        'article' => [
          'teaser' => [
            'label' => 'Teaser',
            'hasTemplate' => TRUE,
          ],
          'full' => [
            'label' => 'Full content',
            'hasTemplate' => TRUE,
          ],
          'rss' => [
            'label' => 'RSS',
            'hasTemplate' => FALSE,
          ],
          ...self::expectSearchViewModesOnDrupal113(),
        ],
      ],
      'user' => [
        'user' => [
          'compact' => [
            'label' => 'Compact',
            'hasTemplate' => FALSE,
          ],
          'full' => [
            'label' => 'User account',
            'hasTemplate' => FALSE,
          ],
        ],
      ],
    ], $json);
  }

}
