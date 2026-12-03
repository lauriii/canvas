<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

/**
 * Declares one input of an adapter, in the `inputs` of its attribute.
 *
 * Everything the rest of Canvas needs to know about an input is declared
 * here, in one place: its shape, whether it must be configured, how its
 * emptiness affects the output, which fields are offered for it and whether
 * its literal is read by visitors.
 *
 * @code
 * #[Adapter(
 *   id: 'compare',
 *   label: new TranslatableMarkup('Compare numbers'),
 *   inputs: [
 *     'value' => new AdapterInput(schema: ['type' => 'number'], required: TRUE, toleratesEmpty: TRUE),
 *     'operator' => new AdapterInput(schema: ['type' => 'string', 'enum' => ['greater_than', 'less_than']], required: TRUE, setting: TRUE),
 *     'then' => new AdapterInput(required: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
 *     'else' => new AdapterInput(requiredWhenOutputRequired: TRUE, mirrorsOutput: TRUE, branch: TRUE, translatable: TRUE),
 *   ],
 * )]
 * @endcode
 *
 * The attribute checks that the declarations of an adapter agree with each
 * other.
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface::getInputs()
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 *
 * @internal
 */
final class AdapterInput {

  /**
   * @param JsonSchema $schema
   *   The shape of the values the input accepts. An empty array (`[]`) means
   *   "any shape": no JSON schema validation is applied to its values.
   * @param bool $required
   *   Whether the input must be configured. The first required input is the
   *   primary input: it carries the data being transformed, and an adapter is
   *   only offered when a field can populate it.
   * @param bool $requiredWhenOutputRequired
   *   Whether the input must also be configured when the targeted prop is
   *   required, because without it the adapter may produce an empty output
   *   (e.g. the `else` input of a conditional).
   * @param bool $toleratesEmpty
   *   Whether an empty value of the input leaves the output non-empty,
   *   provided all (conditionally) required inputs are configured: e.g. the
   *   compared `value` of a conditional, whose emptiness merely selects the
   *   else branch. The emptiness of any other input propagates to the
   *   output, so when the targeted prop is required, only required fields
   *   are offered for it.
   * @param bool $mirrorsOutput
   *   Whether the input has the shape of the output (e.g. the `then` and
   *   `else` inputs of a conditional). An adapter with such inputs declares
   *   no `output`: it is parametric, it matches any targeted prop shape, and
   *   these inputs are populated by sources of that shape. Declare no
   *   `schema` for such an input.
   * @param bool $branch
   *   Whether the adapter outputs the value of the input as it is, without
   *   reading it: ::adapt() outputs the value of at most one of its branch
   *   inputs (e.g. the `then` and `else` inputs of a conditional, the
   *   `default` of a fallback). A branch input is evaluated only when
   *   ::adapt() outputs it, so a branch that is not selected cannot fail and
   *   does not add its cacheability. Until then the adapter receives a
   *   placeholder for it. An input that the adapter reads to decide what it
   *   outputs (e.g. the `value` of a fallback) is not a branch. A branch
   *   mirrors the output.
   * @param bool $setting
   *   Whether the input is a setting: no field is offered for it, only a
   *   literal value populates it (e.g. a date format, an operator, a
   *   separator). The literal of a setting is validated against the schema
   *   when the prop source is parsed. A setting that mirrors the output is a
   *   literal of the shape of the targeted prop (e.g. the outputs of a
   *   mapping). The primary input cannot be a setting. This only affects
   *   what is offered: it does not change which values the input accepts.
   * @param list<JsonSchema>|null $candidateSchemas
   *   Which fields are offered for the input: the fields matching the listed
   *   shapes, instead of the shapes derived from its own schema. NULL keeps
   *   the derived ones. This only affects what is offered: it does not
   *   change which values the input accepts. Not for a setting, nor for an
   *   input that mirrors the output, which offers the fields matching the
   *   targeted prop.
   * @param bool $translatable
   *   Whether visitors read the literal value of the input, as text that
   *   differs per language (e.g. the `then` and `else` text of a
   *   conditional, the forms of a plural). Such a literal is translatable
   *   with the configuration that stores the component tree, when the
   *   targeted prop is translatable. An input that is compared, or that names
   *   something (an operator, a date format, a URL), is not: its value is the
   *   same in every language.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterBase::matchesOutputSchema()
   * @see \Drupal\canvas\Plugin\Adapter\DeferredInput
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   */
  public function __construct(
    public readonly array $schema = [],
    public readonly bool $required = FALSE,
    public readonly bool $requiredWhenOutputRequired = FALSE,
    public readonly bool $toleratesEmpty = FALSE,
    public readonly bool $mirrorsOutput = FALSE,
    public readonly bool $branch = FALSE,
    public readonly bool $setting = FALSE,
    public readonly ?array $candidateSchemas = NULL,
    public readonly bool $translatable = FALSE,
  ) {}

  /**
   * Gets the shapes of the fields to offer for this input, if overridden.
   *
   * @return list<JsonSchema>|null
   *   NULL when the fields to offer follow from the input's own schema (or,
   *   for an input that mirrors the output, from the targeted prop). A list
   *   of shapes otherwise: the fields matching any of them are offered. An
   *   empty list for a setting: no field is offered.
   */
  public function getCandidateSchemas(): ?array {
    return $this->setting ? [] : $this->candidateSchemas;
  }

}
