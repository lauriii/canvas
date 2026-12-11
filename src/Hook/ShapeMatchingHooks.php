<?php

declare(strict_types=1);

namespace Drupal\canvas\Hook;

use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaStringFormat;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\DateRangeItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\DateTimeItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\EntityReferenceItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\FileItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\FileUriItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\FloatItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\ImageItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\LinkItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\ListIntegerItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\ListStringItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\StringItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\StringLongItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\TextItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\TextLongItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\TextWithSummaryModuleItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\UriItemOverride;
use Drupal\canvas\Plugin\Field\FieldTypeOverride\UuidItemOverride;
use Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint;
use Drupal\canvas\PropExpressions\StructuredData\FieldObjectPropsExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypeObjectPropsExpression;
use Drupal\canvas\PropExpressions\StructuredData\FieldTypePropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression;
use Drupal\canvas\PropShape\CandidateStorablePropShape;
use Drupal\canvas\ShapeMatcher\MediaSourceObjectShapes;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\Core\Access\AccessResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Entity\EntityInterface;
use Drupal\Core\Entity\EntityTypeInterface;
use Drupal\Core\Field\BaseFieldDefinition;
use Drupal\Core\Field\FieldConfigInterface;
use Drupal\Core\Field\FieldTypePluginManagerInterface;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Session\AccountInterface;
use Drupal\datetime\Plugin\Field\FieldType\DateTimeItem;
use Drupal\editor\EditorInterface;
use Drupal\filter\FilterFormatInterface;
use Drupal\media\MediaTypeInterface;
use Symfony\Component\Validator\Constraints\Hostname;
use Symfony\Component\Validator\Constraints\Ip;

/**
 * @file
 * Hook implementations that make shape matching work.
 *
 * @see https://www.drupal.org/project/issues/canvas?component=Shape+matching
 * @see docs/shape-matching-into-field-types.md, section 3.1.2.b
 */
class ShapeMatchingHooks {

  /**
   * Implements hook_validation_constraint_alter().
   */
  #[Hook('validation_constraint_alter')]
  public static function validationConstraintAlter(array &$definitions): void {
    // Add the Symfony validation constraints that Drupal core does not add in
    // \Drupal\Core\Validation\ConstraintManager::registerDefinitions() for
    // unknown reasons. Do it defensively, to not break when this changes.
    if (!isset($definitions['Hostname'])) {
      // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaStringFormat::Hostname
      // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaStringFormat::IdnHostname
      $definitions['Hostname'] = [
        'label' => 'Hostname',
        'class' => Hostname::class,
        'type' => ['string'],
        'provider' => 'core',
        'id' => 'Hostname',
      ];
    }
    if (!isset($definitions['Ip'])) {
      // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaStringFormat::Ipv4
      // @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaStringFormat::Ipv6
      $definitions['Ip'] = [
        'label' => 'IP address',
        'class' => Ip::class,
        'type' => ['string'],
        'provider' => 'core',
        'id' => 'Ip',
      ];
    }
  }

  /**
   * Implements hook_field_info_alter().
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY
   */
  #[Hook('field_info_alter')]
  public static function fieldInfoAlter(array &$info): void {
    $overrides = [
      'daterange' => DateRangeItemOverride::class,
      'datetime' => DateTimeItemOverride::class,
      'file' => FileItemOverride::class,
      'file_uri' => FileUriItemOverride::class,
      'float' => FloatItemOverride::class,
      'image' => ImageItemOverride::class,
      'link' => LinkItemOverride::class,
      'list_integer' => ListIntegerItemOverride::class,
      'list_string' => ListStringItemOverride::class,
      'string' => StringItemOverride::class,
      'string_long' => StringLongItemOverride::class,
      'text' => TextItemOverride::class,
      'text_long' => TextLongItemOverride::class,
      // Drupal 11.5 added the text_with_summary module with its own class for
      // this field type, and Drupal 12 moved that module to contrib and removed
      // the text module's class. Override the class of whichever module
      // provides the field type.
      // @see https://www.drupal.org/node/3223395#s-text-with-summary-field
      'text_with_summary' => ($info['text_with_summary']['provider'] ?? NULL) === 'text_with_summary'
        ? TextWithSummaryModuleItemOverride::class
        : TextWithSummaryItemOverride::class,
      'uuid' => UuidItemOverride::class,
      'uri' => UriItemOverride::class,
      'entity_reference' => EntityReferenceItemOverride::class,
    ];
    foreach ($overrides as $plugin_id => $class) {
      if (\array_key_exists($plugin_id, $info)) {
        $info[$plugin_id]['class'] = $class;
      }
    }

    // On behalf of the Address module, unless it declares string semantics
    // itself. Prose: the parts of a postal address as printed on an envelope,
    // which humans read as they are. Structured (the default, so not listed):
    // `country_code`, an ISO code that the formatter replaces with the country
    // name, and `langcode`.
    // @see \Drupal\address\Plugin\Field\FieldType\AddressItem::propertyDefinitions()
    // @see \Drupal\address\Plugin\Field\FieldFormatter\AddressDefaultFormatter::getValues()
    if (($info['address']['provider'] ?? NULL) === 'address' && !isset($info['address'][StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY])) {
      $info['address'][StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY] = \array_fill_keys([
        'address_line1',
        'address_line2',
        'address_line3',
        'organization',
        'given_name',
        'additional_name',
        'family_name',
        'locality',
        'dependent_locality',
        'administrative_area',
        'postal_code',
        'sorting_code',
      ], StringSemanticsConstraint::PROSE);
    }
  }

  /**
   * Implements hook_entity_base_field_info_alter().
   */
  #[Hook('entity_base_field_info_alter')]
  public static function entityBaseFieldInfoAlter(array &$fields, EntityTypeInterface $entity_type): void {
    // The User entity type uses the "string" field type but then overrides its
    // item class with a custom one, causing the `value` property string
    // semantics to be lost. Explicitly set them again.
    // @see \Drupal\canvas\Plugin\Field\FieldType\StringItemOverride
    // @see \Drupal\user\UserNameItem
    // @see \Drupal\user\Entity\User::baseFieldDefinitions()
    // @todo Remove when \Drupal\canvas\Plugin\Field\FieldTypeOverride\StringItemOverride is merged into core.
    if ($entity_type->id() === 'user') {
      $fields['name']->addPropertyConstraints('value', [
        'StringSemantics' => [
          'semantic' => StringSemanticsConstraint::PROSE,
        ],
      ]);
    }

    // The File entity type's `filename` and `filemime` base fields use the
    // `string` field type but are NOT prose (which is the default semantic for
    // that field type).
    // @see \Drupal\canvas\Plugin\Field\FieldType\StringItemOverride
    if ($entity_type->id() === 'file') {
      // Override the default string semantics of the "string" field type.
      // @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\StringItemOverride::propertyDefinitions()
      $fields['filename']->addPropertyConstraints('value', [
        'StringSemantics' => [
          'semantic' => StringSemanticsConstraint::STRUCTURED,
        ],
      ]);
      $fields['filemime']->addPropertyConstraints('value', [
        'StringSemantics' => [
          'semantic' => StringSemanticsConstraint::STRUCTURED,
        ],
      ]);
      $fields['uri']->setRequired(\TRUE);
    }

    self::addDeclaredStringSemantics($fields);
  }

  /**
   * Implements hook_entity_bundle_field_info_alter().
   */
  #[Hook('entity_bundle_field_info_alter')]
  public static function entityBundleFieldInfoAlter(array &$fields, EntityTypeInterface $entity_type, string $bundle): void {
    self::addDeclaredStringSemantics($fields);
  }

  /**
   * Adds the string semantics that field types declare to field definitions.
   *
   * Any module can declare the string semantics of a field type's properties
   * in the `canvas_string_semantics` field type plugin definition key, without
   * depending on Canvas. Canvas adds the matching `StringSemantics` constraint
   * to every field of that type.
   *
   * A `StringSemantics` constraint that a property definition already has
   * wins: one defined by the field type for the property, or one added to the
   * field by another module or by ::entityBaseFieldInfoAlter(). Constraints
   * that a field item class adds in its ::getConstraints() method are not
   * taken into account. A field item class whose ::getConstraints() does not
   * call the parent drops the declared semantics.
   *
   * @param array<string, \Drupal\Core\Field\FieldDefinitionInterface> $field_definitions
   *   The base or bundle field definitions of an entity type.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY
   */
  private static function addDeclaredStringSemantics(array $field_definitions): void {
    $field_type_manager = \Drupal::service(FieldTypePluginManagerInterface::class);
    foreach ($field_definitions as $field_definition) {
      // Only these field definitions allow adding property constraints:
      // - base fields and fields defined in code (BaseFieldDefinition)
      // - configurable fields and base field overrides (FieldConfigInterface)
      if (!$field_definition instanceof BaseFieldDefinition && !$field_definition instanceof FieldConfigInterface) {
        continue;
      }
      $field_type_definition = $field_type_manager->getDefinition($field_definition->getType(), FALSE);
      $declared_semantics = $field_type_definition[StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY] ?? [];
      if (!\is_array($declared_semantics) || $declared_semantics === []) {
        continue;
      }

      $item_definition = $field_definition->getItemDefinition();
      // Supports both the current and the deprecated `ComplexData` options.
      // @see \Drupal\Core\Field\BaseFieldDefinition::addPropertyConstraints()
      $complex_data_constraint = $item_definition->getConstraint('ComplexData') ?? [];
      $item_level_property_constraints = $complex_data_constraint['properties'] ?? $complex_data_constraint;
      foreach ($declared_semantics as $property_name => $semantic) {
        \assert(\is_string($property_name));
        \assert(\in_array($semantic, [
          StringSemanticsConstraint::PROSE,
          StringSemanticsConstraint::MARKUP,
          StringSemanticsConstraint::STRUCTURED,
        ], TRUE), \sprintf('The `%s` field type declares an invalid string semantic for its `%s` property.', $field_definition->getType(), $property_name));
        $property_definition = $field_definition->getFieldStorageDefinition()->getPropertyDefinition($property_name);
        if ($property_definition === NULL) {
          continue;
        }
        if ($property_definition->getConstraint('StringSemantics') !== NULL || isset($item_level_property_constraints[$property_name]['StringSemantics'])) {
          continue;
        }
        $field_definition->addPropertyConstraints($property_name, [
          'StringSemantics' => [
            'semantic' => $semantic,
          ],
        ]);
      }
    }
  }

  /**
   * Implements hook_filter_format_access().
   *
   * Prevents any operations on Drupal Canvas's text formats.
   */
  #[Hook('filter_format_access')]
  public static function filterFormatAccess(FilterFormatInterface $format, string $operation, AccountInterface $account): AccessResult {
    $protected_formats = [
      'canvas_html_inline',
      'canvas_html_block',
    ];
    if (\in_array($format->id(), $protected_formats, TRUE)) {
      return match($operation) {
        // It is guaranteed that these text formats/editors are available only
        // for Canvas's component instance form.
        // @see \Drupal\filter\Element\TextFormat::processFormats()
        // @see \Drupal\canvas\Hook\ReduxIntegratedFieldWidgetsHooks::processTextFormat()
        'use' => AccessResult::allowed()->addCacheableDependency($format),
        default => AccessResult::forbidden('Drupal Canvas text formats cannot be modified.')
          ->addCacheableDependency($format)
      };
    }

    // No opinion on other formats.
    return AccessResult::neutral();
  }

  /**
   * Implements hook_editor_access().
   *
   * Prevents any operations on Drupal Canvas's editors.
   */
  #[Hook('editor_access')]
  public static function editorAccess(EditorInterface $editor, string $operation, AccountInterface $account): AccessResult {
    $protected_editors = [
      'canvas_html_inline',
      'canvas_html_block',
    ];
    if (\in_array($editor->id(), $protected_editors, TRUE)) {
      return AccessResult::forbidden('Drupal Canvas editors cannot be modified.')
        ->addCacheableDependency($editor);
    }

    // No opinion on other editors.
    return AccessResult::neutral();
  }

  /**
   * Implements hook_entity_operation_alter().
   *
   * Removes all operations for Drupal Canvas's text formats and editors from
   * list builders.
   */
  #[Hook('entity_operation_alter')]
  public static function entityOperationAlter(array &$operations, EntityInterface $entity, ?CacheableMetadata $cacheability = NULL): void {
    // Handle FilterFormat entities.
    if ($entity instanceof FilterFormatInterface) {
      $protected_formats = [
        'canvas_html_inline',
        'canvas_html_block',
      ];

      if (\in_array($entity->id(), $protected_formats, TRUE)) {
        // Remove all operations for these text formats.
        $operations = [];
      }
    }

    // Handle Editor entities.
    if ($entity instanceof EditorInterface) {
      $protected_editors = [
        'canvas_html_inline',
        'canvas_html_block',
      ];

      if (\in_array($entity->id(), $protected_editors, TRUE)) {
        // Remove all operations for these editors.
        $operations = [];
      }
    }
  }

  /**
   * Implements hook_canvas_storable_prop_shape_alter().
   *
   * (On behalf of the Media Library module.)
   *
   * Overrides the default: the "image" field type + widget. Note that this used
   * to run only for sites that install the Media Library module, but to achieve
   * the intended authoring experience, Canvas depends on the Media Library
   * module since https://www.drupal.org/i/3474226.
   *
   * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType::computeStorablePropShape()
   * @todo Move to Media Library module, eventually.
   */
  #[Hook('canvas_storable_prop_shape_alter', module: 'media_library')]
  public static function mediaLibraryStorablePropShapeAlter(CandidateStorablePropShape $storable_prop_shape): void {
    $media_type_ids = NULL;

    // @see json-schema-definitions://canvas.module/stream-wrapper-image-uri
    if ($storable_prop_shape->shape->schema['type'] === 'string' &&
      (
        isset($storable_prop_shape->shape->schema['$ref']) &&
        $storable_prop_shape->shape->schema['$ref'] === 'json-schema-definitions://canvas.module/stream-wrapper-image-uri'
      )
      || (
        isset($storable_prop_shape->shape->schema['contentMediaType'])
        && $storable_prop_shape->shape->schema['contentMediaType'] === 'image/*'
        // Stream wrapper URIs can only be `format: uri|iri`.
        && JsonSchemaStringFormat::from($storable_prop_shape->shape->schema['format'])->allowsOnlyAbsoluteUri()
        // @see json-schema-definitions://canvas.module/stream-wrapper-image-uri
        && ($storable_prop_shape->shape->schema['x-allowed-schemes'] ?? []) === ['public']
      )
    ) {
      // This alter hook won't have any effect unless MediaTypes exist that use
      // a particular MediaSource plugin. So, whenever the list of MediaTypes
      // changes, this hook should be called again (for this shape).
      $storable_prop_shape->addCacheTags(['config:media_type_list']);

      $media_types = MediaSourceObjectShapes::getMediaTypesForSchemaObject(JsonSchemaObjectRef::Image);
      if (!empty($media_types)) {
        $source_field_names = \array_map(
          // @phpstan-ignore method.nonObject
          fn (MediaTypeInterface $type): string => $type->getSource()->getSourceFieldDefinition($type)->getName(),
          $media_types,
        );
        $branch_names = \array_map(
          fn (MediaTypeInterface $type): string => \sprintf('entity:media:%s', $type->id()),
          $media_types,
        );
        $bundle_specific_expressions = \array_map(
          fn (string $media_type_id, string $source_field_name) => new ReferenceFieldPropExpression(
            new FieldPropExpression(BetterEntityDataDefinition::create('media', $media_type_id), $source_field_name, NULL, 'entity'),
            new FieldPropExpression(BetterEntityDataDefinition::create('file'), 'uri', NULL, 'value'),
          ),
          \array_keys($media_types),
          $source_field_names,
        );
        $branches = array_combine($branch_names, $bundle_specific_expressions);
        \assert(count($branches) >= 1);
        $storable_prop_shape->fieldTypeProp = new ReferenceFieldTypePropExpression(
          referencer: new FieldTypePropExpression('entity_reference', 'entity'),
          referenced: count($branches) === 1
            ? reset($branches)
            : new ReferencedBundleSpecificBranches($branches)
        );
      }
    }

    if ($storable_prop_shape->shape->schema['type'] === 'object' &&
      isset($storable_prop_shape->shape->schema['$ref']) &&
      \array_key_exists($storable_prop_shape->shape->schema['$ref'], MediaSourceObjectShapes::SCHEMA_TO_MEDIA_SOURCE)
    ) {
      // This alter hook won't have any effect unless MediaTypes exist that use
      // a particular MediaSource plugin. So, whenever the list of MediaTypes
      // changes, this hook should be called again (for this shape).
      $storable_prop_shape->addCacheTags(['config:media_type_list']);

      $media_source_class = MediaSourceObjectShapes::SCHEMA_TO_MEDIA_SOURCE[$storable_prop_shape->shape->schema['$ref']];
      $media_types = MediaSourceObjectShapes::getMediaTypesForSchemaObject(JsonSchemaObjectRef::from($storable_prop_shape->shape->schema['$ref']));

      // For each media type (i.e. bundle), create a "branch" of this prop
      // expression that specifically targets the source field of the media
      // type, since source fields can vary widely between media types and
      // this aims to support all images, regardless of media source plugin.
      // @see \Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches
      if (!empty($media_types)) {
        $branches = [];
        foreach ($media_types as $media_type_id => $media_type) {
          $source_field_definition = $media_type->getSource()->getSourceFieldDefinition($media_type);
          // Loaded media types always have a configured source field.
          \assert($source_field_definition !== NULL);
          $source_field_name = $source_field_definition->getName();
          $media_entity_type_and_bundle = BetterEntityDataDefinition::create('media', $media_type_id);
          $branches["entity:media:$media_type_id"] = new FieldObjectPropsExpression(
            entityType: $media_entity_type_and_bundle,
            fieldName: $source_field_name,
            delta: NULL,
            objectPropsToFieldProps: MediaSourceObjectShapes::getObjectProps($media_source_class, $media_entity_type_and_bundle, $source_field_name),
          );
        }
        // Comply with the order requirements of
        // ReferencedBundleSpecificBranches.
        ksort($branches);
        \assert(count($branches) >= 1);
        $storable_prop_shape->fieldTypeProp = new ReferenceFieldTypePropExpression(
          new FieldTypePropExpression('entity_reference', 'entity'),
          // Only wrap in a ReferencedBundleSpecificBranches if there are indeed
          // multiple branches.
          // Note: the alteration DX remains unchanged either way, thanks to
          // ReferenceFieldTypePropExpression::withAdditionalBranch().
          // @see \Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldTypePropExpression::withAdditionalBranch()
          count($branches) === 1
            ? reset($branches)
            : new ReferencedBundleSpecificBranches($branches),
        );
      }
    }

    if (!empty($media_types)) {
      $media_type_ids = \array_keys($media_types);
      $storable_prop_shape->fieldStorageSettings = ['target_type' => 'media'];
      $storable_prop_shape->fieldInstanceSettings = [
        'handler' => 'default:media',
        'handler_settings' => [
          'target_bundles' => array_combine($media_type_ids, $media_type_ids),
        ],
      ];
      $storable_prop_shape->fieldWidget = 'media_library_widget';
    }
  }

  /**
   * Implements hook_canvas_storable_prop_shape_alter().
   *
   * (On behalf of the Date Range module.)
   *
   * @see \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType::computeStorablePropShape()
   * @see \Drupal\datetime_range\Plugin\Field\FieldType\DateRangeItem
   */
  #[Hook('canvas_storable_prop_shape_alter', module: 'datetime_range')]
  public static function datetimeRangeStorablePropShapeAlter(CandidateStorablePropShape $storable_prop_shape): void {
    if ($storable_prop_shape->shape->schema == [
      'type' => 'object',
      '$ref' => 'json-schema-definitions://canvas.module/date-range',
    ]) {
      $storable_prop_shape->fieldTypeProp = new FieldTypeObjectPropsExpression('daterange', [
        'from' => new FieldTypePropExpression('daterange', 'value'),
        'to' => new FieldTypePropExpression('daterange', 'end_value'),
      ]);
      $storable_prop_shape->fieldStorageSettings = ['datetime_type' => DateTimeItem::DATETIME_TYPE_DATE];
      $storable_prop_shape->fieldWidget = 'daterange_default';
    }
  }

}
