<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit;

use Drupal\Tests\UnitTestCase;
use PHPUnit\Framework\Attributes\Depends;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Yaml\Yaml;

/**
 * Tests Dx Route Consistency.
 *
 * @see canvas.routing.yml
 * @see openapi.yml
 * @see docs/settings.md
 */
#[Group('canvas')]
final class DxRouteConsistencyTest extends UnitTestCase {

  public function testRoutingYmlDx(): array {
    $routes = Yaml::parseFile(__DIR__ . '/../../../canvas.routing.yml');
    \assert(\is_array($routes));

    // All route definitions must be alphabetically ordered.
    $actual_routes_order = \array_keys($routes);
    $expected_routers_order = $actual_routes_order;
    sort($expected_routers_order);
    $this->assertSame($expected_routers_order, $actual_routes_order);

    // All Canvas API routes must:
    // - have a `path` that starts with '/canvas/api/v0/'
    // - specify `methods`.
    $canvas_api_routes = array_filter($routes, fn ($k) => str_starts_with($k, 'canvas.api.'), ARRAY_FILTER_USE_KEY);
    foreach ($canvas_api_routes as $canvas_api_route_name => $canvas_api_route) {
      $this->assertStringStartsWith('/canvas/api/v0/', $canvas_api_route['path'], "`$canvas_api_route_name` route path starts with '/canvas/api/v0/'." . print_r($canvas_api_route, TRUE));
      $this->assertArrayHasKey('methods', $canvas_api_route, "`$canvas_api_route_name` route definition specifies `methods`.");
    }

    return $canvas_api_routes;
  }

  /**
   * Tests authentication required permission.
   */
  #[Depends('testRoutingYmlDx')]
  public function testAuthenticationRequiredPermission(array $canvas_api_routes): void {
    // Routes that are intentionally public: they return only data already
    // exposed to anonymous users (e.g. via drupalSettings on public pages),
    // so they use `_access: 'TRUE'` instead of `_canvas_authentication_required`.
    $public_routes = [
      'canvas.api.site_data',
    ];
    foreach ($canvas_api_routes as $canvas_api_route_name => $canvas_api_route) {
      if (\in_array($canvas_api_route_name, $public_routes, TRUE)) {
        $this->assertSame('TRUE', $canvas_api_route['requirements']['_access'] ?? NULL, "`$canvas_api_route_name` is listed as public and must declare `_access: 'TRUE'`.");
        continue;
      }
      $this->assertArrayHasKey('_canvas_authentication_required', $canvas_api_route['requirements'], "`$canvas_api_route_name` needs to include the _canvas_authentication_required requirement. This is needed to provide useful errors for attempts to access the route unauthenticated. Intentionally public routes must be added to \$public_routes instead.");
    }
  }

  /**
 * Tests open api completeness.
 */
  #[Depends('testRoutingYmlDx')]
  public function testOpenApiCompleteness(array $canvas_api_routes): void {
    // Map Canvas API route definitions keyed by route name to being keyed by path
    // and method, with the path resolved where possible.
    $route_defined_canvas_api_operations = self::resolveRouteDefinitionsToOperations($canvas_api_routes);
    $route_defined_canvas_api_operations = self::includeDynamicPersonalizationPaths($route_defined_canvas_api_operations);

    $normalized_route_defined_canvas_api_operations = self::ignoreDynamicPathPartNames($route_defined_canvas_api_operations);
    // Note: while routes were already guaranteed to be alphabetically sorted,
    // after resolving static path parts that may no longer be true.
    ksort($normalized_route_defined_canvas_api_operations);

    // Extract OpenAPI operations per path to the same key structure as above,
    // but with an OpenAPI operation spec as values.
    $openapi = Yaml::parseFile(__DIR__ . '/../../../openapi.yml');
    $normalized_openapi_paths = self::ignoreDynamicPathPartNames($openapi['paths']);
    $normalized_openapi_defined_operations = [];
    foreach ($normalized_openapi_paths as $path => $path_spec) {
      foreach (['DELETE', 'GET', 'PATCH', 'POST'] as $method) {
        if (\array_key_exists(strtolower($method), $path_spec)) {
          $normalized_openapi_defined_operations["$path $method"] = $path_spec[strtolower($method)];
        }
      }
    }
    $this->assertSame(\array_keys($normalized_route_defined_canvas_api_operations), \array_keys($normalized_openapi_defined_operations), 'OpenAPI path and operation specs exist for every Canvas API route, and appear in alphabetical order.');
  }

  /**
   * Tests that docs/settings.md lists every setting in a config schema.
   *
   * Each `config_object` has a "## `config name`" heading, and each of its
   * key paths is the first cell of a table row under that heading, in
   * backticks. A key path named elsewhere in the section does not count.
   * Nested mappings are listed by their leaf key paths (for example
   * `experimental.styles`); sequences are listed by their own key path only.
   * Schemas are read from Canvas, its submodules, and their submodules.
   */
  public function testSettingsRoster(): void {
    $root = __DIR__ . '/../../..';
    $schema_files = [
      ...glob($root . '/config/schema/*.schema.yml') ?: [],
      ...glob($root . '/modules/*/config/schema/*.schema.yml') ?: [],
      ...glob($root . '/modules/*/modules/*/config/schema/*.schema.yml') ?: [],
    ];
    $this->assertNotEmpty($schema_files);
    $expected = [];
    foreach ($schema_files as $schema_file) {
      $schema = Yaml::parseFile($schema_file);
      \assert(\is_array($schema));
      foreach ($schema as $config_name => $definition) {
        if (\is_array($definition) && ($definition['type'] ?? NULL) === 'config_object') {
          $expected[$config_name] = self::collectKeyPaths($definition['mapping'] ?? []);
        }
      }
    }
    $this->assertNotEmpty($expected);

    // Split the doc into sections, keyed by the config name of each heading.
    $doc = file_get_contents($root . '/docs/settings.md');
    \assert(\is_string($doc));
    $parts = preg_split('/^## `([^`]+)`$/m', $doc, -1, PREG_SPLIT_DELIM_CAPTURE);
    \assert(\is_array($parts));
    $sections = [];
    for ($i = 1; $i < \count($parts); $i += 2) {
      $sections[$parts[$i]] = $parts[$i + 1];
    }

    $this->assertEqualsCanonicalizing(\array_keys($expected), \array_keys($sections), 'docs/settings.md has one "## `<config name>`" heading per config_object in a config schema, and no others.');
    foreach ($expected as $config_name => $key_paths) {
      foreach ($key_paths as $key_path) {
        $this->assertMatchesRegularExpression('/^\| `' . preg_quote($key_path, '/') . '` \|/m', $sections[$config_name], "docs/settings.md has a table row for `$config_name:$key_path` under the `$config_name` heading.");
      }
    }
  }

  /**
   * Collects the key paths of a config schema mapping, down to its leaves.
   *
   * @param array<string, array<string, mixed>> $mapping
   *   The `mapping` of a config schema definition.
   * @param string $prefix
   *   The key path of the mapping itself, with a trailing period.
   *
   * @return list<string>
   *   The key paths. A nested `mapping` contributes its leaves, not itself.
   */
  private static function collectKeyPaths(array $mapping, string $prefix = ''): array {
    $key_paths = [];
    foreach ($mapping as $key => $definition) {
      $key_paths = [
        ...$key_paths,
        ...(isset($definition['mapping'])
          ? self::collectKeyPaths($definition['mapping'], "$prefix$key.")
          : ["$prefix$key"]),
      ];
    }
    return $key_paths;
  }

  private static function resolveRouteDefinitionsToOperations(array $routes_by_name): array {
    $operations = [];

    foreach ($routes_by_name as $route) {
      // Resolve each route to all of its operations. Keys are "<path> <method>"
      // and values are route definitions.
      // @see https://swagger.io/docs/specification/v3_0/paths-and-operations/#operations
      $original_path = $route['path'];
      $operations_for_route = [];
      foreach ($route['methods'] as $method) {
        $operations_for_route[$original_path . ' ' . $method] = $route;
      }

      // Determine static path parts corresponding to route requirements. These
      // need to be resolved, to account for e.g. different request/response
      // body schemas for each config entity type supported by a route.
      // @see https://symfony.com/doc/current/routing.html#route-parameters
      $static_path_part_requirements = \array_keys(array_filter(
        $route['requirements'] ?? [],
          // Ignore special parameters.
          // @see https://symfony.com/doc/current/routing.html#special-parameters
          fn(string $req_name) => !str_starts_with($req_name, '_'),
        ARRAY_FILTER_USE_KEY,
      ));

      // No need to resolve: add the operations for the route.
      // Unlike other paths documented in openapi.yml, the openapi.yml does not
      // have a separate paths for each of the possible config entity types for
      // `canvas_config_entity_type_id` under `requirements`.
      if (empty($static_path_part_requirements) || $original_path === '/canvas/api/v0/config/auto-save/{canvas_config_entity_type_id}/{canvas_config_entity}') {
        $operations = [...$operations, ...$operations_for_route];
        continue;
      }

      $operations_to_resolve = \array_keys($operations_for_route);
      foreach ($static_path_part_requirements as $req_name) {
        $req_value = $route['requirements'][$req_name];

        $possible_values = match (str_starts_with($req_value, '(')) {
          // Parse a list of possible values, which in a Symfony route
          // definition looks like this: `(a|b|c|d)`.
          TRUE => explode('|', substr($req_value, 1, -1)),
          // Otherwise, it's a single allowed value.
          FALSE => $req_value,
        };
        $temp = [];
        foreach ($possible_values as $possible_value) {
          $temp = [
            ...$temp,
            ...str_replace('{' . $req_name . '}', $possible_value, $operations_to_resolve),
          ];
        }
        $operations_to_resolve = $temp;
      }
      $operations_for_route = array_fill_keys($operations_to_resolve, $route);

      // Resolving completed: add the operations for the route.
      $operations = [...$operations, ...$operations_for_route];
    }

    ksort($operations);

    return $operations;
  }

  /**
   * Simplifies `{…}` path parts to just `{}`.
   *
   * The route parameter syntax in *.routing.yml and openapi.yml is similar:
   * both use curly braces. But their contents differ:
   * - in the *.routing.yml file, they may be named in a particular way to
   *   use ParamConverters, or to closely match Drupal internals
   * - in the openapi.yml file are intended for human readers that do not need
   *   to know Drupal internals
   * So: strip their contents to allow for simple comparisons.
   * For example, both `/canvas/api/some/path/{id1}/{id2}` and
   * `/canvas/api/some/path/{id1}` become `/canvas/api/some/path/{}`.
   */
  private static function ignoreDynamicPathPartNames(array $array_with_paths_as_keys): array {
    return array_combine(
      // @phpstan-ignore-next-line
      \array_map(
        fn (string $path) => preg_replace('/\{.*\}/', '{}', $path),
        \array_keys($array_with_paths_as_keys),
      ),
      array_values($array_with_paths_as_keys)
    );
  }

  /**
   * Adds personalization routes.
   *
   * For simplicity, we define personalization paths in openapi, but they are
   * added in Drupal by using a route subscriber.
   * So: statically add these here for now to avoid failures.
   */
  private static function includeDynamicPersonalizationPaths(array $array_with_paths_as_keys): array {
    $routes = array_merge($array_with_paths_as_keys, [
      '/canvas/api/v0/config/segment GET' => ['methods' => ['GET']],
      '/canvas/api/v0/config/segment POST' => ['methods' => ['POST']],
      '/canvas/api/v0/config/segment/{segment} GET' => ['methods' => ['GET']],
      '/canvas/api/v0/config/segment/{segment} PATCH' => ['methods' => ['PATCH']],
      '/canvas/api/v0/config/segment/{segment} DELETE' => ['methods' => ['DELETE']],
    ]);
    ksort($routes);
    return $routes;
  }

}
