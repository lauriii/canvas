<?php

declare(strict_types=1);

namespace Drupal\canvas\ShapeMatcher;

use Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase;
use Drupal\canvas\PropExpressions\Component\ComponentPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\EntityFieldBasedPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\FieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\Labeler;
use Drupal\canvas\PropExpressions\StructuredData\ObjectPropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\ReferencedBundleSpecificBranches;
use Drupal\canvas\PropExpressions\StructuredData\ReferenceFieldPropExpression;
use Drupal\canvas\PropExpressions\StructuredData\ReferencePropExpressionInterface;
use Drupal\canvas\PropExpressions\StructuredData\ScalarPropExpressionInterface;
use Drupal\canvas\PropShape\EphemeralPropShapeRepository;
use Drupal\canvas\PropShape\PropShape;
use Drupal\canvas\PropSource\EntityFieldPropSource;
use Drupal\canvas\PropSource\HostEntityUrlPropSource;
use Drupal\canvas\PropSource\LinkablePropSourceInterface;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\TypedData\BetterEntityDataDefinition;
use Drupal\Component\Utility\NestedArray;
use Drupal\Component\Utility\SortArray;
use Drupal\Core\Entity\ContentEntityTypeInterface;
use Drupal\Core\Entity\EntityDisplayRepositoryInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface;
use Drupal\Core\Field\FieldDefinitionInterface;
use Drupal\Core\Field\Plugin\Field\FieldType\DecimalItem;
use Drupal\Core\Field\Plugin\Field\FieldType\EntityReferenceItem;
use Drupal\Core\Field\TypedData\FieldItemDataDefinitionInterface;
use Drupal\Core\Session\AnonymousUserSession;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\Core\Theme\Component\ComponentMetadata;
use Drupal\file\Plugin\Field\FieldType\FileItem;

/**
 * Suggests prop sources for a component's props in a host entity type + bundle.
 *
 * For all props of an SDC (or equivalent, described using JSON Schema)
 * - find all viable structured prop sources that match the prop's shape
 * - generate human-readable labels
 *
 * The following prop source types should be suggested, based on shape matches,
 * with guarantees that each suggestion can indeed correctly populate the given
 * component's props:
 * - EntityFieldPropSources — these suggest fields (on the host entity
 *   type+bundle)
 * - HostEntityUrlPropSources — these suggest (relative or absolute) URLs
 * - AdaptedPropSource — these suggest adapters
 *
 * @see \Drupal\Core\Theme\Component\ComponentMetadata
 * @see \Drupal\canvas\PropShape\PropShape
 * @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher
 * @see \Drupal\canvas\ShapeMatcher\AdaptedPropSourceMatcher
 * @see \Drupal\canvas\ShapeMatcher\HostEntityUrlPropSourceMatcher
 * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::getComponentInputsForMetadata()
 * @internal
 *
 * @phpstan-type AdapterSuggestionInput array{name: string, required: bool, mirrorsOutput: bool, schema: array<string, mixed>|null, candidates: list<array{id: string, label: string, source: array<string, mixed>}>, static: array<string, mixed>|null, staticTextProperty: string|null}
 * @phpstan-type AdapterSuggestion array{id: string, label: string, adapter: array{id: string, inputs: list<AdapterSuggestionInput>}}
 */
final readonly class PropSourceSuggester {

  public function __construct(
    private EntityFieldPropSourceMatcher $entityFieldPropSourceMatcher,
    private AdaptedPropSourceMatcher $adaptedPropSourceMatcher,
    private HostEntityUrlPropSourceMatcher $hostEntityUrlPropSourceMatcher,
    private HostEntityPropSourceMatcher $hostEntityPropSourceMatcher,
    private EntityDisplayRepositoryInterface $entityDisplayRepository,
    private Labeler $labeler,
    private EntityTypeManagerInterface $entityTypeManager,
    private EphemeralPropShapeRepository $propShapeRepository,
  ) {}

  /**
   * Whether the expression uses a field/field property considered irrelevant.
   *
   * These are subjective decisions, intended to improve the UX.
   *
   * For example:
   * - an entity's revision log message is very unlikely to ever be displayed
   * - a reference to a File entity is very unlikely to ever need to display the
   *   owner of the File
   * - et cetera
   *
   * @todo Refactor after https://www.drupal.org/project/drupal/issues/3557353
   */
  private function isConsideredIrrelevant(EntityFieldBasedPropExpressionInterface $expression): bool {
    $entity_type_id = $expression->getHostEntityDataDefinition()->getEntityTypeId();
    \assert(\is_string($entity_type_id));
    $expression_field_name = $expression->getFieldName();
    $referenced_entity_type_id = $expression instanceof ReferencePropExpressionInterface
      ? $expression->getTargetExpression()->getHostEntityDataDefinition()->getEntityTypeId()
      : NULL;
    $referenced_expression_field_name = $expression instanceof ReferencePropExpressionInterface
      ? $expression->getTargetExpression()->getFieldName()
      : NULL;

    // Node-specific heuristics:
    // 1. never suggest `promote` base field
    // 2. never suggest `sticky` base field
    if ($entity_type_id === 'node' && \in_array($expression_field_name, ['promote', 'sticky'], TRUE)) {
      return TRUE;
    }

    // File-specific heuristics:
    // 1. do not suggest `uid` base field if the File entity was referenced
    if ($referenced_entity_type_id === 'file' && $expression instanceof ReferencePropExpressionInterface && $referenced_expression_field_name === 'uid') {
      return TRUE;
    }

    // Generic heuristics:
    // 1. never suggest `default_langcode` base field
    // 2. never suggest `revision_log_message` base field
    // 3. never suggest `revision_default` base field
    // 4. never suggest content_translation's `content_translation_source` and
    //    `content_translation_outdated` base fields, added with fixed names to
    //    a content entity type when one of its bundles is translatable.
    // @see \Drupal\content_translation\ContentTranslationHandler::fieldStorageDefinitions()
    $content_entity_type_definition = $this->entityTypeManager->getDefinition($entity_type_id);
    \assert($content_entity_type_definition instanceof ContentEntityTypeInterface);
    $is_irrelevant = \in_array($expression_field_name, [
      $content_entity_type_definition->getKey('default_langcode'),
      $content_entity_type_definition->getRevisionMetadataKey('revision_default'),
      $content_entity_type_definition->getRevisionMetadataKey('revision_log_message'),
      'content_translation_source',
      'content_translation_outdated',
    ], TRUE);
    if ($is_irrelevant) {
      return TRUE;
    }

    // Recurse, if needed.
    return match (TRUE) {
      $expression instanceof ReferencePropExpressionInterface => $this->isConsideredIrrelevant($expression->getTargetExpression()),
      $expression instanceof ObjectPropExpressionInterface => array_any(
        $expression->getObjectExpressions(),
        // PHPStan incorrectly flags this error. It fails to conclude that the
        // function argument already is of the correct type.
        // @phpstan-ignore argument.type
        $this->isConsideredIrrelevant(...),
      ),
      default => FALSE,
    };
  }

  /**
   * Whether the expression is considered irrelevant for an adapter input slot.
   *
   * An adapter input slot lists its candidates in a small picker, repeated
   * for every slot: what an author will not transform is noise there. On top
   * of ::isConsideredIrrelevant(), a slot does not offer:
   * - the revision user and the revision creation time of an entity: the
   *   author and the created and changed dates cover those needs
   * - the pixel dimensions of an image, and the size and status of a file
   * - a field that an anonymous visitor may not view, such as the status or
   *   the email addresses of a user account: the template would fail for
   *   every visitor, while the live preview (which evaluates as the editor)
   *   works
   *
   * These are subjective decisions too. They only affect what a slot offers:
   * a stored prop source that uses such a field keeps evaluating.
   *
   * @param \Drupal\canvas\PropExpressions\StructuredData\EntityFieldBasedPropExpressionInterface $expression
   *   The expression of a candidate.
   * @param array<string, mixed> $slot_memo
   *   Memoizes the field access results.
   */
  private function isConsideredIrrelevantForSlot(EntityFieldBasedPropExpressionInterface $expression, array &$slot_memo): bool {
    if ($this->isConsideredIrrelevant($expression)) {
      return TRUE;
    }
    foreach (self::getFieldsReadBy($expression) as [$entity_data_definition, $field_name, $scalar_property_name]) {
      $entity_type_id = $entity_data_definition->getEntityTypeId();
      \assert(\is_string($entity_type_id));
      $entity_type = $this->entityTypeManager->getDefinition($entity_type_id);
      if ($entity_type instanceof ContentEntityTypeInterface && \in_array($field_name, [
        $entity_type->getRevisionMetadataKey('revision_user'),
        $entity_type->getRevisionMetadataKey('revision_created'),
      ], TRUE)) {
        return TRUE;
      }
      if ($entity_type_id === 'file' && $scalar_property_name !== NULL && \in_array($field_name, ['filesize', 'status'], TRUE)) {
        return TRUE;
      }
      $field_definition = $entity_data_definition->getPropertyDefinition($field_name);
      if (!$field_definition instanceof FieldDefinitionInterface) {
        continue;
      }
      if (\in_array($scalar_property_name, ['width', 'height'], TRUE) && \is_a($field_definition->getItemDefinition()->getClass(), FileItem::class, TRUE)) {
        return TRUE;
      }
      $memo_key = "anonymous-view-access:$entity_type_id:$field_name";
      $slot_memo[$memo_key] ??= $this->entityTypeManager
        ->getAccessControlHandler($entity_type_id)
        ->fieldAccess('view', $field_definition, new AnonymousUserSession());
      if (!$slot_memo[$memo_key]) {
        return TRUE;
      }
    }
    return FALSE;
  }

  /**
   * Lists the entity fields an expression reads, following references.
   *
   * @return list<array{0: \Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface, 1: string, 2: string|null}>
   *   For every field: the entity type (and bundle) it is a field of, the
   *   field name, and the name of the field property when that property is
   *   the value the expression evaluates to. That name is NULL for a field
   *   that is only followed as a reference, and for the fields of an
   *   object-shaped value (an image with its dimensions).
   */
  private static function getFieldsReadBy(EntityFieldBasedPropExpressionInterface $expression, bool $is_object_part = FALSE): array {
    $fields = [
      [
        $expression->getHostEntityDataDefinition(),
        $expression->getFieldName(),
        !$is_object_part && $expression instanceof ScalarPropExpressionInterface ? $expression->getFieldPropertyName() : NULL,
      ],
    ];
    $references = [];
    if ($expression instanceof ReferenceFieldPropExpression) {
      $references[] = $expression;
    }
    elseif ($expression instanceof ObjectPropExpressionInterface) {
      $is_object_part = TRUE;
      $references = \array_filter(
        $expression->getObjectExpressions(),
        fn (object $object_expression): bool => $object_expression instanceof ReferenceFieldPropExpression,
      );
    }
    foreach ($references as $reference) {
      \assert($reference instanceof ReferenceFieldPropExpression);
      $referenced_expressions = $reference->referenced instanceof ReferencedBundleSpecificBranches
        ? $reference->referenced->bundleSpecificReferencedExpressions
        : [$reference->referenced];
      foreach ($referenced_expressions as $referenced_expression) {
        $fields = [...$fields, ...self::getFieldsReadBy($referenced_expression, $is_object_part)];
      }
    }
    return $fields;
  }

  /**
   * @param string $component_plugin_id
   * @param \Drupal\Core\Theme\Component\ComponentMetadata $component_metadata
   * @param \Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface $host_entity_type
   *   Host entity type + bundle, necessary to suggest certain types of prop
   *   sources.
   *
   * @return array<string, array{required: bool, entity-field: array<string, EntityFieldPropSource>, adapter: list<AdapterSuggestion>, host-entity-url: array<string, HostEntityUrlPropSource>, host-entity: array<string, \Drupal\canvas\PropSource\HostEntityPropSource>}>
   */
  public function suggest(string $component_plugin_id, ComponentMetadata $component_metadata, EntityDataDefinitionInterface $host_entity_type): array {
    $host_entity_type_id = $host_entity_type->getEntityTypeId();
    \assert(\is_string($host_entity_type_id));
    $bundles = $host_entity_type->getBundles();
    \assert(\is_array($bundles) && !empty($bundles));
    $host_entity_type_bundle = reset($bundles);

    // 1. Get raw matches.
    $raw_matches = $this->getRawMatches($component_plugin_id, $component_metadata, $host_entity_type_id, $host_entity_type_bundle);

    // 2. Process (filter and order) matches based on context and what Drupal
    //    considers best practices.
    $processed_matches = [];
    foreach ($raw_matches as $cpe => $m) {
      // Bucket the raw matches by field name. The field name order is
      // determined by the form display, to ensure a familiar order for Site
      // Builders. (Later, filter away empty ones).
      $expected_order = $this->entityDisplayRepository->getFormDisplay(
        $host_entity_type_id,
        $host_entity_type_bundle
      )->getComponents();
      uasort($expected_order, SortArray::sortByWeightElement(...));
      $bucketed_by_field = array_fill_keys(
        \array_keys($expected_order),
        [],
      );
      // Push each expression into the right (field) bucket, but only if
      // considered relevant.
      foreach ($m[PropSource::EntityField->value] as $s) {
        $expr = $s->expression;
        if ($this->isConsideredIrrelevant($expr)) {
          continue;
        }
        $bucketed_by_field[$expr->getFieldName()][] = $s;
      }
      // Keep only non-empty (field) buckets.
      $bucketed_by_field = \array_map('array_filter', $bucketed_by_field);
      $processed_matches[$cpe][PropSource::EntityField->value] = $bucketed_by_field;

      // @todo filtering
      $processed_matches[$cpe][PropSource::Adapter->value] = $m[PropSource::Adapter->value];

      // Nothing to do for HostEntityUrlPropSource matches.
      $processed_matches[$cpe][PropSource::HostEntityUrl->value] = $m[PropSource::HostEntityUrl->value];

      // Nothing to do for HostEntityPropSource matches.
      $processed_matches[$cpe][PropSource::HostEntity->value] = $m[PropSource::HostEntity->value];
    }

    // 3. Generate appropriate labels for each. And specify whether required.
    $suggestions = [];
    foreach ($processed_matches as $cpe => $m) {
      // Required property or not?
      $prop_name = ComponentPropExpression::fromString($cpe)->propName;
      /** @var array<string, mixed> $schema */
      $schema = $component_metadata->schema;
      $suggestions[$cpe]['required'] = \in_array($prop_name, $schema['required'] ?? [], TRUE);

      // Field instances.
      $suggestions[$cpe][PropSource::EntityField->value] = [];
      if (!empty($m[PropSource::EntityField->value])) {
        $dynamic_prop_sources_in_entity_form_display_order = NestedArray::mergeDeep(...$m[PropSource::EntityField->value]);
        $suggestions[$cpe][PropSource::EntityField->value] = array_combine(
          \array_map(
            fn (EntityFieldPropSource $s) => (string) Labeler::flatten($this->labeler->label($s->expression, $host_entity_type)),
            $dynamic_prop_sources_in_entity_form_display_order
          ),
          $dynamic_prop_sources_in_entity_form_display_order
        );
      }

      // Adapters: already client-ready representations, ordered by label.
      // @see ::buildAdapterSuggestions()
      $suggestions[$cpe][PropSource::Adapter->value] = $m[PropSource::Adapter->value];

      // Host entity URLs: generate labels, retain match order.
      $suggestions[$cpe][PropSource::HostEntityUrl->value] = array_combine(
        \array_map(
          fn (HostEntityUrlPropSource $s): string => (string) $s->label($host_entity_type),
          $m[PropSource::HostEntityUrl->value],
        ),
        $m[PropSource::HostEntityUrl->value],
      );

      // Host entity: at most one match by definition.
      // @see \Drupal\canvas\ShapeMatcher\HostEntityPropSourceMatcher::match()
      $suggestions[$cpe][PropSource::HostEntity->value] = [];
      $host_entity_match = $m[PropSource::HostEntity->value][0] ?? NULL;
      if ($host_entity_match !== NULL) {
        $label = (string) $host_entity_match->label($host_entity_type);
        $suggestions[$cpe][PropSource::HostEntity->value][$label] = $host_entity_match;
      }
    }

    return $suggestions;
  }

  /**
   * @return array<string, array{entity-field: array<EntityFieldPropSource>, adapter: list<AdapterSuggestion>, host-entity-url: array<HostEntityUrlPropSource>, host-entity: array<\Drupal\canvas\PropSource\HostEntityPropSource>}>
   */
  private function getRawMatches(string $component_plugin_id, ComponentMetadata $component_metadata, string $host_entity_type, string $host_entity_bundle): array {
    $raw_matches = [];
    // Memoizes computed field candidates and static source templates for the
    // adapter input slots, because the same shapes recur across the adapters
    // and props of a single suggestion request.
    $slot_memo = [];

    foreach (JsonSchemaPropsComponentSourceBase::getComponentInputsForMetadata($component_plugin_id, $component_metadata) as $cpe_string => $prop_shape) {
      $cpe = ComponentPropExpression::fromString($cpe_string);
      // @see https://json-schema.org/understanding-json-schema/reference/object#required
      // @see https://json-schema.org/learn/getting-started-step-by-step#required
      $is_required = \in_array($cpe->propName, $component_metadata->schema['required'] ?? [], TRUE);
      $schema = $prop_shape->resolvedSchema;

      $raw_matches[(string) $cpe][PropSource::EntityField->value] = $this->entityFieldPropSourceMatcher->match($is_required, $prop_shape, $host_entity_type, $host_entity_bundle);
      // @todo Remove these hard-coded bits with generic logic in https://www.drupal.org/project/canvas/issues/3563960
      if ($schema === ['type' => 'string', 'format' => 'date'] && $host_entity_type === 'node') {
        $created_as_date_string = (new EntityFieldPropSource(
          new FieldPropExpression(BetterEntityDataDefinition::create('node'), 'created', NULL, 'value'),
        ))->withAdapter('unix_to_date');
        $changed_as_date_string = (new EntityFieldPropSource(
          expression: new FieldPropExpression(BetterEntityDataDefinition::create('node'), 'changed', NULL, 'value'),
        ))->withAdapter('unix_to_date');
        $raw_matches[(string) $cpe][PropSource::EntityField->value][] = $created_as_date_string;
        $raw_matches[(string) $cpe][PropSource::EntityField->value][] = $changed_as_date_string;
      }
      $raw_matches[(string) $cpe][PropSource::Adapter->value] = $this->buildAdapterSuggestions(
        $this->adaptedPropSourceMatcher->match($is_required, $prop_shape),
        $is_required,
        $prop_shape,
        $host_entity_type,
        $host_entity_bundle,
        $slot_memo,
      );
      $raw_matches[(string) $cpe][PropSource::HostEntityUrl->value] = $this->hostEntityUrlPropSourceMatcher->match($is_required, $prop_shape);
      $raw_matches[(string) $cpe][PropSource::HostEntity->value] = $this->hostEntityPropSourceMatcher->match($is_required, $prop_shape, $host_entity_type, $host_entity_bundle);
    }

    return $raw_matches;
  }

  /**
   * The shapes offered as field candidates for "any"-shaped adapter inputs.
   *
   * An input declared with an empty (`[]`) schema accepts any value; there is
   * no single shape to match fields against, so candidates are the union of
   * fields matching these shapes: the primitive ones, plus the shapes of the
   * fields an author checks or compares most: is there a link, a date, an
   * image, an email address? (An image field matches by its URL.)
   *
   * A single-value list field is offered twice: by the label of the selected
   * option, which is how the shape matcher exposes it, and by its stored key.
   *
   * @see ::addListKeyCandidates()
   */
  private const ANY_INPUT_CANDIDATE_SCHEMAS = [
    ['type' => 'string'],
    ['type' => 'string', 'format' => 'email'],
    ['type' => 'integer'],
    ['type' => 'number'],
    ['type' => 'boolean'],
    ['type' => 'string', 'format' => 'uri-reference'],
    ['type' => 'string', 'format' => 'date-time'],
    ['type' => 'string', 'format' => 'date'],
  ];

  /**
   * The shapes whose fields a plain text adapter input accepts besides text.
   *
   * These values are text, or can always be displayed as text: numbers (which
   * the input converts) and email addresses. Decimal fields are offered
   * with the number fields: they store their number as text.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterBase::numberAsText()
   * @see ::getDecimalSlotCandidates()
   */
  private const TEXT_INPUT_EXTRA_CANDIDATE_SCHEMAS = [
    ['type' => 'integer'],
    ['type' => 'number'],
    ['type' => 'string', 'format' => 'email'],
  ];

  /**
   * Builds client-ready representations of adapter suggestions for one prop.
   *
   * Each representation carries everything the client needs to offer and
   * configure the adapter: its ID and label, plus one entry per input slot
   * with the slot's schema, whether it is required, whether it mirrors the
   * output (parametric adapters), the field candidates that can populate it,
   * and a template for populating it with a static (literal) value, with the
   * name of the property that holds the typed text when that value is stored
   * as several field properties.
   *
   * Type awareness:
   * - An adapter is only offered when its primary input (the first required
   *   one — the input that carries the data being transformed) has at least
   *   one field candidate: e.g. no date conversion without date fields.
   * - Every (conditionally) required slot must be bindable — by a field
   *   candidate or a static literal — or the adapter is not offered.
   * - For a REQUIRED target prop, the transform must not produce an empty
   *   value: inputs listed in the adapter's requiredInputsWhenOutputRequired
   *   (e.g. a conditional's `else`) become required, and required inputs
   *   whose emptiness propagates to the output only offer required fields as
   *   candidates — mirroring how direct field matches behave.
   *
   * Which fields a slot offers:
   * - A slot that mirrors the output offers the fields matching the targeted
   *   prop's shape.
   * - An adapter can declare the shapes to match for an input
   *   (`inputCandidateSchemas`). They replace the shapes of the next two
   *   rules. An empty list makes the input a setting: it offers no field, and
   *   its literal editor still follows the input's own schema. For a slot
   *   that mirrors the output only the empty list is possible: it offers no
   *   field, and its literal editor follows the targeted prop's shape.
   * - An "any"-shaped input offers the fields matching
   *   ::ANY_INPUT_CANDIDATE_SCHEMAS.
   * - Any other input offers the fields matching its schema. A date-time
   *   input also offers date-only fields and timestamps, a plain text input
   *   also offers ::TEXT_INPUT_EXTRA_CANDIDATE_SCHEMAS.
   * - Some fields are offered although the shape matcher does not match
   *   them: the key of a list field (in an "any"-shaped input that offers
   *   its label), decimal fields (in a plain text input that offers number
   *   fields), and the creation date of a referenced entity (wherever
   *   timestamps are offered, except in an "any"-shaped input).
   * - Fields considered irrelevant for a slot are never offered.
   *
   * @param list<\Drupal\canvas\Plugin\Adapter\AdapterInterface> $adapters
   * @param array<string, mixed> $slot_memo
   *
   * @return list<AdapterSuggestion>
   *
   * @see ::getSlotCandidates()
   * @see ::isConsideredIrrelevantForSlot()
   */
  private function buildAdapterSuggestions(array $adapters, bool $is_required, PropShape $prop_shape, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $suggestions = [];
    foreach ($adapters as $adapter) {
      $definition = $adapter->getPluginDefinition();
      \assert(\is_array($definition));
      $mirroring_inputs = $adapter->getOutputMirroringInputs();

      $inputs = [];
      $offer = TRUE;
      $seen_primary = FALSE;
      foreach ($adapter->getInputs() as $input_name => $declared_schema) {
        $mirrors_output = \in_array($input_name, $mirroring_inputs, TRUE);
        $is_any_input = !$mirrors_output && $declared_schema === [];
        $is_plain_text_input = !$mirrors_output && $declared_schema !== [] && PropShape::normalizePropSchema($declared_schema) === ['type' => 'string'];
        // The shape a literal value for this input slot has: the target prop
        // shape for mirroring inputs, text for "any"-shaped inputs, the
        // declared shape otherwise.
        $literal_shape = match (TRUE) {
          $mirrors_output => $prop_shape,
          $is_any_input => PropShape::normalize(['type' => 'string']),
          default => PropShape::normalize($declared_schema),
        };
        // Determine the shape(s) whose matching fields are candidates for
        // this input slot: the target prop shape for mirroring inputs, the
        // shapes the adapter lists if it does, a set of shapes for
        // "any"-shaped inputs, the declared shape otherwise.
        $accepts_timestamps = FALSE;
        $candidate_schemas = $adapter->getInputCandidateSchemas($input_name);
        if ($mirrors_output) {
          // An adapter cannot list other shapes for a mirroring input, only
          // none: a literal of the target prop shape populates it.
          // @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
          $slot_shapes = $candidate_schemas === [] ? [] : [$prop_shape];
        }
        elseif ($candidate_schemas !== NULL) {
          // The listed shapes replace the derived ones. An empty list: the
          // input is a setting, no field is offered for it.
          $slot_shapes = \array_map(PropShape::normalize(...), $candidate_schemas);
        }
        elseif ($is_any_input) {
          $slot_shapes = \array_map(PropShape::normalize(...), self::ANY_INPUT_CANDIDATE_SCHEMAS);
        }
        else {
          $slot_shapes = [$literal_shape];
          // Datetime strings occur as both `format: date` and
          // `format: date-time`, depending on the field type and its
          // settings. A slot declared as `date-time` accepts both, as well as
          // integer UNIX timestamps, so offer all of them as candidates.
          // @see \Drupal\canvas\Plugin\Adapter\FormatDateAdapter::addInput()
          if (PropShape::normalizePropSchema($declared_schema) === ['type' => 'string', 'format' => 'date-time']) {
            $slot_shapes[] = PropShape::normalize(['type' => 'string', 'format' => 'date']);
            $accepts_timestamps = TRUE;
          }
          // A number can always be displayed as text, and an email address
          // is text: a plain text slot (a Compose text part, the text
          // Contains searches) also offers those fields, e.g. a price or a
          // count.
          if ($is_plain_text_input) {
            foreach (self::TEXT_INPUT_EXTRA_CANDIDATE_SCHEMAS as $extra_schema) {
              $slot_shapes[] = PropShape::normalize($extra_schema);
            }
          }
        }

        $slot_required = $adapter->inputIsRequired($input_name)
          || ($is_required && \in_array($input_name, $adapter->getRequiredInputsWhenOutputRequired(), TRUE));
        // A required target prop must never receive an empty value, so slots
        // whose emptiness propagates to the output only offer required
        // fields — exactly like direct field matches.
        $candidates_must_be_required = $is_required && $slot_required && !$adapter->inputToleratesEmpty($input_name);
        $candidates = $this->getSlotCandidates($slot_shapes, $candidates_must_be_required, $host_entity_type_id, $host_entity_bundle, $slot_memo, $accepts_timestamps, $is_any_input, $is_plain_text_input);
        $static = $this->getStaticSourceTemplate($literal_shape, $slot_memo);

        // The primary input — the first (unconditionally) required one — is
        // the input that carries the data being transformed: without a field
        // candidate for it, the adapter has nothing to transform here.
        if (!$seen_primary && $adapter->inputIsRequired($input_name)) {
          $seen_primary = TRUE;
          if ($candidates === []) {
            $offer = FALSE;
            break;
          }
        }
        // Any other required slot must be bindable one way or another.
        if ($slot_required && $candidates === [] && $static === NULL) {
          $offer = FALSE;
          break;
        }

        $inputs[] = [
          'name' => $input_name,
          'required' => $slot_required,
          'mirrorsOutput' => $mirrors_output,
          'schema' => $mirrors_output
            ? $prop_shape->resolvedSchema
            : ($declared_schema === [] ? NULL : $adapter->getInputSchema($input_name)),
          'candidates' => $candidates,
          // How the client should populate this slot with a literal value: a
          // StaticPropSource template whose `value` it fills in. For
          // "any"-shaped slots, literals are entered as text.
          'static' => $static['source'] ?? NULL,
          // The property of that value that holds the text a human types,
          // when the value is stored as several field properties.
          'staticTextProperty' => $static['textProperty'] ?? NULL,
        ];
      }
      if (!$offer) {
        continue;
      }

      $suggestions[] = [
        'id' => \hash('xxh64', PropSource::Adapter->value . ':' . $adapter->getPluginId()),
        'label' => (string) $definition['label'],
        'adapter' => [
          'id' => $adapter->getPluginId(),
          'inputs' => $inputs,
        ],
      ];
    }
    \usort($suggestions, fn (array $a, array $b): int => \strcasecmp($a['label'], $b['label']));
    return $suggestions;
  }

  /**
   * Computes the field candidates for an adapter input slot.
   *
   * @param list<\Drupal\canvas\PropShape\PropShape> $slot_shapes
   * @param bool $is_required
   *   Whether only required fields may populate this slot: TRUE for slots
   *   whose emptiness would propagate to a required target prop. FALSE
   *   otherwise: adapter inputs may generally be populated by optional
   *   fields even when the targeted prop is required — bridging that gap is
   *   e.g. the `fallback` adapter's purpose.
   * @param array<string, mixed> $slot_memo
   * @param bool $accepts_timestamps
   *   Whether the slot accepts integer UNIX timestamps as-is, next to its
   *   declared shape(s).
   * @param bool $is_any_input
   *   Whether the slot is an "any"-shaped input, typically the value a
   *   condition tests. It also offers the key of a list field whose label it
   *   offers. It does not offer the creation date of a referenced entity:
   *   that date is there to be displayed, not tested.
   * @param bool $is_plain_text_input
   *   Whether the slot is a plain text input. Next to the number fields, it
   *   also offers decimal fields.
   *
   * @return list<array{id: string, label: string, source: array<string, mixed>}>
   */
  private function getSlotCandidates(array $slot_shapes, bool $is_required, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo, bool $accepts_timestamps = FALSE, bool $is_any_input = FALSE, bool $is_plain_text_input = FALSE): array {
    $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
    $candidates = [];
    foreach ($slot_shapes as $shape) {
      $memo_key = 'candidates:' . (int) $is_required . ':' . $shape->uniquePropSchemaKey();
      if (!\array_key_exists($memo_key, $slot_memo)) {
        $entries = [];
        foreach ($this->entityFieldPropSourceMatcher->match($is_required, $shape, $host_entity_type_id, $host_entity_bundle) as $source) {
          if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
            continue;
          }
          // Keyed by expression to dedupe across the union of shapes.
          $entries[$source->asChoice()] = [
            'id' => \hash('xxh64', $source->asChoice()),
            'label' => (string) Labeler::flatten($this->labeler->label($source->expression, $host_entity_type)),
            'source' => $source->toArray(),
          ];
        }
        $slot_memo[$memo_key] = $entries;
      }
      $candidates += $slot_memo[$memo_key];
      // Integer timestamp fields hold datetime data too. A slot that only
      // accepts date strings gets them converted via the `unix_to_date`
      // adapter. That one outputs a date-only string, so it only fits
      // `format: date`, not `format: date-time`.
      $schema = PropShape::normalizePropSchema($shape->resolvedSchema);
      if (!$accepts_timestamps && $schema === ['type' => 'string', 'format' => 'date']) {
        $candidates += $this->getTimestampSlotCandidates($is_required, TRUE, !$is_any_input, $host_entity_type_id, $host_entity_bundle, $slot_memo);
      }
      // A decimal field stores its number as text, so it can be displayed
      // where number fields are displayed as text.
      if ($is_plain_text_input && $schema === ['type' => 'number']) {
        $candidates += $this->getDecimalSlotCandidates($is_required, $host_entity_type_id, $host_entity_bundle, $slot_memo);
      }
    }
    // A slot accepting timestamps as-is gets them unconverted: that keeps the
    // time of day.
    if ($accepts_timestamps) {
      $candidates += $this->getTimestampSlotCandidates($is_required, FALSE, !$is_any_input, $host_entity_type_id, $host_entity_bundle, $slot_memo);
    }
    if ($is_any_input) {
      $candidates = $this->addListKeyCandidates($candidates, $host_entity_type_id, $host_entity_bundle, $slot_memo);
    }
    return \array_values($candidates);
  }

  /**
   * Adds the stored key of a list field next to the label of its option.
   *
   * The shape matcher offers a list field by the label of the selected option
   * (`Sold out`): that is the text to display. A condition is better off
   * comparing the stored key (`sold_out`): it does not change when the label
   * is edited or translated. So wherever the label of a list field of the
   * host entity is a candidate, its key is offered right after it.
   *
   * The Labeler gives both properties the bare field label, so the key gets a
   * suffix. It is not a nested label (`Availability → Key`): the picker shows
   * the last segment of a nested label on its button, which would read `Key`.
   *
   * @param array<string, array{id: string, label: string, source: array<string, mixed>}> $candidates
   *   Candidate entries keyed by expression.
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, array{id: string, label: string, source: array<string, mixed>}>
   *   The candidate entries, with the key candidates added.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\CoreFeatureListStringItemAddPropertiesTrait
   */
  private function addListKeyCandidates(array $candidates, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates-list-key';
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
      $key_candidates = [];
      foreach ($host_entity_type->getPropertyDefinitions() as $field_name => $field_definition) {
        if (!$field_definition instanceof FieldDefinitionInterface) {
          continue;
        }
        // A list field: the main property holds the key, and is the source
        // of a computed `label` property.
        $item_definition = $field_definition->getItemDefinition();
        $key_property_name = $item_definition instanceof FieldItemDataDefinitionInterface ? $item_definition->getMainPropertyName() : NULL;
        if ($key_property_name === NULL || $item_definition->getPropertyDefinition($key_property_name)?->getSetting('is source for') !== 'label') {
          continue;
        }
        $key_source = new EntityFieldPropSource(new FieldPropExpression($host_entity_type, $field_name, NULL, $key_property_name));
        $label_source = new EntityFieldPropSource(new FieldPropExpression($host_entity_type, $field_name, NULL, 'label'));
        $key_candidates[$label_source->asChoice()] = [
          $key_source->asChoice() => [
            'id' => \hash('xxh64', $key_source->asChoice()),
            'label' => (string) new TranslatableMarkup('@field-label (key)', [
              '@field-label' => Labeler::flatten($this->labeler->label($key_source->expression, $host_entity_type)),
            ]),
            'source' => $key_source->toArray(),
          ],
        ];
      }
      $slot_memo[$memo_key] = $key_candidates;
    }
    if ($slot_memo[$memo_key] === []) {
      return $candidates;
    }
    $candidates_with_keys = [];
    foreach ($candidates as $choice => $candidate) {
      $candidates_with_keys[$choice] = $candidate;
      $candidates_with_keys += $slot_memo[$memo_key][$choice] ?? [];
    }
    return $candidates_with_keys;
  }

  /**
   * Computes decimal-field candidates for plain text adapter input slots.
   *
   * The shape matcher never matches a decimal field: JSON has no exact
   * decimal number. An adapter input that reads text has no such problem: a
   * decimal field stores its number as text, and evaluates to that text
   * (`14.50`). So `$` followed by a decimal price composes without any
   * conversion.
   *
   * Only single-value fields of the host entity are offered. They are not
   * offered for "any"-shaped inputs: a condition would compare the stored
   * text, and `0.00` is not the text `0`.
   *
   * @param bool $is_required
   *   Whether only required fields may populate this slot.
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, array{id: string, label: string, source: array<string, mixed>}>
   *   Candidate entries keyed by expression, ready to merge into a slot's
   *   candidate list.
   *
   * @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::IGNORE_FIELD_TYPES
   */
  private function getDecimalSlotCandidates(bool $is_required, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates-decimal:' . (int) $is_required;
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
      $entries = [];
      foreach ($host_entity_type->getPropertyDefinitions() as $field_name => $field_definition) {
        if (!$field_definition instanceof FieldDefinitionInterface || !\is_a($field_definition->getItemDefinition()->getClass(), DecimalItem::class, TRUE)) {
          continue;
        }
        if ($field_definition->getFieldStorageDefinition()->getCardinality() !== 1) {
          continue;
        }
        if ($is_required && !$field_definition->isRequired()) {
          continue;
        }
        $source = new EntityFieldPropSource(
          new FieldPropExpression($host_entity_type, $field_name, NULL, 'value'),
        );
        if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
          continue;
        }
        $entries[$source->asChoice()] = [
          'id' => \hash('xxh64', $source->asChoice()),
          'label' => (string) Labeler::flatten($this->labeler->label($source->expression, $host_entity_type)),
          'source' => $source->toArray(),
        ];
      }
      $slot_memo[$memo_key] = $entries;
    }
    return $slot_memo[$memo_key];
  }

  /**
   * Field types whose (integer) main property is a UNIX timestamp.
   */
  private const TIMESTAMP_FIELD_TYPES = ['changed', 'created', 'timestamp'];

  /**
   * Computes timestamp-field candidates for date-shaped adapter input slots.
   *
   * Datetime data reaches a date-shaped adapter input in two field forms:
   * datetime string fields match the slot's shape directly, while integer
   * timestamp fields (e.g. an entity's created/changed) do not. A slot that
   * accepts timestamps as-is (`format_date`'s `date`) gets them unconverted.
   * Any other date-string slot needs a conversion first: those candidates
   * carry it built in, via the single-input `adapter` shortcut on
   * EntityFieldPropSource — the same mechanism the hard-coded created/changed
   * suggestions for `format: date` props use.
   *
   * @param bool $is_required
   *   Whether only never-empty fields may populate this slot. The `created`
   *   and `changed` field types are computed on save and always carry a
   *   value; a plain `timestamp` field only qualifies when it is required.
   * @param bool $convert_to_date_string
   *   Whether to convert the timestamp to a date-only string, via the
   *   `unix_to_date` adapter.
   * @param bool $include_referenced
   *   Whether to also offer the creation date of the entities that the host
   *   entity references with a single-value reference field, one level deep:
   *   e.g. when the author of a node registered. Reading it needs view access
   *   to the referenced entity. A reference field can be empty, so it only
   *   qualifies for a never-empty slot when it is required.
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, array{id: string, label: string, source: array<string, mixed>}>
   *   Candidate entries keyed by expression, ready to merge into a slot's
   *   candidate list.
   */
  private function getTimestampSlotCandidates(bool $is_required, bool $convert_to_date_string, bool $include_referenced, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates-timestamp:' . (int) $is_required . ':' . (int) $convert_to_date_string . ':' . (int) $include_referenced;
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
      $expressions = [];
      $referenced_expressions = [];
      foreach ($host_entity_type->getPropertyDefinitions() as $field_name => $field_definition) {
        if (!$field_definition instanceof FieldDefinitionInterface) {
          continue;
        }
        // A multi-value field evaluates to a list of timestamps, which neither
        // `unix_to_date` nor a date-shaped adapter input accepts.
        if ($field_definition->getFieldStorageDefinition()->getCardinality() !== 1) {
          continue;
        }
        if (\in_array($field_definition->getType(), self::TIMESTAMP_FIELD_TYPES, TRUE)) {
          if ($is_required && $field_definition->getType() === 'timestamp' && !$field_definition->isRequired()) {
            continue;
          }
          $expressions[] = new FieldPropExpression($host_entity_type, $field_name, NULL, 'value');
          continue;
        }
        if (!$include_referenced || !\is_a($field_definition->getItemDefinition()->getClass(), EntityReferenceItem::class, TRUE)) {
          continue;
        }
        if ($is_required && !$field_definition->isRequired()) {
          continue;
        }
        // A file is not content with a creation date an author displays.
        $target_entity_type_id = $field_definition->getFieldStorageDefinition()->getSetting('target_type');
        if (!\is_string($target_entity_type_id) || $target_entity_type_id === 'file' || !$this->entityTypeManager->getDefinition($target_entity_type_id, FALSE) instanceof ContentEntityTypeInterface) {
          continue;
        }
        // The same expression form as the shape matcher builds for a
        // reference. Without a bundle: the creation date is a base field.
        // @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::matchEntityPropsForScalar()
        $target_entity_type = BetterEntityDataDefinition::create($target_entity_type_id);
        foreach ($target_entity_type->getPropertyDefinitions() as $target_field_name => $target_field_definition) {
          if (!$target_field_definition instanceof FieldDefinitionInterface || $target_field_definition->getType() !== 'created' || $target_field_definition->getFieldStorageDefinition()->getCardinality() !== 1) {
            continue;
          }
          $referenced_expressions[] = new ReferenceFieldPropExpression(
            new FieldPropExpression($host_entity_type, $field_name, NULL, 'entity'),
            new FieldPropExpression($target_entity_type, $target_field_name, NULL, 'value'),
          );
        }
      }
      $entries = [];
      // The dates of the host entity come first.
      foreach ([...$expressions, ...$referenced_expressions] as $expression) {
        $source = new EntityFieldPropSource($expression);
        if ($convert_to_date_string) {
          $source = $source->withAdapter('unix_to_date');
        }
        if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
          continue;
        }
        $entries[$source->asChoice()] = [
          'id' => \hash('xxh64', $source->asChoice() . ($convert_to_date_string ? ':unix_to_date' : '')),
          'label' => (string) Labeler::flatten($this->labeler->label($source->expression, $host_entity_type)),
          'source' => $source->toArray(),
        ];
      }
      $slot_memo[$memo_key] = $entries;
    }
    return $slot_memo[$memo_key];
  }

  /**
   * Computes the static prop source template for an adapter input slot.
   *
   * TRICKY: this resolves the shape using the ephemeral prop shape repository,
   * not the persistent one. Adapter input shapes are not component prop shapes:
   * registering them in the persistent repository would persist them and
   * trigger a regeneration of all components.
   *
   * @param array<string, mixed> $slot_memo
   *
   * @return array{source: array<string, mixed>, textProperty: string|null}|null
   *   NULL if the shape is not storable. Otherwise:
   *   - source: the array representation of an empty StaticPropSource for the
   *     given shape (the client fills in its `value`)
   *   - textProperty: the name of the property that holds the text a human
   *     types, when the value is stored as several field properties: `uri`
   *     for a URL, which is stored as a link. NULL when the value is stored
   *     as it is typed.
   *
   * @see \Drupal\canvas\PropShape\PersistentPropShapeRepository::updateCache()
   * @see \Drupal\canvas\PropSource\StaticPropSource::getMainPropertyNameOfMultiPropertyValue()
   */
  private function getStaticSourceTemplate(PropShape $shape, array &$slot_memo): ?array {
    $memo_key = 'static:' . $shape->uniquePropSchemaKey();
    if (!\array_key_exists($memo_key, $slot_memo)) {
      try {
        $storable = $this->propShapeRepository->getStorablePropShape($shape);
      }
      catch (\InvalidArgumentException) {
        // Not storable, same as in the persistent repository.
        // @see \Drupal\canvas\PropShape\PersistentPropShapeRepository::resolveCacheMiss()
        $storable = NULL;
      }
      $static_source = $storable?->toStaticPropSource();
      $slot_memo[$memo_key] = $static_source === NULL ? NULL : [
        'source' => $static_source->toArray(),
        'textProperty' => $static_source->getMainPropertyNameOfMultiPropertyValue(),
      ];
    }
    return $slot_memo[$memo_key];
  }

  public static function structureSuggestionsForResponse(array $suggestions): array {
    // @todo Remove this after refactoring ::suggest() in https://www.drupal.org/i/3523446 to stop returning a nested array keyed by prop source type, and instead return an array of prop source objects.
    $combined_suggestions = [];
    foreach ($suggestions as $key => $value) {
      $combined_suggestions[$key] = [
        ...$value[PropSource::EntityField->value],
        ...$value[PropSource::HostEntityUrl->value],
        ...$value[PropSource::HostEntity->value],
      ];
    }

    return array_combine(
      // Top-level keys: the prop names of the targeted component.
      \array_map(
        fn (string $key): string => ComponentPropExpression::fromString($key)->propName,
        \array_keys($suggestions),
      ),
      \array_map(
        // Second level keys: opaque identifiers for the suggestions to
        // populate the component prop.
        function (array $prop_sources, array $adapter_suggestions): array {
          $structured = array_combine(
            \array_map(
              fn (LinkablePropSourceInterface $prop_source): string => \hash('xxh64', $prop_source->asChoice()),
              array_values($prop_sources),
            ),
            // Values: objects with "label" and "source" keys, with:
            // - "label": the human-readable label that the Content Template UI
            //   should present to the human
            // - "source": the array representation of the prop source that, if
            //   selected by the human, the client should use verbatim as the
            //   source to populate this component instance's prop.
            \array_map(
              function (string $label, LinkablePropSourceInterface $prop_source) {
                return [
                  'label' => $label,
                  'source' => $prop_source->toArray(),
                ];
              },
              \array_keys($prop_sources),
              array_values($prop_sources),
            ),
          );
          // Adapter suggestions rank after all direct matches. Instead of a
          // ready-to-use "source", they carry an "adapter" key describing how
          // the client can let a human configure an AdaptedPropSource.
          // @see ::buildAdapterSuggestions()
          foreach ($adapter_suggestions as $adapter_suggestion) {
            $structured[$adapter_suggestion['id']] = [
              'label' => $adapter_suggestion['label'],
              'adapter' => $adapter_suggestion['adapter'],
            ];
          }
          return $structured;
        },
        $combined_suggestions,
        \array_map(
          fn (array $value): array => $value[PropSource::Adapter->value] ?? [],
          \array_values($suggestions),
        ),
      )
    );
  }

  private static function enrichSuggestion(array $suggestion): array {
    \assert(\array_key_exists('label', $suggestion));
    \assert(\array_key_exists('source', $suggestion));
    \assert(\is_array($suggestion['source']));
    \assert(\array_key_exists('sourceType', $suggestion['source']));
    $label = $suggestion['label'];

    $label_parts = explode(' → ', $label);
    $depth = count($label_parts) - 1;

    // Transform `$label_parts` from `['a', 'b']` to ` ['a', 'items', 'b']`:
    // interleave every part with "items". The result is the path at which this
    // suggestion will be hierarchically positioned.
    $hierarchy_parts = $label_parts;
    array_walk($hierarchy_parts, function (string &$hierarchy_part, int $index): void {
      $hierarchy_part = $index > 0 ? "items|$hierarchy_part" : $hierarchy_part;
    });
    $path = explode('|', implode('|', $hierarchy_parts));

    return [
      ...$suggestion,
      'depth' => match ($suggestion['source']['sourceType']) {
        // EntityFieldPropSources have hierarchy: infer depth from label;
        // determines hierarchy building order.
        PropSource::EntityField->value => $depth,
        // All other PropSources: keep outside the hierarchy and list first by
        // generating an artificially impossibly low depth.
        default => -1,
      },
      // Compute hierarchy path from label; determines location in hierarchy.
      'path' => $path,
    ];
  }

  private static function walkAndPopulateHierarchicalSuggestions(array &$hierarchical_suggestions): void {
    foreach ($hierarchical_suggestions as $key => $value) {
      if (\array_key_exists('items', $value)) {
        self::walkAndPopulateHierarchicalSuggestions($value['items']);
      }
      unset($hierarchical_suggestions[$key]);
      $hierarchical_suggestions[] = [...$value, 'label' => $key];
    }
  }

  /**
   * Structures the suggestions for the response the client reads.
   *
   * The direct matches of a prop form a hierarchy, by the parts of their
   * labels. The adapter suggestions follow them. An adapter suggestion lists
   * the input slots of the adapter, and many slots offer the same field
   * candidates: for every adapter, for every prop. So a slot does not carry
   * its candidates. It refers to a candidate set, and a candidate set refers
   * to candidates:
   * - `candidates` holds each distinct candidate once, keyed by its ID.
   * - `candidateSets` holds each distinct ordered list of candidate IDs once,
   *   keyed by an ID that only has a meaning within this response.
   * - A slot holds the ID of its candidate set, or NULL when it offers no
   *   field.
   *
   * The same goes for the template of a literal value: `staticTemplates`
   * holds each distinct template once, with the name of the property that
   * holds the typed text, and a slot holds the ID of its template, or NULL
   * when no literal can populate it.
   *
   * An adapter with a variable number of values declares a fixed number of
   * numbered inputs: the twenty case/output pairs of `mapping`, the ten text
   * inputs of `combine`. Such slots are alike, so they are described once,
   * with the number of times they repeat.
   *
   * The same structure is the response of the suggestions endpoint and is
   * attached once to a component instance form of a content template.
   *
   * @param array<string, array{required: bool, entity-field: array<string, \Drupal\canvas\PropSource\EntityFieldPropSource>, adapter: list<AdapterSuggestion>, host-entity-url: array<string, \Drupal\canvas\PropSource\HostEntityUrlPropSource>, host-entity: array<string, \Drupal\canvas\PropSource\HostEntityPropSource>}> $suggestions
   *   The suggestions, as returned by ::suggest().
   *
   * @return array{props: array<string, list<array<string, mixed>>>, candidates: array<string, array{label: string, source: array<string, mixed>}>, candidateSets: array<string, list<string>>, staticTemplates: array<string, array{source: array<string, mixed>, textProperty: string|null}>}
   *   The suggestions per prop name, and what their adapter input slots refer
   *   to. Every value is an array: encode an empty one as a JSON object.
   *
   * @see \Drupal\canvas\Controller\ApiUiContentTemplateControllers::suggestPropSources()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::buildComponentInstanceForm()
   * @see ui/src/components/form/components/drupal/adapterSource.ts
   */
  public static function structureSuggestionsForHierarchicalResponse(array $suggestions): array {
    $flat_response_structure = self::structureSuggestionsForResponse($suggestions);

    $hierarchical_response = [];
    $pool = ['candidates' => [], 'candidateSets' => [], 'staticTemplates' => []];
    // The IDs of the candidate sets, by the IDs of their candidates.
    $candidate_set_ids = [];
    // The IDs of the static templates, by their JSON representation.
    $static_template_ids = [];
    foreach ($flat_response_structure as $prop_name => &$suggestions) {
      // 0. Set aside adapter suggestions: they have no hierarchy, and rank
      // after all direct matches.
      $adapter_suggestions = \array_filter(
        $suggestions,
        fn (array $suggestion): bool => \array_key_exists('adapter', $suggestion),
      );
      $suggestions = \array_diff_key($suggestions, $adapter_suggestions);

      // 1. Enrich this prop's suggestions. The sorting is already correct based
      // on the form display.
      $enriched_suggestions = \array_map(
        [self::class, 'enrichSuggestion'],
        $suggestions,
      );

      // 2. Walk the depth-sorted suggestions and generate a hierarchy according
      // to the label parts.
      $hierarchical_suggestions = [];
      array_walk($enriched_suggestions, function ($enriched_suggestion, string $opaque_id) use (&$hierarchical_suggestions) {
        $hierarchical_suggestion = [
          'id' => $opaque_id,
          'source' => $enriched_suggestion['source'],
        ];
        NestedArray::setValue($hierarchical_suggestions, $enriched_suggestion['path'], $hierarchical_suggestion);
      });

      // 3. Recursively process the hierarchical suggestions: move the label
      // parts that were used in step 2 from array keys into a `label` key-value
      // pair in each node in the tree. Replace them with numerical indexes,
      // respecting the original sort order.
      // TRICKY: \array_walk_recursive() cannot be used because it operates only
      // on leaf nodes!
      self::walkAndPopulateHierarchicalSuggestions($hierarchical_suggestions);

      // 4. Append the adapter suggestions, after all direct matches. Their
      // input slots refer to the candidates instead of carrying them.
      $hierarchical_response[$prop_name] = $hierarchical_suggestions;
      foreach ($adapter_suggestions as $opaque_id => $suggestion) {
        $inputs = [];
        foreach ($suggestion['adapter']['inputs'] as $input) {
          $input['candidates'] = self::poolCandidates($input['candidates'], $pool, $candidate_set_ids);
          if ($input['static'] !== NULL) {
            $static_template = ['source' => $input['static'], 'textProperty' => $input['staticTextProperty']];
            $signature = \json_encode($static_template, JSON_THROW_ON_ERROR);
            $static_template_ids[$signature] ??= 't' . (\count($static_template_ids) + 1);
            $pool['staticTemplates'][$static_template_ids[$signature]] = $static_template;
            $input['static'] = $static_template_ids[$signature];
          }
          unset($input['staticTextProperty']);
          $inputs[] = $input;
        }
        $hierarchical_response[$prop_name][] = [
          'id' => $opaque_id,
          'label' => $suggestion['label'],
          'adapter' => [
            'id' => $suggestion['adapter']['id'],
            'inputs' => self::collapseRepeatedInputs($inputs),
          ],
        ];
      }
    }

    return ['props' => $hierarchical_response] + $pool;
  }

  /**
   * Describes the input slots that an adapter repeats only once.
   *
   * Input slots repeat when a group of consecutive slots whose names end in
   * the same number (`case_1`, `output_1`) is followed by the same slots with
   * the next number (`case_2`, `output_2`), and so on, and the slots differ
   * in nothing but that number. The slots of the first group then stand for
   * all of them: `['repeat' => 20, 'inputs' => [case_1, output_1]]`. The
   * client names the slots of each repetition by counting up the number.
   *
   * @param list<array<string, mixed>> $inputs
   *   The input slots of an adapter, in declaration order. Each refers to its
   *   candidate set.
   *
   * @return list<array<string, mixed>>
   *   The input slots, with every run of repeated slots replaced by one
   *   item that holds the slots of the first group and their number of
   *   repetitions.
   */
  private static function collapseRepeatedInputs(array $inputs): array {
    $collapsed = [];
    $count = \count($inputs);
    $i = 0;
    while ($i < $count) {
      $number = self::getInputNumber($inputs[$i]['name']);
      // The group: the consecutive slots whose names end in this number.
      $size = 1;
      while ($number !== NULL && $i + $size < $count && self::getInputNumber($inputs[$i + $size]['name']) === $number) {
        $size++;
      }
      $group = \array_slice($inputs, $i, $size);
      $repeat = 1;
      while ($number !== NULL && self::isRepetitionOf($group, \array_slice($inputs, $i + $repeat * $size, $size), $repeat)) {
        $repeat++;
      }
      if ($repeat === 1) {
        $collapsed[] = $inputs[$i];
        $i++;
        continue;
      }
      $collapsed[] = ['repeat' => $repeat, 'inputs' => $group];
      $i += $repeat * $size;
    }
    return $collapsed;
  }

  /**
   * Gets the number that the name of a numbered adapter input ends in.
   *
   * @return int|null
   *   The number, such as 3 for `case_3`. NULL for a name that does not end
   *   in a number written without leading zeros.
   */
  private static function getInputNumber(string $input_name): ?int {
    return \preg_match('/\D(0|[1-9]\d*)$/', $input_name, $matches) === 1 ? (int) $matches[1] : NULL;
  }

  /**
   * Whether input slots are the given group of slots, a number of steps on.
   *
   * @param non-empty-list<array<string, mixed>> $group
   *   Numbered input slots.
   * @param list<array<string, mixed>> $inputs
   *   The input slots to compare with the group.
   * @param positive-int $steps
   *   How much higher the numbers of the compared slots must be.
   */
  private static function isRepetitionOf(array $group, array $inputs, int $steps): bool {
    if (\count($inputs) !== \count($group)) {
      return FALSE;
    }
    foreach ($group as $index => $input) {
      $number = (string) self::getInputNumber($input['name']);
      $input['name'] = \substr($input['name'], 0, -\strlen($number)) . ((int) $number + $steps);
      if ($input !== $inputs[$index]) {
        return FALSE;
      }
    }
    return TRUE;
  }

  /**
   * Adds the candidates of an adapter input slot to the pool of a response.
   *
   * @param list<array{id: string, label: string, source: array<string, mixed>}> $candidates
   *   The candidates of the slot, in the order in which they are offered.
   * @param array{candidates: array<string, array{label: string, source: array<string, mixed>}>, candidateSets: array<string, list<string>>, staticTemplates: array<string, array{source: array<string, mixed>, textProperty: string|null}>} $pool
   *   What the input slots of the response refer to. The candidates and the
   *   candidate sets are added to.
   * @param array<string, string> $candidate_set_ids
   *   The IDs of the candidate sets in the pool, by the IDs of their
   *   candidates.
   *
   * @return string|null
   *   The ID of the candidate set that holds these candidates, or NULL when
   *   there are none.
   */
  private static function poolCandidates(array $candidates, array &$pool, array &$candidate_set_ids): ?string {
    if ($candidates === []) {
      return NULL;
    }
    $candidate_ids = \array_column($candidates, 'id');
    $signature = \implode(',', $candidate_ids);
    if (!\array_key_exists($signature, $candidate_set_ids)) {
      $candidate_set_ids[$signature] = 's' . (\count($candidate_set_ids) + 1);
      $pool['candidateSets'][$candidate_set_ids[$signature]] = $candidate_ids;
      foreach ($candidates as $candidate) {
        $pool['candidates'][$candidate['id']] ??= \array_diff_key($candidate, ['id' => TRUE]);
      }
    }
    return $candidate_set_ids[$signature];
  }

}
