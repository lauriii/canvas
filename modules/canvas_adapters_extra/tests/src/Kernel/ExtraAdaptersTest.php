<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas_adapters_extra\Kernel;

// cspell:ignore Aalert Cevil Fjavascript NULLSAFE

use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\AdapterInterface;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\canvas\PropSource\AdaptedPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas_adapters_extra\Plugin\Adapter\BuildUrlAdapter;
use Drupal\canvas_adapters_extra\Plugin\Adapter\CalculateAdapter;
use Drupal\Core\Extension\ModuleExtensionList;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\Tests\canvas\Kernel\CanvasKernelTestBase;
use Drupal\Tests\user\Traits\UserCreationTrait;
use Drupal\user\Entity\User;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

/**
 * Tests Calculate and Build URL, the transforms of this module.
 *
 * Each adapter is exercised through the real
 * `PropSource::parse()->evaluate()` path, i.e. exactly as stored component
 * trees evaluate it.
 *
 * @see \Drupal\Tests\canvas\Kernel\Plugin\Adapter\Phase1AdapterPluginsTest
 */
#[CoversClass(CalculateAdapter::class)]
#[CoversClass(BuildUrlAdapter::class)]
#[Group('canvas')]
#[Group('canvas_data_model')]
#[RunTestsInSeparateProcesses]
final class ExtraAdaptersTest extends CanvasKernelTestBase {

  use UserCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected static $modules = ['canvas_adapters_extra', 'field'];

  /**
   * The classes of Canvas that an adapter of another module may use.
   *
   * They are the classes of Canvas that are marked `@api`.
   *
   * @see docs/prop-adapters.md, "The adapter API"
   */
  private const array ADAPTER_API = [
    'Drupal\canvas\Plugin\Adapter\Adapter',
    'Drupal\canvas\Plugin\Adapter\AdapterInput',
    'Drupal\canvas\Plugin\Adapter\AdapterCondition',
    'Drupal\canvas\Plugin\Adapter\ConditionOperator',
    'Drupal\canvas\Plugin\Adapter\FieldConversion',
    'Drupal\canvas\Plugin\Adapter\AdapterInterface',
    'Drupal\canvas\Plugin\Adapter\AdapterBase',
    'Drupal\canvas\PropExpressions\StructuredData\EvaluationResult',
    'Drupal\canvas\Exception\AdapterInputException',
  ];

  /**
   * The methods of the classes of the adapter API that only Canvas calls.
   */
  private const array INTERNAL_METHODS = [
    'numberAsText',
    'validateConformanceToJsonSchemaType',
    'getOutputSchema',
    'getEnumLabels',
    'getCandidateSchemas',
    'prefixPath',
    'find',
  ];

  /**
   * Builds the array representation of a static string prop source.
   */
  private static function staticString(string $value): array {
    return [
      'sourceType' => 'static:field_item:string',
      'value' => $value,
      'expression' => 'ℹ︎string␟value',
    ];
  }

  /**
   * Builds the array representation of a static integer prop source.
   */
  private static function staticInteger(int $value): array {
    return [
      'sourceType' => 'static:field_item:integer',
      'value' => $value,
      'expression' => 'ℹ︎integer␟value',
    ];
  }

  /**
   * Builds the array representation of a static number prop source.
   */
  private static function staticNumber(float $value): array {
    return [
      'sourceType' => 'static:field_item:float',
      'value' => $value,
      'expression' => 'ℹ︎float␟value',
    ];
  }

  /**
   * The adapters, how they match prop shapes, and what depends on them.
   *
   * The module is written with the adapter API only: its code names no other
   * class of Canvas and calls no method that only Canvas calls. The adapter
   * API is what Canvas marks `@api`.
   *
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::calculateDependencies()
   */
  public function testDeclarations(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $ids = [CalculateAdapter::PLUGIN_ID, BuildUrlAdapter::PLUGIN_ID];
    foreach ($ids as $id) {
      $this->assertSame('canvas_adapters_extra', $adapter_manager->getDefinition($id)['provider'], $id);
    }
    // Calculate matches number props, Build URL the URL props that accept a
    // path. Neither matches another shape.
    $matched_ids = fn (array $schema): array => \array_values(\array_intersect(
      \array_map(fn (AdapterInterface $a): string => $a->getPluginId(), $adapter_manager->getDefinitionsByOutputSchema($schema)),
      $ids,
    ));
    $this->assertSame(['calculate'], $matched_ids(['type' => 'number']));
    $this->assertSame(['build_url'], $matched_ids(['type' => 'string', 'format' => 'uri-reference']));
    foreach ([['type' => 'integer'], ['type' => 'string'], ['type' => 'string', 'format' => 'uri']] as $schema) {
      $this->assertSame([], $matched_ids($schema), (string) \json_encode($schema));
    }

    // Settings offer no field, and no literal is translatable: an operation
    // and the parts of a URL are the same in every language.
    $declared = function (string $id, string $property) use ($adapter_manager): array {
      $adapter = $adapter_manager->createInstance($id);
      \assert($adapter instanceof AdapterInterface);
      return \array_keys(\array_filter($adapter->getInputs(), static fn (AdapterInput $input): bool => $input->$property));
    };
    $this->assertSame(['operation'], $declared('calculate', 'setting'));
    $this->assertSame(['prefix', 'suffix'], $declared('build_url', 'setting'));
    $this->assertSame([], $declared('calculate', 'translatable'));
    $this->assertSame([], $declared('build_url', 'translatable'));

    // A transform that uses one of them depends on this module, also when it
    // is nested: uninstalling the module removes what cannot be evaluated
    // without it.
    $build_url = ['sourceType' => 'adapter:build_url', 'adapterInputs' => ['value' => self::staticString('a'), 'prefix' => self::staticString('/')]];
    $this->assertContains('canvas_adapters_extra', PropSource::parse($build_url)->calculateDependencies()['module']);
    $dependencies = PropSource::parse([
      'sourceType' => 'adapter:fallback',
      'adapterInputs' => ['value' => $build_url, 'default' => self::staticString('/')],
    ])->calculateDependencies();
    $this->assertContains('canvas', $dependencies['module']);
    $this->assertContains('canvas_adapters_extra', $dependencies['module']);

    // The code of the module uses the adapter API only.
    $module_path = $this->container->get(ModuleExtensionList::class)->getPath('canvas_adapters_extra');
    $files = \glob($module_path . '/src/Plugin/Adapter/*.php');
    \assert(\is_array($files));
    $this->assertCount(2, $files);
    foreach ($files as $file) {
      $tokens = \PhpToken::tokenize((string) \file_get_contents($file));
      $previous = NULL;
      foreach ($tokens as $token) {
        if ($token->is([T_WHITESPACE, T_COMMENT, T_DOC_COMMENT])) {
          continue;
        }
        if ($token->is([T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED])) {
          $name = \ltrim($token->text, '\\');
          if (\str_starts_with($name, 'Drupal\canvas\\')) {
            $this->assertContains($name, self::ADAPTER_API, \basename($file));
          }
          $this->assertFalse(\str_starts_with($name, 'Drupal\canvas_') && !\str_starts_with($name, 'Drupal\canvas_adapters_extra\\'), "$name in " . \basename($file));
        }
        if ($token->is(T_STRING) && $previous?->is([T_OBJECT_OPERATOR, T_NULLSAFE_OBJECT_OPERATOR, T_DOUBLE_COLON])) {
          $this->assertNotContains($token->text, self::INTERNAL_METHODS, \basename($file));
        }
        $previous = $token;
      }
    }

    // The adapter API is what Canvas marks `@api`, and nothing else is: no
    // other class of Canvas or of its submodules. The methods of these
    // classes that only Canvas calls are marked `@internal`, and so is each
    // adapter of Canvas and of its submodules (a plugin, whose class is not
    // API).
    $canvas_path = $this->container->get(ModuleExtensionList::class)->getPath('canvas');
    $marked_api = [];
    $adapter_classes = 0;
    $files = [];
    foreach ([$canvas_path . '/src', ...(\glob($canvas_path . '/modules/*/src') ?: [])] as $directory) {
      $files = [...$files, ...new \RegexIterator(new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($directory, \FilesystemIterator::SKIP_DOTS)), '/\.php$/')];
    }
    foreach ($files as $file) {
      $code = (string) \file_get_contents((string) $file);
      // The docblock of a class is not indented; the one of a method is.
      if (\preg_match('/^ \* @api$/m', $code) === 1) {
        \preg_match('/^namespace (.+);$/m', $code, $namespace);
        $marked_api[] = $namespace[1] . '\\' . \basename((string) $file, '.php');
      }
      if (\preg_match('#/\*\*((?:(?!\*/).)*)\*/\n\#\[Adapter\(#s', $code, $docblock) === 1) {
        $adapter_classes++;
        $this->assertStringContainsString("\n * @internal\n", $docblock[1], (string) $file);
      }
    }
    $this->assertEqualsCanonicalizing(self::ADAPTER_API, $marked_api);
    $this->assertGreaterThanOrEqual(21, $adapter_classes);
    $internal_methods = [];
    foreach (self::ADAPTER_API as $class) {
      $reflection = new \ReflectionClass($class);
      $this->assertStringNotContainsString('@internal', (string) $reflection->getDocComment(), $class);
      foreach (self::INTERNAL_METHODS as $method) {
        if ($reflection->hasMethod($method) && $reflection->getMethod($method)->getDeclaringClass()->getName() === $class) {
          $this->assertStringContainsString('@internal', (string) $reflection->getMethod($method)->getDocComment(), "$class::$method");
          $internal_methods[] = $method;
        }
      }
    }
    $this->assertEqualsCanonicalizing(self::INTERNAL_METHODS, $internal_methods);
  }

  /**
   * The values that the transforms output, and the settings they reject.
   */
  public function testAdapt(): void {
    $cases = [
      // Calculate.
      'calculate: add, without floating point noise' => ['calculate', ['a' => self::staticNumber(0.1), 'operation' => self::staticString('add'), 'b' => self::staticNumber(0.2)], 0.3],
      'calculate: subtract' => ['calculate', ['a' => self::staticInteger(120), 'operation' => self::staticString('subtract'), 'b' => self::staticInteger(50)], 70.0],
      'calculate: multiply' => ['calculate', ['a' => self::staticInteger(3), 'operation' => self::staticString('multiply'), 'b' => self::staticNumber(2.5)], 7.5],
      'calculate: divide, rounded' => ['calculate', ['a' => self::staticInteger(10), 'operation' => self::staticString('divide'), 'b' => self::staticInteger(3)], 3.333333],
      'calculate: divide by zero' => ['calculate', ['a' => self::staticInteger(10), 'operation' => self::staticString('divide'), 'b' => self::staticInteger(0)], NULL],
      'calculate: minimum, numeric text' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('minimum'), 'b' => self::staticString('3.50')], 3.5],
      'calculate: maximum' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('maximum'), 'b' => self::staticNumber(3.5)], 7.0],
      'calculate: percent_difference' => ['calculate', ['a' => self::staticInteger(200), 'operation' => self::staticString('percent_difference'), 'b' => self::staticInteger(150)], 25.0],
      'calculate: percent_difference of zero' => ['calculate', ['a' => self::staticInteger(0), 'operation' => self::staticString('percent_difference'), 'b' => self::staticInteger(150)], NULL],
      'calculate: empty operand' => ['calculate', ['a' => self::staticInteger(7), 'operation' => self::staticString('maximum'), 'b' => self::staticString('')], NULL],
      // Build URL: the value is percent-encoded, the literal parts are not.
      'build_url: absolute URL' => ['build_url', ['value' => self::staticString('AB 12/x?&=#'), 'prefix' => self::staticString('https://example.com/cart/add?sku='), 'suffix' => self::staticString('&qty=1')], 'https://example.com/cart/add?sku=AB%2012%2Fx%3F%26%3D%23&qty=1'],
      'build_url: path, number' => ['build_url', ['value' => self::staticInteger(42), 'prefix' => self::staticString('/reviews/')], '/reviews/42'],
      // The value can neither leave the path, nor name another scheme or
      // host.
      'build_url: hostile value' => ['build_url', ['value' => self::staticString('/\\evil.example/../javascript:alert(1)'), 'prefix' => self::staticString('/')], '/%2F%5Cevil.example%2F..%2Fjavascript%3Aalert%281%29'],
      'build_url: empty value' => ['build_url', ['value' => self::staticString(''), 'prefix' => self::staticString('/reviews/')], NULL],
    ];
    foreach ($cases as $message => [$adapter_id, $adapter_inputs, $expected]) {
      $source = PropSource::parse([
        'sourceType' => "adapter:$adapter_id",
        'adapterInputs' => $adapter_inputs,
      ]);
      $this->assertInstanceOf(AdaptedPropSource::class, $source);
      // Prove serialization round-trips.
      $this->assertSame($source->toArray(), PropSource::parse(\json_decode((string) $source, TRUE))->toArray(), $message);
      $this->assertSame($expected, $source->evaluate(NULL, is_required: FALSE)->value, $message);
    }

    // An operation outside the list is rejected when parsing, also when the
    // transform is nested in another one.
    $source = [
      'sourceType' => 'adapter:calculate',
      'adapterInputs' => ['a' => self::staticInteger(1), 'operation' => self::staticString('power'), 'b' => self::staticInteger(2)],
    ];
    $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $source, 'default' => self::staticNumber(0)]];
    foreach ([$source, $nested] as $rejected_source) {
      try {
        PropSource::parse($rejected_source);
        $this->fail('Not rejected: ' . \json_encode($rejected_source));
      }
      catch (\LogicException $e) {
        $this->assertStringContainsString('The `operation` input of the `calculate` adapter does not accept its configured value: Does not have a value in the enumeration', $e->getMessage());
      }
    }
  }

  /**
   * Build URL: the literal parts must fix the scheme and the host.
   *
   * Checked when the prop source is parsed (a template is saved or imported)
   * and again when the adapter receives its inputs (a template is rendered).
   */
  public function testBuildUrlLiterals(): void {
    $adapter_manager = $this->container->get(AdapterManager::class);
    \assert($adapter_manager instanceof AdapterManager);
    $build_url = fn (array $inputs): array => [
      'sourceType' => 'adapter:build_url',
      'adapterInputs' => ['value' => self::staticString('a b')] + $inputs,
    ];
    $assert_rejected = function (array $source, string $expected_message): void {
      try {
        PropSource::parse($source);
        $this->fail('Not rejected: ' . \json_encode($source));
      }
      catch (\LogicException $e) {
        $this->assertStringContainsString($expected_message, $e->getMessage(), (string) \json_encode($source));
      }
    };

    $accepted_prefixes = [
      '/',
      '/cart/add?sku=',
      'https://example.com/',
      'http://example.com?sku=',
      'https://example.com#',
      'HTTPS://example.com:8443/cart/add?sku=',
    ];
    foreach ($accepted_prefixes as $prefix) {
      $source = PropSource::parse($build_url(['prefix' => self::staticString($prefix)]));
      $this->assertSame($prefix . 'a%20b', $source->evaluate(NULL, is_required: FALSE)->value);
    }

    $rejected_prefixes = [
      // Another scheme.
      'javascript:alert(1)',
      'JavaScript:alert(1)//',
      'data:text/html,',
      'mailto:',
      'ftp://example.com/',
      // Another host, by a protocol-relative URL. Browsers read a backslash
      // as a slash.
      '//evil.example/',
      '/\\evil.example/',
      '\\\\evil.example/',
      'https:\\\\evil.example/',
      // A host that the value would extend or replace.
      'https://example.com',
      'https://',
      'https://user@example.com/',
      'https://example.com@evil.example/',
      'https:///path',
      'https:example.com/',
      'http:/example.com/',
      // Characters that browsers remove before they read the scheme.
      "java\tscript:alert(1)",
      "\njavascript:alert(1)",
      ' /path/',
      "/path\0/",
      '/pa th/',
      "/path/\x7F",
      // Not a root-relative path.
      'cart/',
      '?sku=',
      '#',
      '',
    ];
    foreach ($rejected_prefixes as $prefix) {
      $assert_rejected($build_url(['prefix' => self::staticString($prefix)]), 'The `prefix` input of the `build_url` adapter must');
      // The adapter does not rely on the prop source having been validated.
      $adapter = $adapter_manager->createInstance('build_url');
      \assert($adapter instanceof AdapterInterface);
      try {
        $adapter->processInput('prefix', $prefix);
        $this->fail('Not rejected at evaluation: ' . \json_encode($prefix));
      }
      catch (\LogicException $e) {
        $this->assertStringContainsString('The `prefix` input of the `build_url` adapter must', $e->getMessage());
      }
    }

    foreach (["\n", ' ', '\\', "&a=\tb"] as $suffix) {
      $assert_rejected(
        $build_url(['prefix' => self::staticString('/cart/'), 'suffix' => self::staticString($suffix)]),
        'The `suffix` input of the `build_url` adapter must not contain spaces, control characters or backslashes.',
      );
    }

    // Only a literal populates the prefix and the suffix: a field value could
    // name any scheme or host.
    $field = ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'];
    $nested = ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $field, 'default' => self::staticString('/')]];
    foreach ([$field, $nested] as $not_literal) {
      $assert_rejected($build_url(['prefix' => $not_literal]), 'The `prefix` input of the `build_url` adapter must be a literal value.');
      $assert_rejected($build_url(['prefix' => self::staticString('/'), 'suffix' => $not_literal]), 'The `suffix` input of the `build_url` adapter must be a literal value.');
    }
    // Also when the transform is nested in another one.
    $assert_rejected(
      ['sourceType' => 'adapter:fallback', 'adapterInputs' => ['value' => $build_url(['prefix' => self::staticString('javascript:')]), 'default' => self::staticString('/')]],
      'The `prefix` input of the `build_url` adapter must',
    );
  }

  /**
   * Inputs populated by entity fields, also empty ones.
   *
   * An empty operand or value adapts to nothing, also for a required prop:
   * that is what a following Fallback step is for.
   *
   * @see \Drupal\Tests\canvas\Kernel\Plugin\Adapter\Phase1AdapterPluginsTest::testFieldInputs()
   */
  public function testFieldInputs(): void {
    $this->installEntitySchema('user');
    $this->installEntitySchema('path_alias');
    $this->setUpCurrentUser(permissions: ['access user profiles', 'administer users']);
    foreach (['field_rating' => 'float', 'field_stock' => 'integer'] as $field_name => $field_type) {
      FieldStorageConfig::create(['field_name' => $field_name, 'entity_type' => 'user', 'type' => $field_type])->save();
      FieldConfig::create(['field_name' => $field_name, 'entity_type' => 'user', 'bundle' => 'user'])->save();
    }
    // The optional `mail` and `field_stock` fields are empty.
    $user = User::create(['name' => 'John Doe', 'field_rating' => 4.8]);
    $user->save();
    // Evaluate what is stored, not what was just set.
    $user = User::load($user->id());
    \assert($user instanceof User);
    $field = fn (string $field_name): array => [
      'sourceType' => PropSource::EntityField->value,
      'expression' => "ℹ︎␜entity:user␝{$field_name}␞␟value",
    ];
    $evaluate = fn (string $adapter_id, array $adapter_inputs, bool $is_required): mixed => PropSource::parse([
      'sourceType' => "adapter:$adapter_id",
      'adapterInputs' => $adapter_inputs,
    ])->evaluate($user, $is_required)->value;

    $this->assertNull($evaluate('calculate', ['a' => $field('field_rating'), 'operation' => self::staticString('maximum'), 'b' => $field('field_stock')], FALSE));
    $this->assertSame(9.6, $evaluate('calculate', ['a' => $field('field_rating'), 'operation' => self::staticString('multiply'), 'b' => self::staticInteger(2)], TRUE));

    $this->assertNull($evaluate('build_url', ['value' => $field('mail'), 'prefix' => self::staticString('/contact?to=')], FALSE));
    $this->assertSame('/users/John%20Doe/reviews', $evaluate('build_url', ['value' => $field('name'), 'prefix' => self::staticString('/users/'), 'suffix' => self::staticString('/reviews')], TRUE));
    $this->assertSame('/users', $evaluate('fallback', [
      'value' => ['sourceType' => 'adapter:build_url', 'adapterInputs' => ['value' => $field('mail'), 'prefix' => self::staticString('/users/')]],
      'default' => self::staticString('/users'),
    ], TRUE));
  }

}
