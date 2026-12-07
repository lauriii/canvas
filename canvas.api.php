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
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Access\AccessResultInterface;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Extension\ExtensionPathResolver;
use Drupal\Core\Session\AccountInterface;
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
 * Control access to Components: hook_ENTITY_TYPE_access() for `component`.
 *
 * Besides the administrative operations, Canvas checks these operations on
 * Component config entities:
 * - `view`: may see the Component. Canvas allows it for enabled Components,
 *   to users with access to the Canvas UI. Unless `view` is forbidden,
 *   existing instances of the Component keep working in the Canvas UI, also
 *   when it is disabled or may not be added: they show their name, their
 *   slots and their props form, and can be edited, moved, and deleted.
 * - `use`: may add new instances of the Component. Only Components with `use`
 *   access are in the component list, from which the Library and other
 *   clients offer Components to add. Duplicating, copying, and pasting
 *   existing instances is not prevented. `use` requires `view`, and is always
 *   forbidden for disabled Components: no module can make a disabled
 *   Component usable.
 * - `view label`: may see the Component's label.
 *
 * To restrict who may add a Component, return FORBIDDEN for `use`: neutral is
 * not enough, because Canvas allows `use` itself. To hide a Component
 * entirely, return FORBIDDEN for `view`: its existing instances then show as
 * unavailable in the Canvas UI, so reserve this for Components the current
 * user must not even know about.
 *
 * @see hook_ENTITY_TYPE_access()
 * @see \Drupal\canvas\EntityHandlers\ComponentAccessControlHandler
 * @see docs/adr/0035-separate-seeing-a-component-from-adding-new-instances.md
 */
function hook_component_access(EntityInterface $entity, string $operation, AccountInterface $account): AccessResultInterface {
  // Only editors may add new instances of the hero component. Others can still
  // edit, move, and delete existing instances of it.
  if ($operation === 'use' && $entity->id() === 'sdc.my_theme.hero') {
    return AccessResult::forbiddenIf(!\in_array('editor', $account->getRoles(), TRUE), 'Only editors may add heroes.')
      ->addCacheContexts(['user.roles']);
  }
  return AccessResult::neutral();
}

/**
 * @} End of "addtogroup hooks".
 */
