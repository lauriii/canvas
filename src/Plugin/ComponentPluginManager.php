<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin;

use Drupal\canvas\JsonSchemaDefinitionsUriRetriever;
use Drupal\Component\Plugin\CategorizingPluginManagerInterface;
use Drupal\Core\Theme\ComponentPluginManager as CoreComponentPluginManager;
use JsonSchema\Constraints\BaseConstraint;
use JsonSchema\SchemaStorage;

/**
 * @todo Remove this once Canvas relies on a Drupal core version that includes https://www.drupal.org/i/3352063.
 * @internal
 */
class ComponentPluginManager extends CoreComponentPluginManager implements CategorizingPluginManagerInterface {

  const MAXIMUM_RECURSION_LEVEL = 10;

  /**
   * JSON schema storage utility used for resolving references.
   */
  protected SchemaStorage $schemaStorage;

  /**
   * {@inheritdoc}
   *
   * @phpstan-ignore-next-line missingType.parameter
   */
  public function processDefinition(&$definition, $plugin_id): void {
    parent::processDefinition($definition, $plugin_id);
    if (isset($definition['props']['properties']) && \is_array($definition['props']['properties']) && !empty($definition['props']['properties'])) {
      $definition['props'] = $this->resolveJsonSchemaReferences($definition['props'], 0);
    }
  }

  /**
   * Resolves schema references recursively.
   *
   * @param array $schema
   *   JSON schema of a component.
   * @param int $depth
   *   Depth index to avoid infinite recursion.
   *
   * @return array
   *   JSON schema of a component, with references resolved.
   */
  public function resolveJsonSchemaReferences(array $schema, int $depth = 0): array {
    // Resolve `json-schema-definitions://` `$ref`s directly from each
    // extension's `schema.json`, rather than through the stream wrapper, whose
    // scheme is not guaranteed to be registered on every code path.
    // @see \Drupal\canvas\JsonSchemaDefinitionsUriRetriever
    $this->schemaStorage ??= new SchemaStorage(new JsonSchemaDefinitionsUriRetriever());

    if ($depth > self::MAXIMUM_RECURSION_LEVEL) {
      return $schema;
    }

    $depth++;

    $schema = BaseConstraint::arrayToObjectRecursive($schema);
    $original_ref = isset($schema->{'$ref'}) ? (string) $schema->{'$ref'} : NULL;
    $refSchema = (array) $this->schemaStorage->resolveRefSchema($schema);
    $schema = (array) $schema;
    unset($schema['$ref']);

    // Merge referenced schema into the current schema.
    $schema += $refSchema;

    // Restore the original $ref only when resolveRefSchema() injected a
    // modified one (e.g. '#'-suffixed). This happens when the definition is
    // self-referential. Canvas code that detects well-known prop shapes (color
    // picker, etc.) depends on the original, clean URI. For non-self-
    // referential definitions, the resolved schema won't have a $ref key.
    // @see \Drupal\canvas\PropShape\PropShape::getWellKnownPropShapes()
    if ($original_ref !== NULL && isset($refSchema['$ref']) && $refSchema['$ref'] !== $original_ref) {
      $schema['$ref'] = $original_ref;
    }

    // Recursively resolve nested objects.
    foreach ($schema as $key => $value) {
      if (\is_object($value)) {
        $schema[$key] = $this->resolveJsonSchemaReferences((array) $value, $depth);
      }
    }

    // It looks heavy as a solution to convert objects to array recursively,
    // but it is exactly the inverse of what
    // BaseConstraint::arrayToObjectRecursive() is doing.
    $json = json_encode($schema);
    \assert(\is_string($json));
    return json_decode($json, TRUE);
  }

}
