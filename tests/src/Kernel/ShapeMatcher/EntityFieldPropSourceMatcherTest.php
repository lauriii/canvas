<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Kernel\ShapeMatcher;

// cspell:ignore msword openxmlformats officedocument wordprocessingml

use Drupal\address\Plugin\Field\FieldType\AddressItem;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropShape\PropShape;
use Drupal\canvas\PropSource\EntityFieldPropSource;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher;
use Drupal\canvas_test_string_semantics\Plugin\Field\FieldType\StringSemanticsTestItem;
use Drupal\Core\DependencyInjection\ContainerBuilder;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\Core\Extension\ModuleInstallerInterface;
use Drupal\Core\Field\FieldStorageDefinitionInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\link\LinkItemInterface;
use Drupal\link\LinkTitleVisibility;
use Drupal\node\Entity\NodeType;
use Drupal\Tests\field\Traits\EntityReferenceFieldCreationTrait;
use Drupal\Tests\media\Traits\MediaTypeCreationTrait;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\RequiresMethod;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;

#[RunTestsInSeparateProcesses]
#[CoversClass(EntityFieldPropSourceMatcher::class)]
#[Group('canvas')]
#[Group('canvas_shape_matching')]
class EntityFieldPropSourceMatcherTest extends PropSourceMatcherTestBase {

  use EntityReferenceFieldCreationTrait;
  use MediaTypeCreationTrait;

  /**
   * {@inheritdoc}
   */
  protected string $testedPropSourceMatcherClass = EntityFieldPropSourceMatcher::class;

  /**
   * {@inheritdoc}
   */
  protected static $modules = [
    // Create sample configurable fields on the `node` entity type.
    'field',
    'node',
    // All other core modules providing field types (in addition to the ones
    // installed by CanvasKernelTestBase).
    'comment',
    'datetime_range',
    'telephone',
  ];

  /**
   * {@inheritdoc}
   *
   * The same as the parent, but now keyed by entity Typed Data data type.
   *
   * Note: each of these expected matches is just an array representation of
   * an EntityFieldPropSource. For example:
   * @code
   * (new EntityFieldPropSource(StructuredDataPropExpression::fromString('ℹ︎␜entity:user␝default_langcode␞␟value')))->toArray()
   * @endcode
   * matches the first expectation.
   */
  protected array $expectedMatches = [
    // Only provide test expectations for content entity types for which a
    // Content Template could make sense.
    'entity:canvas_page' => FALSE,
    'entity:path_alias' => FALSE,
    'entity:file' => FALSE,
    // This would be 99% identical to `entity:media:baby_videos`.
    'entity:media:vacation_videos' => FALSE,
    // Covered by ::testDocumentShapeFileExtensionFiltering().
    'entity:media:archives' => FALSE,
    'entity:media:plain_text_notes' => FALSE,
    // An entity type with typically zero configurable fields.
    'entity:user' => [
      'type=boolean!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝status␞␟value'],
      ],
      'type=integer&maximum=2147483648&minimum=-2147483648!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝login␞␟value'],
      ],
      'type=string' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/color' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝name␞␟value'],
      'type=string&format=email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=idn-email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:user␝mail␞␟value'],
      ],
    ],
    // The typical example; with a variety of field types.
    'entity:node:foo' => [
      'type=array&items[type]=integer' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_an_integer_list␞␟value'],
      'type=array&items[type]=integer&minItems=1' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_an_integer_list␞␟value'],
      'type=array&items[type]=number' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_a_float_list␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_an_integer_list␞␟value'],
      ],
      'type=array&items[type]=string' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_a_string_list␞␟label'],
      'type=array&items[type]=string&minItems=1' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝many_from_a_string_list␞␟label'],
      'type=boolean!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝promote␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝sticky␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝status␞␟value'],
      ],
      'type=integer' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝one_from_an_integer_list␞␟value'],
      'type=integer!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟height'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟width'],
      ],
      'type=integer&maximum=2147483648&minimum=-2147483648!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_timestamp␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝login␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝login␞␟value'],
      ],
      'type=number' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝one_from_an_integer_list␞␟value'],
      'type=number!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟height'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟width'],
      ],
      'type=object&$ref=json-schema-definitions://canvas.module/date-range' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟{from↠value,to↠end_value}'],
      // Matched by media source class plus a non-empty intersection between
      // the source field's extensions and the document shape's
      // `x-allowed-file-extensions` list: press_releases allows `txt` next to
      // `doc docx pdf`, so it matches despite `txt` mapping to `text/plain`.
      // @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::matchDocumentShapeToMediaTypes()
      // @see \Drupal\canvas\ShapeMatcher\MediaSourceObjectShapes::getMediaTypesForSchemaObject()
      'type=object&$ref=' . JsonSchemaObjectRef::Document->value => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟{src↝entity␜␜entity:file␝uri␞␟url,filename↝entity␜␜entity:file␝filename␞␟value,filesize↝entity␜␜entity:file␝filesize␞␟value,mimetype↝entity␜␜entity:file␝filemime␞␟value}'],
      'type=object&$ref=' . JsonSchemaObjectRef::Image->value => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟{src↠src_with_alternate_widths,alt↠alt,width↠width,height↠height}'],
      'type=object&$ref=' . JsonSchemaObjectRef::Image->value . '!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟{src↠src_with_alternate_widths,width↝entity␜␜entity:file␝filesize␞␟value}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟{src↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url,alt↝entity␜␜entity:media␝revision_user␞␟entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value,height↝entity␜␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝filesize␞␟value}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟{src↠src_with_alternate_widths,width↝entity␜␜entity:file␝filesize␞␟value}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟{src↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url,alt↝entity␜␜entity:media␝revision_user␞␟entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value,height↝entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝filesize␞␟value}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟{src↠src_with_alternate_widths,width↝entity␜␜entity:file␝filesize␞␟value}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟{src↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url,alt↝entity␜␜entity:media␝revision_user␞␟entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value,height↝entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝filesize␞␟value}'],
      ],
      'type=object&$ref=' . JsonSchemaObjectRef::Video->value => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟{src↝entity␜␜entity:file␝uri␞␟url}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟{src↝entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url,poster↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url}'],
      ],
      'type=object&$ref=' . JsonSchemaObjectRef::Video->value . '!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟{src↝entity␜␜entity:file␝uri␞␟url}'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟{src↝entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url,poster↝entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url}'],
      ],
      'type=string' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝one_from_an_string_list␞␟label'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝title␞␟value'],
      ],
      'type=string!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟title'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟alt'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟title'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_log␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/color' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝title␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/color!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟title'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟alt'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟title'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_log␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/image-uri' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/image-uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-image-uri' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-image-uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-uri' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=date' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟end_value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟value'],
      ],
      'type=string&format=date-time' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟end_value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_event_duration␞␟value'],
      ],
      'type=string&format=email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=idn-email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=iri' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=iri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=iri-reference' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟url'],
      ],
      'type=string&format=iri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟uri'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟url'],
      ],
      'type=string&format=uri' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=uri-reference' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟url'],
      ],
      'type=string&format=uri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟uri'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟url'],
      ],
      'type=string&format=uri-reference&x-allowed-schemes[0]=http&x-allowed-schemes[1]=https' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_check_it_out␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟url'],
      ],
      'type=string&format=uri-reference&x-allowed-schemes[0]=http&x-allowed-schemes[1]=https!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝field_silly_image␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media:vacation_videos␝field_media_video_file_1␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝uid␞␟url'],
      ],
      'type=string&pattern=(.|\r?\n)*!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝marketing_docs␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_optional_vacation_videos␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝media_video_field␞␟entity␜␜entity:media␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:node:foo␝revision_log␞␟value'],
      ],
    ],
    // Two different media types — each powered by a different MediaSource.
    'entity:media:press_releases' => [
      'type=boolean!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝status␞␟value'],
      ],
      'type=integer!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value'],
      ],
      'type=integer&maximum=2147483648&minimum=-2147483648!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝login␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝login␞␟value'],
      ],
      'type=number!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value'],
      ],
      // The host media entity's own source field provides the document object
      // props directly.
      // @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::matchDocumentShapeToMediaTypes()
      'type=object&$ref=' . JsonSchemaObjectRef::Document->value => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟{src↝entity␜␜entity:file␝uri␞␟url,filename↝entity␜␜entity:file␝filename␞␟value,filesize↝entity␜␜entity:file␝filesize␞␟value,mimetype↝entity␜␜entity:file␝filemime␞␟value}'],
      'type=object&$ref=' . JsonSchemaObjectRef::Image->value . '!optional' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟{src↠src_with_alternate_widths,alt↝entity␜␜entity:file␝uid␞␟entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:file␝filesize␞␟value}',
      ],
      'type=string' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝name␞␟value'],
      'type=string!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/color' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝name␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/color!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/image-uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟src_with_alternate_widths'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-image-uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=idn-email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=iri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=iri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟url'],
      ],
      'type=string&format=uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=uri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟url'],
      ],
      'type=string&format=uri-reference&x-allowed-schemes[0]=http&x-allowed-schemes[1]=https!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝field_media_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝uid␞␟url'],
      ],
      'type=string&pattern=(.|\r?\n)*!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:press_releases␝revision_log_message␞␟value'],
    ],
    'entity:media:baby_videos' => [
      'type=boolean!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟display'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_default␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝status␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝default_langcode␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝status␞␟value'],
      ],
      'type=integer!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value'],
      ],
      'type=integer&maximum=2147483648&minimum=-2147483648!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝login␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝access␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝changed␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝created␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝login␞␟value'],
      ],
      'type=number!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝filesize␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝filesize␞␟value'],
      ],
      'type=object&$ref=' . JsonSchemaObjectRef::Image->value . '!optional' => [
        'sourceType' => PropSource::EntityField->value,
        'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟{src↠src_with_alternate_widths,alt↝entity␜␜entity:file␝uid␞␟entity␜␜entity:user␝name␞␟value,width↝entity␜␜entity:file␝filesize␞␟value}',
      ],
      'type=object&$ref=' . JsonSchemaObjectRef::Video->value => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟{src↝entity␜␜entity:file␝uri␞␟url}'],
      'type=string' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝name␞␟value'],
      'type=string!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/color' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝name␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/color!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟description'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_log_message␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝name␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝name␞␟value'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/image-uri!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟src_with_alternate_widths'],
      ],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-image-uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-uri' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&$ref=json-schema-definitions://canvas.module/stream-wrapper-uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=idn-email!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟entity␜␜entity:user␝mail␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝init␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟entity␜␜entity:user␝mail␞␟value'],
      ],
      'type=string&format=iri' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=iri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=iri-reference' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=iri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟url'],
      ],
      'type=string&format=uri' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=uri!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
      'type=string&format=uri-reference' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟value'],
      ],
      'type=string&format=uri-reference!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟value'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟url'],
      ],
      'type=string&format=uri-reference&x-allowed-schemes[0]=http&x-allowed-schemes[1]=https' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uri␞␟url'],
      'type=string&format=uri-reference&x-allowed-schemes[0]=http&x-allowed-schemes[1]=https!optional' => [
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝field_media_video_file␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_user␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uid␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟entity␜␜entity:file␝uri␞␟url'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝thumbnail␞␟src_with_alternate_widths'],
        ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝uid␞␟url'],
      ],
      'type=string&pattern=(.|\r?\n)*!optional' => ['sourceType' => PropSource::EntityField->value, 'expression' => 'ℹ︎␜entity:media:baby_videos␝revision_log_message␞␟value'],
    ],
  ];

  protected ?string $testedHostEntityTypeId = NULL;
  protected ?string $testedHostEntityBundle = NULL;

  /**
   * {@inheritdoc}
   */
  protected function setUp(): void {
    parent::setUp();
    $this->installEntitySchema('node');
    $this->installEntitySchema('field_storage_config');
    $this->installEntitySchema('field_config');
    // Create a "Foo" node type.
    NodeType::create([
      'name' => 'Foo',
      'type' => 'foo',
    ])->save();
    // Create a "silly image" field on the "Foo" node type.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'type' => 'image',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_silly_image',
      'bundle' => 'foo',
      'required' => TRUE,
    ])->save();
    // Create a "check it out" field.
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_check_it_out',
      'type' => 'link',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_check_it_out',
      'bundle' => 'foo',
      'required' => TRUE,
      'settings' => [
        'title' => LinkTitleVisibility::Optional->value,
        'link_type' => LinkItemInterface::LINK_GENERIC,
      ],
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
    // Drupal 12 needs the entity schema before field storages are created.
    $this->installEntitySchema('media');
    $this->createMediaType('video_file', ['id' => 'baby_videos']);
    $this->createMediaType('video_file', ['id' => 'vacation_videos']);
    FieldStorageConfig::create([
      'field_name' => 'media_video_field',
      'entity_type' => 'node',
      'type' => 'entity_reference',
      'settings' => [
        'target_type' => 'media',
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'A Media Video Field',
      'field_name' => 'media_video_field',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'entity_reference',
      'required' => TRUE,
      'settings' => [
        'handler_settings' => [
          'target_bundles' => [
            'baby_videos' => 'baby_videos',
            'vacation_videos' => 'vacation_videos',
          ],
        ],
      ],
    ])->save();
    // Optional, single-cardinality video media reference field.
    FieldStorageConfig::create([
      'field_name' => 'media_optional_vacation_videos',
      'entity_type' => 'node',
      'type' => 'entity_reference',
      'settings' => [
        'target_type' => 'media',
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'Vacation videos',
      'field_name' => 'media_optional_vacation_videos',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'entity_reference',
      'required' => FALSE,
      'settings' => [
        'handler_settings' => [
          'target_bundles' => [
            'vacation_videos' => 'vacation_videos',
          ],
        ],
      ],
    ])->save();
    $this->createMediaType('file', ['id' => 'press_releases']);
    // File media types whose source field extensions do not intersect the
    // document shape's `x-allowed-file-extensions` list. These must not match
    // the document shape.
    // @see \Drupal\canvas\ShapeMatcher\MediaSourceObjectShapes::getMediaTypesForSchemaObject()
    $this->createFileMediaTypeWithExtensions('archives', 'zip tar gz');
    $this->createFileMediaTypeWithExtensions('plain_text_notes', 'txt');
    FieldStorageConfig::create([
      'field_name' => 'marketing_docs',
      'entity_type' => 'node',
      'type' => 'entity_reference',
      'settings' => [
        'target_type' => 'media',
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'Marketing docs',
      'field_name' => 'marketing_docs',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'entity_reference',
      'required' => TRUE,
      'settings' => [
        'handler_settings' => [
          'target_bundles' => [
            // Targets `text/*` *and* `application/*`! Specifically:
            // - text/plain
            // - application/msword
            // - application/vnd.openxmlformats-officedocument.wordprocessingml.document
            // - application/pdf
            'press_releases' => 'press_releases',
          ],
        ],
      ],
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'one_from_an_integer_list',
      'entity_type' => 'node',
      'type' => 'list_integer',
      'cardinality' => 1,
      'settings' => [
        'allowed_values' => [
          // Make sure that 0 works as an option.
          0 => 'Zero',
          1 => 'One',
          // Make sure that option text is properly sanitized.
          2 => 'Some <script>dangerous</script> & unescaped <strong>markup</strong>',
        ],
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'A pre-defined integer',
      'field_name' => 'one_from_an_integer_list',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'list_integer',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'one_from_an_string_list',
      'entity_type' => 'node',
      'type' => 'list_string',
      'cardinality' => 1,
      'settings' => [
        'allowed_values' => [
          'first_key' => 'First Value',
          'second_key' => 'Second Value',
          // Make sure that the allowed value's label is properly sanitized.
          'sanitization_required' => 'Some <script>dangerous</script> & unescaped <strong>markup</strong>',
        ],
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'A pre-defined string',
      'field_name' => 'one_from_an_string_list',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'list_string',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'many_from_a_string_list',
      'entity_type' => 'node',
      'type' => 'list_string',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
      'settings' => [
        'allowed_values' => [
          'first_key' => 'First Value',
          'second_key' => 'Second Value',
        ],
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'Many pre-defined strings',
      'field_name' => 'many_from_a_string_list',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'list_string',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'many_from_an_integer_list',
      'entity_type' => 'node',
      'type' => 'list_integer',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
      'settings' => [
        'allowed_values' => [
          0 => 'Zero',
          1 => 'One',
        ],
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'Many pre-defined integers',
      'field_name' => 'many_from_an_integer_list',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'list_integer',
      'required' => TRUE,
    ])->save();
    FieldStorageConfig::create([
      'field_name' => 'many_from_a_float_list',
      'entity_type' => 'node',
      'type' => 'list_float',
      'cardinality' => FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED,
      'settings' => [
        'allowed_values' => [
          '1.5' => 'One point five',
          '2.5' => 'Two point five',
        ],
      ],
    ])->save();
    FieldConfig::create([
      'label' => 'Many pre-defined floats',
      'field_name' => 'many_from_a_float_list',
      'entity_type' => 'node',
      'bundle' => 'foo',
      'field_type' => 'list_float',
      'required' => TRUE,
    ])->save();
  }

  /**
   * {@inheritdoc}
   */
  public function register(ContainerBuilder $container): void {
    parent::register($container);
    $container->getDefinition(EntityFieldPropSourceMatcher::class)->setPublic(TRUE);
  }

  /**
   * {@inheritdoc}
   */
  protected function performMatch(bool $is_required, PropShape $prop_shape): array {
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    \assert(\is_string($this->testedHostEntityTypeId));
    \assert(\is_string($this->testedHostEntityBundle));
    return $matcher->match($is_required, $prop_shape, $this->testedHostEntityTypeId, $this->testedHostEntityBundle);
  }

  public function test(): void {
    $original_expected_matches = $this->expectedMatches;

    // Gather the full list of fieldable entity types' IDs and bundles to find
    // matches for.
    $entity_types = $this->container->get(EntityTypeManagerInterface::class)->getDefinitions();
    $bundle_info = $this->container->get(EntityTypeBundleInfoInterface::class);
    foreach ($entity_types as $entity_type_id => $entity_type) {
      if (!$entity_type->entityClassImplements(FieldableEntityInterface::class)) {
        continue;
      }
      $bundles = \array_keys($bundle_info->getBundleInfo($entity_type_id));
      foreach ($bundles as $bundle) {
        $entity_type_and_bundle = EntityDataDefinition::create($entity_type_id, $bundle);
        if (!\array_key_exists($entity_type_and_bundle->getDataType(), $original_expected_matches)) {
          throw new \OutOfRangeException('Test expectations incomplete — missing: ' . $entity_type_and_bundle->getDataType());
        }
        $expectations = $original_expected_matches[$entity_type_and_bundle->getDataType()];
        if ($expectations === FALSE) {
          // It may be technically possible to compute matches, but they would
          // never be used. Do not test what is not used. That increases the
          // maintenance burden unnecessarily.
          continue;
        }

        // Manipulate $this->expectedMatches and then call the parent. The
        // parent can hence remain simple.
        $this->expectedMatches = $expectations;
        $this->testedHostEntityTypeId = $entity_type_id;
        $this->testedHostEntityBundle = $bundle;
        parent::test();
      }
    }
  }

  /**
   * Tests content-entity-reference prop matching.
   *
   * @param array<string, string> $constraints
   *   The `x-allowed-entity-type-id` (and optionally `x-allowed-bundle`).
   * @param array{type?: 'array', maxItems?: int<2, max>} $list_schema
   *   Empty for a single content-entity-reference prop. Otherwise, the
   *   array-level keys of a list of content-entity-references prop.
   * @param list<string> $expected_present
   *   Host-entity reference field names that MUST be matched.
   * @param list<string> $expected_absent
   *   Host-entity reference field names that MUST NOT be matched.
   *
   * @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::matchContentEntityReferenceShape()
   */
  #[DataProvider('provideContentEntityReferencePropMatches')]
  public function testContentEntityReferencePropMatching(array $constraints, array $list_schema, array $expected_present, array $expected_absent): void {
    // Referenceable bundles for the bundled target cases.
    NodeType::create(['type' => 'article', 'name' => 'Article'])->save();
    NodeType::create(['type' => 'news_item', 'name' => 'News item'])->save();

    // Host-entity reference fields attached to the "foo" node type:
    // - field_ref_user     → user                      (bundleless target)
    // - field_ref_article  → node:article              (bundled, article-only)
    // - field_ref_news     → node:news_item            (bundled, news_item-only)
    // - field_ref_multi    → node:[article, news_item] (bundled, multi-bundle)
    // - field_ref_any_node → node                      (no target_bundles)
    // - field_ref_news_3   → node:news_item            (cardinality 3)
    // - field_ref_news_all → node:news_item            (unlimited cardinality)
    $this->createEntityReferenceField('node', 'foo', 'field_ref_user', 'Referenced user', 'user', 'default', [], cardinality: 1);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_article', 'Referenced article', 'node', 'default', ['target_bundles' => ['article']], cardinality: 1);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_news', 'Referenced news item', 'node', 'default', ['target_bundles' => ['news_item']], cardinality: 1);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_multi', 'Referenced multi', 'node', 'default', ['target_bundles' => ['article', 'news_item']], cardinality: 1);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_any_node', 'Referenced any node', 'node', 'default', [], cardinality: 1);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_news_3', 'Referenced news items (3)', 'node', 'default', ['target_bundles' => ['news_item']], cardinality: 3);
    $this->createEntityReferenceField('node', 'foo', 'field_ref_news_all', 'Referenced news items (all)', 'node', 'default', ['target_bundles' => ['news_item']], cardinality: FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED);

    $prop_schema = JsonSchemaObjectRef::ContentEntityReference->asPropShapeArray() + $constraints;
    if ($list_schema) {
      $prop_schema = $list_schema + ['items' => $prop_schema];
    }
    $prop_shape = PropShape::normalize($prop_schema);
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    $matches = $matcher->match(FALSE, $prop_shape, 'node', 'foo');

    $matched_field_names = \array_values(\array_map(
      fn (EntityFieldPropSource $s): string => $s->expression->getFieldName(),
      $matches,
    ));

    foreach ($expected_present as $field_name) {
      self::assertContains($field_name, $matched_field_names, \sprintf('Expected "%s" to be matched.', $field_name));
    }
    foreach ($expected_absent as $field_name) {
      self::assertNotContains($field_name, $matched_field_names, \sprintf('Expected "%s" NOT to be matched.', $field_name));
    }
  }

  /**
   * Tests that document shape matching filters by allowed file extensions.
   *
   * The document shape's `x-allowed-file-extensions` annotation must narrow
   * both matching paths: media types matched by source class, and plain file
   * fields matched property by property. A field matches when its extensions
   * intersect the shape's list; a field whose extensions all fall outside the
   * list must not match, even when they map to the `application` MIME media
   * type (`zip`).
   *
   * @see \Drupal\canvas\ShapeMatcher\MediaSourceObjectShapes::getMediaTypesForSchemaObject()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\UriTargetFileExtensionsConstraint
   */
  public function testDocumentShapeFileExtensionFiltering(): void {
    // Plain file fields on the "foo" node type, for the scalar matching path.
    foreach (['field_pdf_download' => 'pdf', 'field_zip_download' => 'zip'] as $field_name => $file_extensions) {
      FieldStorageConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'type' => 'file',
      ])->save();
      FieldConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'bundle' => 'foo',
        'settings' => [
          'file_extensions' => $file_extensions,
        ],
      ])->save();
    }

    $prop_shape = JsonSchemaObjectRef::Document->asPropShape();
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);

    // Host media types: press_releases allows `txt doc docx pdf`, which
    // intersects the document shape's list, so its source field matches. The
    // zip-only and txt-only File media types must not match.
    self::assertNotSame([], $matcher->match(FALSE, $prop_shape, 'media', 'press_releases'));
    self::assertSame([], $matcher->match(FALSE, $prop_shape, 'media', 'archives'));
    self::assertSame([], $matcher->match(FALSE, $prop_shape, 'media', 'plain_text_notes'));

    // Host node type: the pdf-only file field and the press_releases media
    // reference match; the zip-only file field must not.
    $expressions = \array_map(
      fn (EntityFieldPropSource $s): string => (string) $s->expression,
      $matcher->match(FALSE, $prop_shape, 'node', 'foo'),
    );
    self::assertNotEmpty(\array_filter($expressions, fn (string $e): bool => \str_contains($e, 'field_pdf_download')));
    self::assertNotEmpty(\array_filter($expressions, fn (string $e): bool => \str_contains($e, 'marketing_docs')));
    self::assertSame([], \array_filter($expressions, fn (string $e): bool => \str_contains($e, 'field_zip_download')));
  }

  public function testMultiValuedStringListMatchesArrayOfStrings(): void {
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    $prop_shape = PropShape::normalize([
      'type' => 'array',
      'items' => ['type' => 'string'],
      'minItems' => 1,
    ]);

    $matches = \array_map(
      fn (EntityFieldPropSource $s): string => (string) $s->expression,
      $matcher->match(TRUE, $prop_shape, 'node', 'foo'),
    );

    self::assertNotEmpty(\array_filter(
      $matches,
      fn (string $match): bool => \str_starts_with($match, 'ℹ︎␜entity:node:foo␝many_from_a_string_list␞␟')
    ));
  }

  public function testMultiValuedIntegerListMatchesArrayOfIntegers(): void {
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    $prop_shape = PropShape::normalize([
      'type' => 'array',
      'items' => ['type' => 'integer'],
      'minItems' => 1,
    ]);

    $matches = \array_map(
      fn (EntityFieldPropSource $s): string => (string) $s->expression,
      $matcher->match(TRUE, $prop_shape, 'node', 'foo'),
    );

    self::assertContains('ℹ︎␜entity:node:foo␝many_from_an_integer_list␞␟value', $matches);
  }

  public function testMultiValuedFloatListMatchesArrayOfNumbers(): void {
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    $prop_shape = PropShape::normalize([
      'type' => 'array',
      'items' => ['type' => 'number'],
      'minItems' => 1,
    ]);

    $matches = \array_map(
      fn (EntityFieldPropSource $s): string => (string) $s->expression,
      $matcher->match(TRUE, $prop_shape, 'node', 'foo'),
    );

    self::assertContains('ℹ︎␜entity:node:foo␝many_from_a_float_list␞␟value', $matches);
  }

  /**
   * Tests string semantics declared in a field type plugin definition.
   *
   * A plain `type: string` prop only matches prose. A field type that Canvas
   * does not override can declare which of its properties contain prose.
   *
   * @see \Drupal\canvas\Plugin\Validation\Constraint\StringSemanticsConstraint::FIELD_TYPE_DEFINITION_KEY
   * @see \Drupal\canvas\Hook\ShapeMatchingHooks::addDeclaredStringSemantics()
   * @see \Drupal\canvas_test_string_semantics\Hook\CanvasTestStringSemanticsHooks
   */
  public function testDeclaredStringSemantics(): void {
    // Also adds the `string_semantics_base` base field to all node types.
    $this->container->get(ModuleInstallerInterface::class)->install(['canvas_test_string_semantics']);
    foreach (['field_semantics', 'field_structured_label'] as $field_name) {
      FieldStorageConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'type' => StringSemanticsTestItem::PLUGIN_ID,
      ])->save();
      FieldConfig::create([
        'entity_type' => 'node',
        'field_name' => $field_name,
        'bundle' => 'foo',
      ])->save();
    }

    // Only the `label` property is declared as prose, and only the base field
    // and `field_semantics` keep that declared semantic. Not matched:
    // - `code`: no declared semantic, so the default (structured) applies
    // - `pinned`: the field type defines its semantic itself
    // - `field_structured_label`'s `label`: that field sets its semantic itself
    self::assertSame([
      'ℹ︎␜entity:node:foo␝field_semantics␞␟label',
      'ℹ︎␜entity:node:foo␝string_semantics_base␞␟label',
    ], self::matchPlainStringProp(['field_semantics', 'field_structured_label', 'string_semantics_base']));
  }

  /**
   * Tests the string semantics Canvas declares for the Address module.
   *
   * @see \Drupal\canvas\Hook\ShapeMatchingHooks::fieldInfoAlter()
   */
  #[RequiresMethod(AddressItem::class, 'propertyDefinitions')]
  public function testAddressStringSemantics(): void {
    $this->container->get(ModuleInstallerInterface::class)->install(['address']);
    FieldStorageConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_address',
      'type' => 'address',
    ])->save();
    FieldConfig::create([
      'entity_type' => 'node',
      'field_name' => 'field_address',
      'bundle' => 'foo',
    ])->save();

    // Not matched: `country_code` and `langcode`.
    self::assertSame([
      'ℹ︎␜entity:node:foo␝field_address␞␟additional_name',
      'ℹ︎␜entity:node:foo␝field_address␞␟address_line1',
      'ℹ︎␜entity:node:foo␝field_address␞␟address_line2',
      'ℹ︎␜entity:node:foo␝field_address␞␟address_line3',
      'ℹ︎␜entity:node:foo␝field_address␞␟administrative_area',
      'ℹ︎␜entity:node:foo␝field_address␞␟dependent_locality',
      'ℹ︎␜entity:node:foo␝field_address␞␟family_name',
      'ℹ︎␜entity:node:foo␝field_address␞␟given_name',
      'ℹ︎␜entity:node:foo␝field_address␞␟locality',
      'ℹ︎␜entity:node:foo␝field_address␞␟organization',
      'ℹ︎␜entity:node:foo␝field_address␞␟postal_code',
      'ℹ︎␜entity:node:foo␝field_address␞␟sorting_code',
    ], self::matchPlainStringProp(['field_address']));
  }

  /**
   * Matches an optional `type: string` prop against fields of "Foo" nodes.
   *
   * @param list<string> $field_names
   *   The names of the fields whose matches to return.
   *
   * @return list<string>
   *   The matched prop expressions, sorted.
   */
  private static function matchPlainStringProp(array $field_names): array {
    $matcher = \Drupal::service(EntityFieldPropSourceMatcher::class);
    \assert($matcher instanceof EntityFieldPropSourceMatcher);
    $matches = \array_filter(
      $matcher->match(FALSE, PropShape::normalize(['type' => 'string']), 'node', 'foo'),
      fn (EntityFieldPropSource $s): bool => \in_array($s->expression->getFieldName(), $field_names, TRUE),
    );
    $expressions = \array_values(\array_map(
      fn (EntityFieldPropSource $s): string => (string) $s->expression,
      $matches,
    ));
    sort($expressions);
    return $expressions;
  }

  /**
   * Creates a File media type whose source field allows the given extensions.
   */
  private function createFileMediaTypeWithExtensions(string $id, string $file_extensions): void {
    $media_type = $this->createMediaType('file', ['id' => $id]);
    $source_field_definition = $media_type->getSource()->getSourceFieldDefinition($media_type);
    \assert($source_field_definition instanceof FieldConfig);
    $source_field_definition->setSetting('file_extensions', $file_extensions);
    $source_field_definition->save();
  }

  public static function provideContentEntityReferencePropMatches(): \Generator {
    yield 'bundleless target (user)' => [
      'constraints' => ['x-allowed-entity-type-id' => 'user'],
      'list_schema' => [],
      'expected_present' => ['field_ref_user'],
      'expected_absent' => ['field_ref_article', 'field_ref_news', 'field_ref_multi', 'field_ref_any_node', 'field_ref_news_3', 'field_ref_news_all'],
    ];
    // Strict single-bundle equality: only a host field whose referenceable
    // bundles set is exactly `[$x_allowed_bundle]` qualifies. A multi-bundle
    // host field could surface a non-matching bundle at runtime, and an
    // unrestricted field enumerates every bundle of the target entity type;
    // neither can guarantee the prop's contract.
    //
    // Omitting `x-allowed-bundle` for a bundled entity type is intentionally
    // not exercised — `ComponentMetadataRequirementsChecker` rejects that
    // shape upstream, so the matcher's missing-bundle branch is reachable
    // only for bundle-less target entity types (asserted at runtime).
    yield 'bundled target (node:article)' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'article'],
      'list_schema' => [],
      'expected_present' => ['field_ref_article'],
      'expected_absent' => ['field_ref_user', 'field_ref_news', 'field_ref_multi', 'field_ref_any_node', 'field_ref_news_3', 'field_ref_news_all'],
    ];
    // Strict cardinality: a single prop matches only a cardinality-1 field, and
    // a list prop matches only a multi-valued field.
    // @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::fieldCardinalityMatchesJsonSchemaCardinality()
    yield 'bundled target (node:news_item)' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'news_item'],
      'list_schema' => [],
      'expected_present' => ['field_ref_news'],
      'expected_absent' => ['field_ref_user', 'field_ref_article', 'field_ref_multi', 'field_ref_any_node', 'field_ref_news_3', 'field_ref_news_all'],
    ];
    // An unlimited list matches only an unlimited field.
    // @todo Consider matching an unlimited list prop (no `maxItems`) against fields with a limited cardinality too, not only FieldStorageDefinitionInterface::CARDINALITY_UNLIMITED, in https://www.drupal.org/i/3522718
    yield 'list of bundled targets (node:news_item), unlimited' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'news_item'],
      'list_schema' => ['type' => 'array'],
      'expected_present' => ['field_ref_news_all'],
      'expected_absent' => ['field_ref_user', 'field_ref_article', 'field_ref_news', 'field_ref_multi', 'field_ref_any_node', 'field_ref_news_3'],
    ];
    // A list with a maximum matches a field with a lower cardinality. It does
    // not match an unlimited field: that field can hold more entities than the
    // list.
    yield 'list of bundled targets (node:news_item), maxItems 5' => [
      'constraints' => ['x-allowed-entity-type-id' => 'node', 'x-allowed-bundle' => 'news_item'],
      'list_schema' => ['type' => 'array', 'maxItems' => 5],
      'expected_present' => ['field_ref_news_3'],
      'expected_absent' => ['field_ref_user', 'field_ref_article', 'field_ref_news', 'field_ref_multi', 'field_ref_any_node', 'field_ref_news_all'],
    ];
  }

}
