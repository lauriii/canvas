<?php

/**
 * @file
 * Documentation related to Drupal Canvas.
 */

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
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
 * For global imports cache-busting query strings are appended after this hook
 * fires.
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
  $import_maps[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]['my-library'] = \base_path() . $module_path . '/js/my-library.js';

  // Replace an existing global import with a custom build.
  $import_maps[ImportMapResponseAttachmentsProcessor::GLOBAL_IMPORTS]['clsx'] = \base_path() . $module_path . '/js/custom-clsx.js';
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
 * Alter the definitions of the adapters of all modules.
 *
 * Adapters are the steps of a transform in a content template. A module
 * provides one as a class with the #[Adapter] attribute, see "Writing an
 * adapter" in docs/prop-adapters.md. Each definition holds the arguments of
 * that attribute by their names (`id`, `label`, `inputs`, `output`,
 * `condition`, `fieldConversion` …), the `class` and the `provider`, the
 * module that declares the adapter.
 *
 * An alter may change what the editor shows and which class adapts:
 * - The `label` of an adapter, and the `label`, `description` and
 *   `enumLabels` of an input. An \Drupal\canvas\Plugin\Adapter\AdapterInput
 *   is immutable: declare the input anew, with everything else that it
 *   declared.
 * - The `condition` and the `fieldConversion` of an adapter, which say how
 *   the condition row and the field menu offer it. NULL takes the adapter
 *   out of the condition row or the field menu: it stays a transform that
 *   "Use a transform" lists.
 * - The `class`: another class that extends
 *   \Drupal\canvas\Plugin\Adapter\AdapterBase and adapts the inputs that the
 *   adapter declares, as the old class did. A content template that uses
 *   the adapter keeps depending on the module that declares it, the
 *   `provider`, not on the module of the class.
 * - Remove an adapter that no content template uses: it is no longer
 *   offered.
 *
 * An alter must not change what a stored transform means:
 * - An adapter ID, its `output`, its `literalsOnlyDecorate` and its
 *   `editor`. `literalsOnlyDecorate` decides what a transform outputs when
 *   every field around its literals is empty: without it, `From $` and an
 *   empty price output `From $` instead of nothing. `editor` decides which
 *   inputs can hold the previous step of a chain (the chain link rule):
 *   with `pattern` the text inputs do, with `pairs` the cases and outputs
 *   do not, so another value reads a stored tree as other steps.
 * - The names of its inputs and their order, their `schema` with its
 *   allowed values, `required`, `requiredWhenOutputRequired`,
 *   `toleratesEmpty`, `default`, `branch`, `mirrorsOutput`, `translatable`
 *   and `pluralForms`.
 *
 * They are stored API (see "What is stored API" in docs/prop-adapters.md):
 * a content template stores the adapter ID and the input names, and its
 * translations the paths of its literals by input name. A transform of an
 * adapter that an alter removed, or that holds an input that an alter
 * removed, no longer parses: the content template that holds it no longer
 * validates, and its prop cannot be evaluated. Nor may an alter change the
 * `provider`, which content templates depend on.
 *
 * The #[Adapter] attribute checks that the declarations of an adapter agree
 * with each other before this alter. What an alter changes is not checked
 * again.
 *
 * @param array<string, array<string, mixed>> $definitions
 *   The adapter definitions, keyed by adapter ID.
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter
 * @see \Drupal\canvas\Plugin\AdapterManager
 * @see \Drupal\canvas_test_adapters_alter\Hook\CanvasTestAdaptersAlterHooks
 */
function hook_canvas_adapter_manager_info_alter(array &$definitions): void {
  // Name Fallback, and its default, by what they do for the authors of this
  // site.
  if (isset($definitions['fallback'])) {
    $definitions['fallback']['label'] = new TranslatableMarkup('Use another value when empty');
    $default = $definitions['fallback']['inputs']['default'];
    \assert($default instanceof AdapterInput);
    $definitions['fallback']['inputs']['default'] = new AdapterInput(...[
      ...\get_object_vars($default),
      'label' => new TranslatableMarkup('Otherwise'),
    ]);
  }

  // This site enables Drupal Canvas Extra Transforms for Calculate only. No
  // content template of the site uses Build URL: it is not offered.
  unset($definitions['build_url']);

  // Calculate with exact decimal numbers, with a class of this module. It is
  // outside the Plugin\Adapter namespace of the module, so that it is not
  // discovered as an adapter of its own.
  if (isset($definitions['calculate'])) {
    $definitions['calculate']['class'] = 'Drupal\my_module\Adapter\DecimalCalculateAdapter';
  }
}

/**
 * @} End of "addtogroup hooks".
 */
