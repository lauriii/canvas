<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Component\Plugin\Attribute\Plugin;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Defines an Adapter attribute object.
 *
 * Plugin Namespace: Plugin\Adapter
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInterface
 * @see \Drupal\canvas\Plugin\AdapterManager
 * @see plugin_api
 *
 * @phpstan-import-type JsonSchema from \Drupal\canvas\JsonSchemaInterpreter\JsonSchemaType
 */
#[\Attribute(\Attribute::TARGET_CLASS)]
class Adapter extends Plugin {

  /**
   * @param string $id
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup $label
   * @param array<string, JsonSchema> $inputs
   *   The named inputs this adapter accepts. An empty array (`[]`) as an
   *   input's schema means "any shape": no JSON schema validation is applied
   *   to values for that input.
   * @param array<string> $requiredInputs
   * @param JsonSchema $output
   *   The declared output schema. Mutually exclusive with
   *   $outputMirrorsInputs: exactly one of the two must be non-empty.
   * @param array<string> $outputMirrorsInputs
   *   For parametric adapters: the names of the inputs whose shape mirrors the
   *   output shape (e.g. the `then`/`else` inputs of a conditional). Such
   *   adapters match any target prop shape; the mirroring inputs are then
   *   expected to be populated by sources matching that target shape.
   * @param array<string> $requiredInputsWhenOutputRequired
   *   Inputs that must additionally be configured when the targeted prop is
   *   required, because without them the adapter may produce an empty output
   *   (e.g. the `else` input of a conditional).
   * @param array<string> $emptyToleratingInputs
   *   Inputs whose empty value does not make the output empty, provided all
   *   (conditionally) required inputs are configured — e.g. the compared
   *   `value` of a conditional, whose emptiness merely selects the else
   *   branch. Inputs not listed here propagate their emptiness to the output,
   *   so when the targeted prop is required, only required fields are offered
   *   as their candidates.
   * @param bool $literalsOnlyDecorate
   *   Whether literal input values only decorate the other inputs: when every
   *   input that is populated by something other than a literal (a field, a
   *   nested adapter) is empty, the output is empty too. E.g. Compose text:
   *   `From $` followed by an empty price is nothing, not `From $`.
   * @param array<string, list<JsonSchema>> $inputCandidateSchemas
   *   Which fields are offered for an input, keyed by input name: the fields
   *   matching the listed shapes, instead of the shapes derived from the
   *   input's own schema. An empty list declares the input a setting: no field
   *   is offered, only a literal value populates it (e.g. a date format, an
   *   operator, a separator). Inputs not listed here keep the default
   *   candidates. This only affects what is offered: it does not change which
   *   values the input accepts. An input that mirrors the output offers the
   *   fields matching the targeted prop: for such an input only the empty list
   *   is allowed, which makes it a literal of the shape of the targeted prop
   *   (e.g. the outputs of a mapping). The first required input carries the
   *   data being transformed, so it cannot be a setting.
   * @param array<string> $branchInputs
   *   The inputs that mirror the output and whose value the adapter does not
   *   read: ::adapt() outputs the value of at most one of them, as it is
   *   (e.g. the `then` and `else` inputs of a conditional, the `default` of a
   *   fallback). Such an input is evaluated only when ::adapt() outputs it, so
   *   a branch that is not selected cannot fail and does not add its
   *   cacheability. Until then the adapter holds a placeholder for it. An
   *   input that the adapter reads to decide what it outputs (e.g. the
   *   `value` of a fallback) is not a branch input.
   * @param array<string> $translatableInputs
   *   The inputs whose literal value visitors read, as text that differs per
   *   language (e.g. the `then` and `else` text of a conditional, the forms of
   *   a plural). The literal of such an input is translatable with the
   *   configuration that stores the component tree, when the targeted prop is
   *   translatable. An input that is compared, or that names something (an
   *   operator, a date format, a URL), is not: its value is the same in every
   *   language.
   * @param class-string|null $deriver
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterBase::matchesOutputSchema()
   * @see \Drupal\canvas\Plugin\Adapter\DeferredInput
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
   * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
   * @see \Drupal\canvas\PropSource\AdaptedPropSource::getTranslatableLiterals()
   */
  public function __construct(
    public readonly string $id,
    public readonly TranslatableMarkup $label,
    protected array $inputs,
    protected array $requiredInputs,
    protected array $output = [],
    protected array $outputMirrorsInputs = [],
    protected array $requiredInputsWhenOutputRequired = [],
    protected array $emptyToleratingInputs = [],
    protected bool $literalsOnlyDecorate = FALSE,
    protected array $inputCandidateSchemas = [],
    protected array $branchInputs = [],
    protected array $translatableInputs = [],
    public readonly ?string $deriver = NULL,
  ) {
    if (($output === []) === ($outputMirrorsInputs === [])) {
      throw new \LogicException(\sprintf('The `%s` adapter must declare exactly one of `output` or `outputMirrorsInputs`.', $id));
    }
    $input_name_lists = [
      'outputMirrorsInputs' => $outputMirrorsInputs,
      'requiredInputsWhenOutputRequired' => $requiredInputsWhenOutputRequired,
      'emptyToleratingInputs' => $emptyToleratingInputs,
      'inputCandidateSchemas' => \array_keys($inputCandidateSchemas),
      'branchInputs' => $branchInputs,
      'translatableInputs' => $translatableInputs,
    ];
    foreach ($input_name_lists as $list_name => $list) {
      if (\array_diff($list, \array_keys($inputs)) !== []) {
        throw new \LogicException(\sprintf('The `%s` adapter declares unknown input names in `%s`.', $id, $list_name));
      }
    }
    // The candidates of a mirroring input are the fields that match the
    // targeted prop: other shapes cannot be listed, only no field at all.
    if (\array_filter(\array_intersect_key($inputCandidateSchemas, \array_flip($outputMirrorsInputs))) !== []) {
      throw new \LogicException(\sprintf('The `%s` adapter lists shapes in `inputCandidateSchemas` for an input that mirrors the output.', $id));
    }
    // The value of a branch input is output as it is: it has the shape of
    // the output, and no shape of its own that it would be validated against.
    // @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
    foreach ($branchInputs as $branch_input) {
      if (!\in_array($branch_input, $outputMirrorsInputs, TRUE) || $inputs[$branch_input] !== []) {
        throw new \LogicException(\sprintf('The `%s` adapter declares the branch input `%s`, which does not mirror the output or declares a shape.', $id, $branch_input));
      }
    }
    // The primary input must be populated by a field: an adapter whose
    // primary input is a setting would never be offered.
    // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
    $primary_input = \array_values(\array_intersect(\array_keys($inputs), $requiredInputs))[0] ?? NULL;
    if ($primary_input !== NULL && ($inputCandidateSchemas[$primary_input] ?? NULL) === []) {
      throw new \LogicException(\sprintf('The `%s` adapter declares its primary input `%s` as a setting.', $id, $primary_input));
    }
  }

}
