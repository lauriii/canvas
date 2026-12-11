<?php

/**
 * @file
 * Documentation related to Drupal Canvas.
 */

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\StructuredDataPropExpression;
use Drupal\canvas\PropShape\CandidateStorablePropShape;
use Drupal\canvas\Render\ImportMapResponseAttachmentsProcessor;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Url;

/**
 * @addtogroup hooks
 * @{
 */

/**
 * Implements hook_canvas_storable_prop_shape_alter().
 *
 * @see docs/shape-matching.md#3.1.2.a
 * @see docs/diagrams/components.md
 */
function hook_canvas_storable_prop_shape_alter(CandidateStorablePropShape $storable_prop_shape): void {
  // Override the default widget for prop shapes constrained by `enum`.
  if (\array_key_exists('enum', $storable_prop_shape->shape->schema)) {
    $storable_prop_shape->fieldWidget = 'options_buttons';
  }

  // Override the default field type + widget for the `format: uri` string shape
  // from the `uri` field type to the `link` field type.
  // @see canvas_test_storage_prop_shape_alter_storage_prop_shape_alter()
  // @see \Drupal\Tests\canvas\Kernel\HookStoragePropAlterTest
  if ($storable_prop_shape->shape->schema == ['type' => 'string', 'format' => 'uri']) {
    // @see \Drupal\link\Plugin\Field\FieldType\LinkItem::propertyDefinitions()
    $storable_prop_shape->fieldTypeProp = StructuredDataPropExpression::fromString('ℹ︎link␟url');
    // @see \Drupal\link\Plugin\Field\FieldType\LinkItem::defaultFieldSettings()
    $storable_prop_shape->fieldInstanceSettings = [
      // This shape only needs the URI, not a title.
      'title' => DRUPAL_DISABLED,
    ];
    // @see \Drupal\link\Plugin\Field\FieldWidget\LinkWidget
    $storable_prop_shape->fieldWidget = 'link_default';
  }

  // The `type: string, format: duration` JSON schema does not have a field type
  // in Drupal core that supports that shape. A contrib module could add support
  // for it.
  // ⚠️ Any field widget that is used must have `canvas.transforms` defined on
  // the field widget's plugin definition. See hook_field_widget_info_alter().
  if (
    $storable_prop_shape->fieldTypeProp === NULL
    && $storable_prop_shape->shape->schema == [
      'type' => 'string',
      'format' => 'duration',
    ]
  ) {
    $storable_prop_shape->fieldTypeProp = new FieldTypePropExpression('contrib_duration_field', 'value');
    $storable_prop_shape->fieldWidget = 'fancy_duration_widget';
  }

  // The `type: object, $ref: json-schema-definitions://canvas.module/image`
  // shape allows picking any media of a media type powered by the "image"
  // media source by default.
  // Some sites may want to exclude certain media types, and/or add other media
  // types that use a different media source (with a different expression).
  // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef::Image
  // @see \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression::hasBranch()
  // @see \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression::withoutBranch()
  // @see \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression::withAdditionalBranch()
  if (
    // "image" object shape?
    $storable_prop_shape->shape->schema['type'] === 'object'
    && isset($storable_prop_shape->shape->schema['$ref'])
    && $storable_prop_shape->shape->schema['$ref'] === JsonSchemaObjectRef::Image->value
    // Currently using media types?
    // @see \Drupal\canvas\Hook\ShapeMatchingHooks::mediaLibraryStorablePropShapeAlter()
    && $storable_prop_shape->fieldTypeProp instanceof ReferenceFieldTypePropExpression
    && $storable_prop_shape->fieldTypeProp->getFieldType() === 'entity_reference'
    && $storable_prop_shape->fieldTypeProp->getTargetExpression()->getHostEntityDataDefinition()->getEntityTypeId() === 'media'
  ) {
    $expr = $storable_prop_shape->fieldTypeProp;
    $target_bundles = $storable_prop_shape->fieldInstanceSettings['handler_settings']['target_bundles'];

    // Exclude the "vacation_photos" media type: don't allow it to be stored in
    // the field, and update the expression.
    if ($expr->hasBranch('entity:media:vacation_photos')) {
      $target_bundles = array_diff_key($target_bundles, array_flip(['vacation_photos']));
      $expr = $expr->withoutBranch('entity:media:vacation_photos');
    }

    // Add the "remote_image" media type, which uses the oEmbed media source.
    // Allow it to be stored in the field, and update the expression.
    // @see https://www.drupal.org/project/media_remote_image
    $target_bundles = $target_bundles + ['remote_image' => 'remote_image'];
    $expr->withAdditionalBranch(new FieldPropExpression(
      entityType: BetterEntityDataDefinition::create('media', ['remote_image']),
      fieldName: 'field_media_remote_image',
      delta: NULL,
      // @todo Update this to use the relevant computed property instead of "non_existent_computed_property" after Canvas depends on a Drupal core version that includes https://www.drupal.org/project/drupal/issues/3567249
      propName: 'non_existent_computed_property',
    ));

    // Apply the updated changes.
    $storable_prop_shape->fieldTypeProp = $expr;
    $storable_prop_shape->fieldInstanceSettings['handler_settings']['target_bundles'] = $target_bundles;
  }
}

/**
 * Alter the Canvas import map.
 *
 * This hook allows modules and themes to add, remove, or modify entries in the
 * import map used by Canvas code components. The import map follows the
 * standard import map specification structure.
 *
 * Canvas uses the supplied URLs as-is. Change the URL when the file changes,
 * using a content-hashed filename or a version query string.
 *
 * @param array $import_maps
 *   The import map array following the import map spec structure:
 *   - 'imports': Global import entries (specifier => URL).
 *   - 'scopes': (optional) Scoped import entries (scope URL => specifier =>
 *     URL).
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap
 * @see \Drupal\canvas\GlobalImports::getImportMap()
 */
function hook_canvas_importmap_alter(array &$import_maps): void {
  $module_path = \Drupal::service(ExtensionPathResolver::class)->getPath('module', 'my_module');

  // Add a new globally available package for code components.
  $import_maps[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]['my-library'] = \base_path() . $module_path . '/js/my-library.js?v=1.0.0';

  // Replace an existing global import with a custom build.
  $import_maps[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]['clsx'] = \base_path() . $module_path . '/js/custom-clsx.js?v=2.0.0';
}

/**
 * Declare operations to add to a content entity in the Canvas UI.
 *
 * The Canvas counterpart of hook_entity_operation(): the operations appear in
 * the Canvas content list next to Canvas's own operations. Each operation is
 * shown only when the current user has access to its URL.
 *
 * @param \Drupal\Core\Entity\EntityInterface $entity
 *   The content entity on which the operations will be performed.
 *
 * @return array
 *   An array of operations, keyed by a unique, module-prefixed name. The key
 *   is used as the operation's link relation type. Each operation is an
 *   associative array with the following key-value pairs:
 *   - title: The localized title of the operation.
 *   - url: An instance of \Drupal\Core\Url for the operation URL.
 *   - weight: (optional) The weight of the operation. Defaults to 0.
 *
 * @see hook_entity_operation()
 * @see \Drupal\canvas\Controller\ApiContentControllers::getEntityOperations()
 */
function hook_canvas_content_operation(EntityInterface $entity): array {
  return [
    'my_module_translate' => [
      'title' => new TranslatableMarkup('Translate'),
      'url' => Url::fromUri('base:my-translation-ui/' . $entity->id()),
      'weight' => 50,
    ],
  ];
}

/**
 * @} End of "addtogroup hooks".
 */

/**
 * @defgroup canvas_string_semantics Canvas string semantics for field types
 * @{
 * Declare which string properties of a field type contain prose.
 *
 * A component prop with the plain `type: string` JSON schema only matches
 * entity field properties with a `StringSemantics` constraint whose semantic
 * is `prose`. The default semantic is `structured`: such properties only match
 * more precise prop shapes (for example `format: uri`), and only when they have
 * the matching validation constraints.
 *
 * Any module can declare the semantics of a field type's string properties in
 * the `canvas_string_semantics` key of its field type plugin definition. The
 * value maps property names to `prose`, `markup` or `structured`. Canvas then
 * adds the `StringSemantics` constraint to these properties on every base
 * field and configurable field of that type. This key has no effect without
 * Canvas, so it does not require a dependency on Canvas.
 *
 * A `StringSemantics` constraint that a field property definition already has
 * wins over the declared semantic. This allows overriding the declared
 * semantic for a specific field, using hook_entity_base_field_info_alter() or
 * hook_entity_bundle_field_info_alter(). Field item classes whose
 * ::getConstraints() method does not call the parent drop declared semantics.
 *
 * The #[FieldType] attribute does not accept extra keys, so set it in a
 * hook_field_info_alter() implementation:
 * @code
 * #[Hook('field_info_alter')]
 * public function fieldInfoAlter(array &$info): void {
 *   if (isset($info['my_field_type'])) {
 *     $info['my_field_type']['canvas_string_semantics'] = [
 *       // Shown to humans verbatim: the title of a recipe.
 *       'title' => 'prose',
 *       // Not listed, so structured: the `cuisine_code` property.
 *     ];
 *   }
 * }
 * @endcode
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY
 * @see \Drupal\canvas\Hook\ShapeMatchingHooks::addDeclaredStringSemantics()
 * @see docs/shape-matching.md#3.1.2.b
 * @}
 */
