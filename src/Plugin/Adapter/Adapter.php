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
   * @param array<string, \Drupal\canvas\Plugin\Adapter\AdapterInput> $inputs
   *   The named inputs this adapter accepts, each with its declaration. The
   *   names and their order are stored API: an input name is a key of the
   *   stored prop source, and the first required input is the primary input.
   * @param JsonSchema $output
   *   The declared output schema. Empty for a parametric adapter: one that
   *   declares inputs that mirror the output instead. Exactly one of the two
   *   must be declared.
   * @param bool $literalsOnlyDecorate
   *   Whether literal input values only decorate the other inputs: when every
   *   input that is populated by something other than a literal (a field, a
   *   nested adapter) is empty, the output is empty too. E.g. Compose text:
   *   `From $` followed by an empty price is nothing, not `From $`.
   * @param class-string|null $deriver
   *
   * @throws \LogicException
   *   When the declarations of the inputs do not agree with each other or
   *   with the output.
   *
   * @see \Drupal\canvas\Plugin\Adapter\AdapterInput
   */
  public function __construct(
    public readonly string $id,
    public readonly TranslatableMarkup $label,
    protected array $inputs,
    protected array $output = [],
    protected bool $literalsOnlyDecorate = FALSE,
    public readonly ?string $deriver = NULL,
  ) {
    $primary_input = NULL;
    $mirrors_output = FALSE;
    foreach ($inputs as $input_name => $input) {
      if (!\is_string($input_name) || !$input instanceof AdapterInput) {
        throw new \LogicException(\sprintf('The `%s` adapter must declare each input by its name, with an `AdapterInput`.', $id));
      }
      $mirrors_output = $mirrors_output || $input->mirrorsOutput;
      // The candidates of a mirroring input are the fields that match the
      // targeted prop: other shapes cannot be listed, only no field at all.
      if ($input->candidateSchemas !== NULL && ($input->mirrorsOutput || $input->setting || $input->candidateSchemas === [])) {
        throw new \LogicException(\sprintf('The `%s` adapter lists candidate shapes for the input `%s`, which mirrors the output, is a setting, or lists none: declare a setting with `setting`.', $id, $input_name));
      }
      // The value of a branch input is output as it is: it has the shape of
      // the output, and no shape of its own that it would be validated against.
      // @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
      if ($input->branch && (!$input->mirrorsOutput || $input->schema !== [])) {
        throw new \LogicException(\sprintf('The `%s` adapter declares the branch input `%s`, which does not mirror the output or declares a shape.', $id, $input_name));
      }
      // The primary input must be populated by a field: an adapter whose
      // primary input is a setting would never be offered.
      // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
      if ($primary_input === NULL && $input->required) {
        $primary_input = $input_name;
        if ($input->setting) {
          throw new \LogicException(\sprintf('The `%s` adapter declares its primary input `%s` as a setting.', $id, $input_name));
        }
      }
    }
    if (($output === []) === !$mirrors_output) {
      throw new \LogicException(\sprintf('The `%s` adapter must declare exactly one of `output` or inputs that mirror the output.', $id));
    }
  }

}
