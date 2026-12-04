<?php

declare(strict_types=1);

namespace Drupal\canvas\ShapeMatcher;

use Drupal\canvas\Component\Schema\PropChoiceOptionsResolver;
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
 * @phpstan-type AdapterSuggestionCandidate array{id: string, label: string, source: array<string, mixed>, schema: array{type: string, format?: string}, required: bool, options?: list<array{value: string, label: string}>}
 * @phpstan-type AdapterSuggestionInput array{name: string, required: bool, mirrorsOutput: bool, schema: array<string, mixed>|null, candidates: list<AdapterSuggestionCandidate>, requiredCandidatesOnly: bool, static: array<string, mixed>|null, staticTextProperty: string|null}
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
    private AdapterCatalog $adapterCatalog,
    private PropChoiceOptionsResolver $propChoiceOptionsResolver,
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
   * The labels of the allowed values of a prop, by value.
   *
   * @param array<string, mixed> $prop_schema
   *   The schema of the prop, as the component declares it.
   *
   * @return array<string, string>|null
   *   The label of each allowed value, translated as the component form
   *   translates it. NULL when the prop has no allowed values or does not
   *   label them (`meta:enum`).
   *
   * @see \Drupal\canvas\Component\Schema\PropChoiceOptionsResolver
   */
  private function getValueLabels(array $prop_schema): ?array {
    if (!isset($prop_schema['meta:enum'])) {
      return NULL;
    }
    $labels = [];
    foreach ($this->propChoiceOptionsResolver->resolveEnumOptions($prop_schema) as $option) {
      $labels[\is_bool($option['value']) ? \var_export($option['value'], TRUE) : (string) $option['value']] = $option['label'];
    }
    return $labels === [] ? NULL : $labels;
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
        $this->getValueLabels($component_metadata->schema['properties'][$cpe->propName] ?? []),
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
   * The order matters: the first of these shapes that a field matches is the
   * shape of its value, wherever the field is a candidate.
   *
   * @see ::addListKeyCandidates()
   * @see ::getValueSchema()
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
   *   one field candidate: e.g. no date conversion without date fields. A
   *   candidate that can be empty counts too, also for a required target
   *   prop: it populates the primary input when a later step of a chain
   *   handles the empty value.
   * - Every (conditionally) required slot must be bindable — by a field
   *   candidate or a static literal — or the adapter is not offered.
   * - For a REQUIRED target prop, the transform must not produce an empty
   *   value: inputs declared `requiredWhenOutputRequired` (e.g. a
   *   conditional's `else`) become required, and required inputs
   *   whose emptiness propagates to the output only offer required fields as
   *   candidates — mirroring how direct field matches behave. Such a slot
   *   still lists every candidate, each with whether it is never empty, and
   *   says that only those are offered (`requiredCandidatesOnly`).
   *
   * Which fields a slot offers:
   * - A slot that mirrors the output offers the fields matching the targeted
   *   prop's shape.
   * - An adapter can declare the shapes to match for an input
   *   (`candidateSchemas`). They replace the shapes of the next two rules. A
   *   setting offers no field, and its literal editor still follows the
   *   input's own schema. A slot that mirrors the output can only be a
   *   setting: it then offers no field, and its literal editor follows the
   *   targeted prop's shape.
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
   * @param array<string, string>|null $value_labels
   *   The labels of the allowed values of the prop (see ::getValueLabels()):
   *   the schema of an input that mirrors the prop lists them as
   *   `meta:enum`.
   *
   * @return list<AdapterSuggestion>
   *
   * @see ::getSlotCandidates()
   * @see ::isConsideredIrrelevantForSlot()
   */
  private function buildAdapterSuggestions(array $adapters, bool $is_required, PropShape $prop_shape, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo, ?array $value_labels = NULL): array {
    $suggestions = [];
    foreach ($adapters as $adapter) {
      $definition = $adapter->getPluginDefinition();
      \assert(\is_array($definition));
      $inputs = [];
      $offer = TRUE;
      $seen_primary = FALSE;
      foreach ($adapter->getInputs() as $input_name => $declaration) {
        $declared_schema = $declaration->schema;
        $mirrors_output = $declaration->mirrorsOutput;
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
        $candidate_schemas = $declaration->getCandidateSchemas();
        if ($mirrors_output) {
          // An adapter cannot list other shapes for a mirroring input, only
          // declare it a setting: a literal of the target prop shape populates
          // it.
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
          // @see \Drupal\canvas\Plugin\Adapter\FormatDateAdapter::processInput()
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

        $slot_required = $declaration->required
          || ($is_required && $declaration->requiredWhenOutputRequired);
        // A required target prop must never receive an empty value, so slots
        // whose emptiness propagates to the output only offer required
        // fields — exactly like direct field matches. The slot lists every
        // candidate, with whether it is never empty: what the slot offers
        // are the candidates that are.
        $candidates_must_be_required = $is_required && $slot_required && !$declaration->toleratesEmpty;
        $candidates = $this->getSlotCandidates($slot_shapes, $host_entity_type_id, $host_entity_bundle, $slot_memo, $accepts_timestamps, $is_any_input, $is_plain_text_input);
        $offers_candidates = $candidates_must_be_required
          ? \array_any($candidates, static fn (array $candidate): bool => $candidate['required'])
          : $candidates !== [];
        $static = $this->getStaticSourceTemplate($literal_shape, $slot_memo);

        // The primary input — the first (unconditionally) required one — is
        // the input that carries the data being transformed: without a field
        // candidate for it, the adapter has nothing to transform here. Every
        // candidate counts, also when the slot only offers the ones that are
        // never empty: a field that can be empty populates the primary input
        // of an early step of a chain, when a later step handles the empty
        // value (Format number on an optional number, then Fallback).
        // @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
        if (!$seen_primary && $declaration->required) {
          $seen_primary = TRUE;
          if ($candidates === []) {
            $offer = FALSE;
            break;
          }
        }
        // Any other required slot must be bindable one way or another.
        elseif ($slot_required && !$offers_candidates && $static === NULL) {
          $offer = FALSE;
          break;
        }

        $inputs[] = [
          'name' => $input_name,
          'required' => $slot_required,
          'mirrorsOutput' => $mirrors_output,
          // An input that mirrors the prop has the schema of the prop, with
          // the labels of its allowed values: the editor shows a value that
          // the prop gets by its label.
          'schema' => $mirrors_output
            ? $prop_shape->resolvedSchema + ($value_labels === NULL ? [] : ['meta:enum' => $value_labels])
            : ($declared_schema === [] ? NULL : $adapter->getInputSchema($input_name)),
          'candidates' => $candidates,
          // Whether the slot only offers the candidates that are never empty.
          'requiredCandidatesOnly' => $candidates_must_be_required,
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
   * A candidate says more than which prop source to store:
   * - `schema`: the shape of its value, reduced to `type` and `format`. This
   *   is the first of ::ANY_INPUT_CANDIDATE_SCHEMAS that the field matches,
   *   so a field has one shape wherever it is offered: an integer field is
   *   an `integer`, also in a slot that offers it as a `number` or as text.
   *   A field that matches none of them has the type of the shape it is
   *   offered for (`object`, `array`).
   * - `required`: whether its value is never empty. These are the fields the
   *   shape matcher matches for a required prop.
   * - `options`: only for a list field. The values the candidate can
   *   evaluate to, each with the label of its option.
   *
   * A slot lists the optional fields too, also when it only offers the
   * candidates that are never empty: adapter inputs may generally be
   * populated by optional fields even when the targeted prop is required —
   * bridging that gap is e.g. the `fallback` adapter's purpose.
   *
   * @param list<\Drupal\canvas\PropShape\PropShape> $slot_shapes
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
   * @return list<AdapterSuggestionCandidate>
   *
   * @see ::buildAdapterSuggestions()
   */
  private function getSlotCandidates(array $slot_shapes, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo, bool $accepts_timestamps = FALSE, bool $is_any_input = FALSE, bool $is_plain_text_input = FALSE): array {
    // The same kinds of slots recur across the adapters and props.
    $memo_key = 'slot-candidates:' . (int) $accepts_timestamps . (int) $is_any_input . (int) $is_plain_text_input . ':' . \implode('|', \array_map(
      static fn (PropShape $shape): string => $shape->uniquePropSchemaKey(),
      $slot_shapes,
    ));
    if (\array_key_exists($memo_key, $slot_memo)) {
      return $slot_memo[$memo_key];
    }
    $candidates = [];
    foreach ($slot_shapes as $shape) {
      self::addCandidates($candidates, $this->getShapeCandidates($shape, $host_entity_type_id, $host_entity_bundle, $slot_memo));
      // Integer timestamp fields hold datetime data too. A slot that only
      // accepts date strings gets them converted via the `unix_to_date`
      // adapter. That one outputs a date-only string, so it only fits
      // `format: date`, not `format: date-time`.
      $schema = PropShape::normalizePropSchema($shape->resolvedSchema);
      if (!$accepts_timestamps && $schema === ['type' => 'string', 'format' => 'date']) {
        self::addCandidates($candidates, $this->getTimestampSlotCandidates(TRUE, !$is_any_input, $host_entity_type_id, $host_entity_bundle, $slot_memo));
      }
      // A decimal field stores its number as text, so it can be displayed
      // where number fields are displayed as text.
      if ($is_plain_text_input && $schema === ['type' => 'number']) {
        self::addCandidates($candidates, $this->getDecimalSlotCandidates($host_entity_type_id, $host_entity_bundle, $slot_memo));
      }
    }
    // A slot accepting timestamps as-is gets them unconverted: that keeps the
    // time of day.
    if ($accepts_timestamps) {
      self::addCandidates($candidates, $this->getTimestampSlotCandidates(FALSE, !$is_any_input, $host_entity_type_id, $host_entity_bundle, $slot_memo));
    }
    if ($is_any_input) {
      $candidates = $this->addListKeyCandidates($candidates, $host_entity_type_id, $host_entity_bundle, $slot_memo);
    }
    return $slot_memo[$memo_key] = \array_values($candidates);
  }

  /**
   * Adds candidates to the candidates of a slot.
   *
   * A candidate is listed once: where it was added first. It is never empty
   * when it is for any of the shapes it is offered for.
   *
   * @param array<string, AdapterSuggestionCandidate> $candidates
   *   The candidates of a slot, keyed by expression.
   * @param array<string, AdapterSuggestionCandidate> $more_candidates
   *   The candidates to add, keyed by expression.
   */
  private static function addCandidates(array &$candidates, array $more_candidates): void {
    foreach ($more_candidates as $choice => $candidate) {
      if (!\array_key_exists($choice, $candidates)) {
        $candidates[$choice] = $candidate;
      }
      elseif ($candidate['required']) {
        $candidates[$choice]['required'] = TRUE;
      }
    }
  }

  /**
   * Computes the field candidates that the shape matcher finds for a shape.
   *
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, AdapterSuggestionCandidate>
   *   Candidate entries keyed by expression, ready to merge into a slot's
   *   candidate list.
   */
  private function getShapeCandidates(PropShape $shape, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates:' . $shape->uniquePropSchemaKey();
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
      // The fields the matcher matches for a required prop of this shape are
      // never empty.
      $never_empty_choices = [];
      foreach ($this->getMatches(TRUE, $shape, $host_entity_type_id, $host_entity_bundle, $slot_memo) as $source) {
        $never_empty_choices[$source->asChoice()] = TRUE;
      }
      $entries = [];
      $matched_choices = [];
      foreach ($this->getMatches(FALSE, $shape, $host_entity_type_id, $host_entity_bundle, $slot_memo) as $source) {
        $choice = $source->asChoice();
        $matched_choices[$choice] = TRUE;
        if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
          continue;
        }
        // Keyed by expression to dedupe across the union of shapes.
        $entries[$choice] = $this->buildCandidate(
          $source,
          \hash('xxh64', $choice),
          $this->getValueSchema($choice, $shape, $host_entity_type_id, $host_entity_bundle, $slot_memo),
          \array_key_exists($choice, $never_empty_choices),
          $host_entity_type,
          $slot_memo,
        );
      }
      // A slot that only offers fields that are never empty offers the ones
      // marked here: a field matched for a required prop must be among the
      // fields matched for an optional one.
      \assert(\array_diff_key($never_empty_choices, $matched_choices) === []);
      $slot_memo[$memo_key] = $entries;
    }
    return $slot_memo[$memo_key];
  }

  /**
   * Gets the fields that the shape matcher matches for a shape.
   *
   * @param array<string, mixed> $slot_memo
   *
   * @return array<\Drupal\canvas\PropSource\EntityFieldPropSource>
   */
  private function getMatches(bool $is_required, PropShape $shape, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    return $slot_memo['matches:' . (int) $is_required . ':' . $shape->uniquePropSchemaKey()] ??= $this->entityFieldPropSourceMatcher->match($is_required, $shape, $host_entity_type_id, $host_entity_bundle);
  }

  /**
   * Gets the shape of the value of a field that the shape matcher matched.
   *
   * A field can match several shapes: an integer field matches `type:
   * integer` and `type: number`. Its value has one shape, whichever slot
   * offers it: the first of ::ANY_INPUT_CANDIDATE_SCHEMAS it matches.
   *
   * A date field matches `format: date-time` and `format: date`, whether or
   * not it stores a time of day. So every date field is a `date-time`.
   *
   * @param string $choice
   *   The expression of the matched field.
   * @param \Drupal\canvas\PropShape\PropShape $matched_shape
   *   The shape the field was matched for.
   * @param array<string, mixed> $slot_memo
   *
   * @return array{type: string, format?: string}
   *   A JSON schema with only `type` and `format`.
   */
  private function getValueSchema(string $choice, PropShape $matched_shape, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    if (!\array_key_exists('value-schemas', $slot_memo)) {
      $value_schemas = [];
      foreach (self::ANY_INPUT_CANDIDATE_SCHEMAS as $schema) {
        foreach ($this->getMatches(FALSE, PropShape::normalize($schema), $host_entity_type_id, $host_entity_bundle, $slot_memo) as $source) {
          $value_schemas[$source->asChoice()] ??= $schema;
        }
      }
      $slot_memo['value-schemas'] = $value_schemas;
    }
    // Any other field has the type of the shape it was matched for: an
    // object for an image prop, an array for a list of tags.
    return $slot_memo['value-schemas'][$choice] ?? [
      'type' => $matched_shape->resolvedSchema['type'],
      ...\array_intersect_key($matched_shape->resolvedSchema, ['format' => TRUE]),
    ];
  }

  /**
   * Builds the entry of a field candidate.
   *
   * @param \Drupal\canvas\PropSource\EntityFieldPropSource $source
   *   The prop source that is stored when the candidate is picked.
   * @param string $id
   *   The ID of the candidate.
   * @param array{type: string, format?: string} $schema
   *   The shape of the value of the candidate.
   * @param bool $is_never_empty
   *   Whether the candidate is never empty.
   * @param \Drupal\Core\Entity\TypedData\EntityDataDefinitionInterface $host_entity_type
   *   The host entity type and bundle, to label the candidate.
   * @param array<string, mixed> $slot_memo
   *
   * @return AdapterSuggestionCandidate
   */
  private function buildCandidate(EntityFieldPropSource $source, string $id, array $schema, bool $is_never_empty, EntityDataDefinitionInterface $host_entity_type, array &$slot_memo): array {
    $candidate = [
      'id' => $id,
      'label' => (string) Labeler::flatten($this->labeler->label($source->expression, $host_entity_type)),
      'source' => $source->toArray(),
      'schema' => $schema,
      'required' => $is_never_empty,
    ];
    $options = $this->getListOptions($source->expression, $slot_memo);
    if ($options !== NULL) {
      $candidate['options'] = $options;
    }
    return $candidate;
  }

  /**
   * Lists the options of the list field an expression evaluates to.
   *
   * A list field evaluates to the label of the selected option, or to its
   * stored key. A client that knows the options can let a human pick the
   * text to compare the field with, instead of typing it.
   *
   * @param \Drupal\canvas\PropExpressions\StructuredData\EntityFieldBasedPropExpressionInterface $expression
   *   The expression of a candidate.
   * @param array<string, mixed> $slot_memo
   *
   * @return list<array{value: string, label: string}>|null
   *   NULL when the expression does not evaluate to an option of one list
   *   field. Otherwise, for every option of that field, in their order:
   *   - value: what the expression evaluates to when the option is selected:
   *     its label, or its key
   *   - label: its label
   *   The labels are in the language of the request. An expression that
   *   evaluates to a label evaluates to the label in the language of the
   *   rendered entity.
   *
   * @see \Drupal\canvas\Plugin\Field\FieldTypeOverride\CoreFeatureListStringItemAddPropertiesTrait
   * @see ::addListKeyCandidates()
   */
  private function getListOptions(EntityFieldBasedPropExpressionInterface $expression, array &$slot_memo): ?array {
    // Follow references to the field property the expression evaluates to.
    while ($expression instanceof ReferenceFieldPropExpression) {
      if ($expression->referenced instanceof ReferencedBundleSpecificBranches) {
        return NULL;
      }
      $expression = $expression->referenced;
    }
    if (!$expression instanceof FieldPropExpression) {
      return NULL;
    }
    $entity_data_definition = $expression->getHostEntityDataDefinition();
    $field_name = $expression->getFieldName();
    $property_name = $expression->getFieldPropertyName();
    $memo_key = 'list-options:' . $entity_data_definition->getDataType() . ":$field_name:$property_name";
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $slot_memo[$memo_key] = NULL;
      $field_definition = $entity_data_definition->getPropertyDefinition($field_name);
      // A list field: the main property holds the key, and is the source of a
      // computed `label` property.
      $item_definition = $field_definition instanceof FieldDefinitionInterface ? $field_definition->getItemDefinition() : NULL;
      $key_property_name = $item_definition instanceof FieldItemDataDefinitionInterface ? $item_definition->getMainPropertyName() : NULL;
      if ($field_definition instanceof FieldDefinitionInterface
        && $key_property_name !== NULL
        && $item_definition->getPropertyDefinition($key_property_name)?->getSetting('is source for') === 'label'
        && \in_array($property_name, [$key_property_name, 'label'], TRUE)
      ) {
        $options = [];
        foreach (\options_allowed_values($field_definition->getFieldStorageDefinition()) as $key => $label) {
          // The options can be grouped, one level deep.
          foreach (\is_array($label) ? $label : [$key => $label] as $option_key => $option_label) {
            $options[] = [
              'value' => $property_name === 'label' ? (string) $option_label : (string) $option_key,
              'label' => (string) $option_label,
            ];
          }
        }
        $slot_memo[$memo_key] = $options;
      }
    }
    return $slot_memo[$memo_key];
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
   * @param array<string, AdapterSuggestionCandidate> $candidates
   *   Candidate entries keyed by expression.
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, AdapterSuggestionCandidate>
   *   The candidate entries, with the key candidates added. A key is never
   *   empty when its label is.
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
        // The key of a list of text options is text.
        $key_candidate = $this->buildCandidate($key_source, \hash('xxh64', $key_source->asChoice()), ['type' => 'string'], FALSE, $host_entity_type, $slot_memo);
        $key_candidate['label'] = (string) new TranslatableMarkup('@field-label (key)', ['@field-label' => $key_candidate['label']]);
        $key_candidates[$label_source->asChoice()] = [$key_source->asChoice() => $key_candidate];
      }
      $slot_memo[$memo_key] = $key_candidates;
    }
    if ($slot_memo[$memo_key] === []) {
      return $candidates;
    }
    $candidates_with_keys = [];
    foreach ($candidates as $choice => $candidate) {
      $candidates_with_keys[$choice] = $candidate;
      foreach ($slot_memo[$memo_key][$choice] ?? [] as $key_choice => $key_candidate) {
        $key_candidate['required'] = $candidate['required'];
        $candidates_with_keys[$key_choice] ??= $key_candidate;
      }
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
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, AdapterSuggestionCandidate>
   *   Candidate entries keyed by expression, ready to merge into a slot's
   *   candidate list. The value of a decimal field is text. It is never
   *   empty when the field is required.
   *
   * @see \Drupal\canvas\ShapeMatcher\EntityFieldPropSourceMatcher::IGNORE_FIELD_TYPES
   */
  private function getDecimalSlotCandidates(string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates-decimal';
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
        $source = new EntityFieldPropSource(
          new FieldPropExpression($host_entity_type, $field_name, NULL, 'value'),
        );
        if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
          continue;
        }
        $entries[$source->asChoice()] = $this->buildCandidate($source, \hash('xxh64', $source->asChoice()), ['type' => 'string'], $field_definition->isRequired(), $host_entity_type, $slot_memo);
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
   * Which of them are never empty: the `created` and `changed` field types
   * are computed on save and always carry a value; a plain `timestamp` field
   * only when it is required. The creation date of a referenced entity only
   * when the reference field is required: a reference can be empty.
   *
   * @param bool $convert_to_date_string
   *   Whether to convert the timestamp to a date-only string, via the
   *   `unix_to_date` adapter.
   * @param bool $include_referenced
   *   Whether to also offer the creation date of the entities that the host
   *   entity references with a single-value reference field, one level deep:
   *   e.g. when the author of a node registered. Reading it needs view access
   *   to the referenced entity.
   * @param array<string, mixed> $slot_memo
   *
   * @return array<string, AdapterSuggestionCandidate>
   *   Candidate entries keyed by expression, ready to merge into a slot's
   *   candidate list. The value of a timestamp is an integer, that of a
   *   converted one a date-only string.
   */
  private function getTimestampSlotCandidates(bool $convert_to_date_string, bool $include_referenced, string $host_entity_type_id, string $host_entity_bundle, array &$slot_memo): array {
    $memo_key = 'candidates-timestamp:' . (int) $convert_to_date_string . ':' . (int) $include_referenced;
    if (!\array_key_exists($memo_key, $slot_memo)) {
      $host_entity_type = BetterEntityDataDefinition::create($host_entity_type_id, $host_entity_bundle);
      // The expressions, each with whether its value is never empty.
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
          $expressions[] = [
            new FieldPropExpression($host_entity_type, $field_name, NULL, 'value'),
            $field_definition->getType() !== 'timestamp' || $field_definition->isRequired(),
          ];
          continue;
        }
        if (!$include_referenced || !\is_a($field_definition->getItemDefinition()->getClass(), EntityReferenceItem::class, TRUE)) {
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
          $referenced_expressions[] = [
            new ReferenceFieldPropExpression(
              new FieldPropExpression($host_entity_type, $field_name, NULL, 'entity'),
              new FieldPropExpression($target_entity_type, $target_field_name, NULL, 'value'),
            ),
            $field_definition->isRequired(),
          ];
        }
      }
      $entries = [];
      // The dates of the host entity come first.
      foreach ([...$expressions, ...$referenced_expressions] as [$expression, $is_never_empty]) {
        $source = new EntityFieldPropSource($expression);
        if ($convert_to_date_string) {
          $source = $source->withAdapter('unix_to_date');
        }
        if ($this->isConsideredIrrelevantForSlot($source->expression, $slot_memo)) {
          continue;
        }
        $entries[$source->asChoice()] = $this->buildCandidate(
          $source,
          \hash('xxh64', $source->asChoice() . ($convert_to_date_string ? ':unix_to_date' : '')),
          $convert_to_date_string ? ['type' => 'string', 'format' => 'date'] : ['type' => 'integer'],
          $is_never_empty,
          $host_entity_type,
          $slot_memo,
        );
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
   * - `candidates` holds each distinct candidate once, keyed by its ID: its
   *   label and prop source, the shape of its value, whether it is never
   *   empty and, for a list field, its options.
   * - `candidateSets` holds each distinct ordered list of candidate IDs once,
   *   keyed by an ID that only has a meaning within this response.
   * - A slot holds the ID of its candidate set, or NULL when it lists no
   *   field. A slot that only offers the candidates that are never empty
   *   refers to the set with every candidate and says so
   *   (`requiredCandidatesOnly`): the client leaves out the others.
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
   * Next to them, `adapters` describes every installed adapter once: what the
   * editor needs to know about an adapter besides the fields its inputs offer
   * for a prop (see AdapterCatalog).
   *
   * The same structure is the response of the suggestions endpoint and is
   * attached once to a component instance form of a content template.
   *
   * @param array<string, array{required: bool, entity-field: array<string, \Drupal\canvas\PropSource\EntityFieldPropSource>, adapter: list<AdapterSuggestion>, host-entity-url: array<string, \Drupal\canvas\PropSource\HostEntityUrlPropSource>, host-entity: array<string, \Drupal\canvas\PropSource\HostEntityPropSource>}> $suggestions
   *   The suggestions, as returned by ::suggest().
   *
   * @return array{props: array<string, list<array<string, mixed>>>, candidates: array<string, array<string, mixed>>, candidateSets: array<string, list<string>>, staticTemplates: array<string, array{source: array<string, mixed>, textProperty: string|null}>, adapters: array<string, array<string, mixed>>}
   *   The suggestions per prop name, what their adapter input slots refer
   *   to, and the catalog of the adapters. Every value is an array: encode an
   *   empty one as a JSON object.
   *
   * @see \Drupal\canvas\Controller\ApiUiContentTemplateControllers::suggestPropSources()
   * @see \Drupal\canvas\Plugin\Canvas\ComponentSource\JsonSchemaPropsComponentSourceBase::buildComponentInstanceForm()
   * @see ui/src/components/form/components/drupal/adapters/model/suggestions.ts
   * @see \Drupal\canvas\ShapeMatcher\AdapterCatalog::build()
   */
  public function structureSuggestionsForHierarchicalResponse(array $suggestions): array {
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
          // Most slots offer every candidate they list.
          if (!$input['requiredCandidatesOnly']) {
            unset($input['requiredCandidatesOnly']);
          }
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

    return ['props' => $hierarchical_response] + $pool + ['adapters' => $this->adapterCatalog->build()];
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
   * @param list<AdapterSuggestionCandidate> $candidates
   *   The candidates of the slot, in the order in which they are listed.
   * @param array{candidates: array<string, array<string, mixed>>, candidateSets: array<string, list<string>>, staticTemplates: array<string, array{source: array<string, mixed>, textProperty: string|null}>} $pool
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
    $candidate_ids = [];
    foreach ($candidates as $candidate) {
      $candidate_id = $candidate['id'];
      unset($candidate['id']);
      // A field is one candidate, whichever slot lists it. Unless what is
      // said about it differs: the creation date of an entity is never empty
      // where it is a date, while the shape matcher does not match it for a
      // required number. That candidate is then another one, with an ID of
      // its own.
      if (($pool['candidates'][$candidate_id] ?? $candidate) !== $candidate) {
        $candidate_id = \hash('xxh64', $candidate_id . \json_encode($candidate, JSON_THROW_ON_ERROR));
      }
      $pool['candidates'][$candidate_id] ??= $candidate;
      $candidate_ids[] = $candidate_id;
    }
    $signature = \implode(',', $candidate_ids);
    if (!\array_key_exists($signature, $candidate_set_ids)) {
      $candidate_set_ids[$signature] = 's' . (\count($candidate_set_ids) + 1);
      $pool['candidateSets'][$candidate_set_ids[$signature]] = $candidate_ids;
    }
    return $candidate_set_ids[$signature];
  }

}
