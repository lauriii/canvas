<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ShapeMatcher;

use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\ShapeMatcher\AdapterCatalog;
use Drupal\canvas_test_adapters_alter\TruncateAtCharacterAdapter;
use Drupal\Core\Datetime\Entity\DateFormat;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * The editor learns what it needs about each adapter from its declarations.
 *
 * @see \Drupal\canvas\ShapeMatcher\AdapterCatalog
 * @see ui/tests/vitest/fixtures/adapterCatalog.ts
 */
#[CoversClass(AdapterCatalog::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[RunTestsInSeparateProcesses]
final class AdapterCatalogTest extends CanvasKernelTestBase {

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['canvas_adapters_extra', 'canvas_adapters_time', 'canvas_test_adapters'];

  public function testCatalog(): void {
    $this->installConfig(['system']);
    DateFormat::create(['id' => 'story_date', 'label' => 'Story date', 'pattern' => 'F j, Y'])->save();
    $catalog = $this->container->get(AdapterCatalog::class)->build();

    // Every installed adapter, by ID: those of Canvas, of its submodules and
    // of another module alike.
    $this->assertSame([
      'build_url', 'calculate', 'combine', 'compare', 'contains', 'date_condition', 'day_count', 'days_from_today',
      'equals', 'fallback', 'format_date', 'format_number', 'image_apply_style', 'image_extract_url',
      'image_url_rel_to_abs', 'is_set', 'mapping', 'plural', 'relative_date', 'text_length', 'truncate', 'unix_to_date', 'when_set',
    ], \array_keys($catalog));

    // An adapter of another module gets the editor of a condition from its
    // declarations: its input labels and description, the labels of its
    // values, its default and its operators.
    $this->assertSame([
      'label' => 'Text length',
      'inputs' => [
        'text' => ['label' => 'Text'],
        'comparison' => [
          'label' => 'Comparison',
          'enumLabels' => ['shorter_than' => 'Shorter than', 'longer_than' => 'Longer than'],
          'default' => 'shorter_than',
        ],
        'length' => ['label' => 'Number of characters', 'description' => 'Counted in characters, not bytes.'],
        'then' => ['label' => 'Then', 'branch' => TRUE],
        'else' => ['label' => 'Else', 'branch' => TRUE],
      ],
      'condition' => [
        'weight' => 0,
        'operand' => 'length',
        'operators' => [
          'shorter_than' => ['label' => 'is shorter than', 'settings' => ['comparison' => 'shorter_than'], 'fieldKinds' => ['text']],
          'longer_than' => ['label' => 'is longer than', 'settings' => ['comparison' => 'longer_than'], 'fieldKinds' => ['text']],
        ],
      ],
    ], $catalog['text_length']);

    // A transform of another module, which is not a condition, gets the
    // generic editor: its labels, its description, the labels of the values
    // of its setting and its default.
    $this->assertSame([
      'label' => 'Shorten text',
      'inputs' => [
        'text' => ['label' => 'Text'],
        'length' => ['label' => 'Maximum length', 'description' => 'In characters, including the ending.'],
        'ending' => [
          'label' => 'Ending',
          'enumLabels' => ['ellipsis' => 'Ellipsis (…)', 'none' => 'None'],
          'default' => 'ellipsis',
        ],
      ],
    ], $catalog['truncate']);

    // An operator that decides the operand, and one for every kind of field.
    // It is also what a new condition on a checkbox starts with.
    $this->assertSame(['label' => 'is on', 'settings' => ['negate' => FALSE], 'operandValue' => 'true', 'fieldKinds' => ['boolean'], 'defaultFor' => ['boolean']], $catalog['equals']['condition']['operators']['is_on']);
    $this->assertSame(['date'], $catalog['date_condition']['condition']['operators']['is_past']['defaultFor']);
    $this->assertSame(['number'], $catalog['compare']['condition']['operators']['greater_than']['defaultFor']);
    $this->assertSame(['label' => 'is set', 'settings' => ['negate' => FALSE]], $catalog['when_set']['condition']['operators']['is_set']);
    // The conditions in the order in which a new condition tries them.
    $weights = \array_map(static fn (array $entry): int => $entry['condition']['weight'], \array_filter($catalog, static fn (array $entry): bool => isset($entry['condition'])));
    \asort($weights);
    $this->assertSame(['is_set', 'when_set', 'equals', 'contains', 'compare', 'date_condition', 'text_length'], \array_keys($weights));

    // The field conversions, in the order in which the field menu tries them.
    $conversions = \array_filter($catalog, static fn (array $entry): bool => isset($entry['fieldConversion']));
    \uasort($conversions, static fn (array $a, array $b): int => $a['fieldConversion']['weight'] <=> $b['fieldConversion']['weight']);
    $this->assertSame(['fallback', 'format_date', 'format_number', 'equals', 'is_set', 'mapping'], \array_keys($conversions));
    $this->assertSame([
      'weight' => -50,
      'forProp' => 'text',
      'fields' => 'any',
      'literals' => ['format' => 'medium'],
      'opensPanel' => TRUE,
      'appliesAtOnceFor' => ['number'],
    ], $catalog['format_date']['fieldConversion']);
    $this->assertSame('Is set', $catalog['is_set']['fieldConversion']['hint']);

    // The format of Date conversion lists the date formats of the site that
    // are meant for display, by label, after Relative date, which is a
    // choice of it.
    $this->assertSame([
      ['adapter' => 'relative_date', 'label' => 'Relative ("2 days ago")'],
      ['value' => 'long', 'label' => 'Default long date'],
      ['value' => 'medium', 'label' => 'Default medium date'],
      ['value' => 'short', 'label' => 'Default short date'],
      ['value' => 'story_date', 'label' => 'Story date'],
    ], $catalog['format_date']['inputs']['format']['choices']);
    $this->assertSame(['adapter' => 'format_date', 'input' => 'format'], $catalog['relative_date']['choiceOf']);

    // The editors of numbered inputs, the defaults that depend on another
    // input, and an input that only applies to some values of another.
    $this->assertSame('pattern', $catalog['combine']['editor']);
    $this->assertSame('pairs', $catalog['mapping']['editor']);
    $this->assertSame([
      'label' => 'Thousands separator',
      'description' => 'Per language: the separator of the language of the page.',
      'enumLabels' => ['language' => 'Per language', 'comma' => 'Comma', 'period' => 'Period', 'space' => 'Space', 'apostrophe' => 'Apostrophe', 'none' => 'None'],
      'default' => 'language',
      'defaultWhen' => ['decimal_separator' => ['comma' => 'period', 'period' => 'comma']],
    ], $catalog['format_number']['inputs']['thousands_separator']);
    $this->assertSame(['thousands_separator' => ['comma' => 'period', 'period' => 'comma']], $catalog['format_number']['inputs']['decimal_separator']['defaultWhen']);
    // The text of a plural has a form per plural form of the site's default
    // language: two without the Locale module, which knows the others.
    $this->assertSame(['Singular form', 'First plural form'], $catalog['plural']['inputs']['forms']['pluralForms']);
    $this->assertSame(['condition' => ['within_next', 'within_last']], $catalog['date_condition']['inputs']['days']['appliesWhen']);
    // An input without a declared label is named by its name in words.
    $this->assertSame(['label' => 'Text 2'], $catalog['combine']['inputs']['text_2']);
    $this->assertSame(['label' => 'Output 20', 'branch' => TRUE], $catalog['mapping']['inputs']['output_20']);
  }

  /**
   * A site alters the adapters with hook_canvas_adapter_manager_info_alter().
   *
   * @see hook_canvas_adapter_manager_info_alter()
   * @see \Drupal\canvas_test_adapters_alter\Hook\CanvasTestAdaptersAlterHooks
   */
  public function testAlter(): void {
    $this->enableModules(['canvas_test_adapters_alter']);
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $adapter_manager->clearCachedDefinitions();
    $catalog = $this->container->get(AdapterCatalog::class)->build();

    // The editor shows the labels that the alter set. The rest of the
    // declarations is kept: the description of the relabeled input, the
    // other inputs and their order.
    $this->assertSame([
      'label' => 'Trim text',
      'inputs' => [
        'text' => ['label' => 'Text'],
        'length' => ['label' => 'Characters', 'description' => 'In characters, including the ending.'],
        'ending' => [
          'label' => 'Ending',
          'enumLabels' => ['ellipsis' => 'Ellipsis (…)', 'none' => 'None'],
          'default' => 'ellipsis',
        ],
      ],
    ], $catalog['truncate']);
    $this->assertSame(['type' => 'integer', 'minimum' => 1], $adapter_manager->createInstance('truncate')->getInputs()['length']->schema);

    // The swapped class adapts what is stored for the adapter. A content
    // template still depends on the module that declares the adapter, not
    // on the one that altered it.
    $this->assertInstanceOf(TruncateAtCharacterAdapter::class, $adapter_manager->createInstance('truncate'));
    $source = PropSource::parse([
      'sourceType' => 'adapter:truncate',
      'adapterInputs' => [
        'text' => ['sourceType' => 'static:field_item:string', 'value' => 'Canvas adapters', 'expression' => 'ℹ︎string␟value'],
        'length' => ['sourceType' => 'static:field_item:integer', 'value' => 10, 'expression' => 'ℹ︎integer␟value'],
      ],
    ]);
    $this->assertSame('Canvas ad…', $source->evaluate(NULL, is_required: FALSE)->value);
    $this->assertSame(['canvas_test_adapters'], \array_values(\array_diff($source->calculateDependencies()['module'], ['canvas'])));

    // A removed adapter is not offered, and a stored transform that uses it
    // does not parse.
    $this->assertArrayNotHasKey('text_length', $catalog);
    $this->assertArrayHasKey('truncate', $catalog);
    try {
      PropSource::parse(['sourceType' => 'adapter:text_length', 'adapterInputs' => []]);
      $this->fail('A transform of a removed adapter parsed.');
    }
    catch (\LogicException $e) {
      $this->assertSame('The `text_length` adapter does not exist.', $e->getMessage());
    }
  }

}
