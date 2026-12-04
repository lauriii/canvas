<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Declares one input of an adapter, in the `inputs` of its attribute.
 *
 * Everything the rest of Canvas needs to know about an input is declared
 * here, in one place: its shape, whether it must be configured, how its
 * emptiness affects the output, which fields are offered for it, whether
 * its literal is read by visitors, and how the editor shows it (its label,
 * the labels of its allowed values, its default).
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
   *   only offered when a field can populate it. When what the source of an
   *   input depends on is removed (e.g. its field is deleted), an optional
   *   input is removed, and a required one makes the transform go as a
   *   whole, unless it is a branch (see
   *   AdapterInterface::onInputDependencyRemoval()).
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
   *   mirrors the output. A branch that the adapter cannot do without
   *   outputs the default value of the targeted prop when what its source
   *   depends on is removed (see
   *   \Drupal\canvas\PropSource\AdaptedPropSource::onDependencyRemoval()).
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
   * @param bool $pluralForms
   *   Whether the literal holds a text in each plural form of its language,
   *   joined by \Drupal\Component\Gettext\PoItem::DELIMITER, like the
   *   `plural_label` config type: English has two forms ("@count review",
   *   "@count reviews"), Polish three, Japanese one. The editor shows a text
   *   field per plural form of the site's default language, and config
   *   translation one per plural form of the translation language. Only for a
   *   translatable text setting.
   *
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup|null $label
   *   The label of the input, for an author and a translator. NULL: the input
   *   name in words (`thousands_separator` is "Thousands separator"), which
   *   is not translated.
   * @param \Drupal\Core\StringTranslation\TranslatableMarkup|null $description
   *   What the input does, when the label does not say it. The editor shows
   *   it under the input.
   * @param array<string|int, \Drupal\Core\StringTranslation\TranslatableMarkup> $enumLabels
   *   The labels of the values that the `enum` of the schema allows, keyed by
   *   value. A value without a label is shown as the value in words
   *   (`at_least` is "At least").
   * @param scalar|null $default
   *   The value that ::adapt() uses when the input is not configured: the
   *   editor shows it as the selected value of a choice, and does not store
   *   it. NULL: none, or none that the editor needs to know.
   * @param array<string, array<string|int, scalar>> $defaultWhen
   *   Another default, while another input holds a literal: keyed by that
   *   input, then by its literal value. The thousands separator of Format
   *   number is a period while the decimal separator is a comma:
   *   `['decimal_separator' => ['comma' => 'period']]`.
   * @param array<string, list<scalar>> $appliesWhen
   *   The input only applies while another input holds one of the listed
   *   literal values, keyed by that input: the `days` of a date condition
   *   only mean something for "within the next … days". The editor then
   *   requires it, and otherwise neither shows nor stores it.
   * @param string|null $configEntityType
   *   The ID of a config entity type, when the literal of the input is the ID
   *   of such an entity (e.g. `date_format`): the editor offers the entities
   *   of the site to pick from, and an ID typed in.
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
    public readonly bool $pluralForms = FALSE,
    public readonly ?TranslatableMarkup $label = NULL,
    public readonly ?TranslatableMarkup $description = NULL,
    public readonly array $enumLabels = [],
    public readonly mixed $default = NULL,
    public readonly array $defaultWhen = [],
    public readonly array $appliesWhen = [],
    public readonly ?string $configEntityType = NULL,
  ) {}

  /**
   * Gets the label of the input, for an author or a translator.
   *
   * @param string $name
   *   The input name.
   *
   * @return \Drupal\Core\StringTranslation\TranslatableMarkup
   *   The declared label, else the input name in words: `then` is "Then",
   *   `text_2` is "Text 2", `imageStyle` is "Image style".
   */
  public function getLabel(string $name): TranslatableMarkup {
    return $this->label ?? new TranslatableMarkup('@input', ['@input' => self::inWords($name)]);
  }

  /**
   * Gets the labels of the values that the schema of the input allows.
   *
   * @return array<string, string>
   *   Keyed by the value as text, in the order of the `enum` of the schema:
   *   the declared label, else the value in words. Empty for an input
   *   without such a list.
   *
   * @internal
   *   For the catalog that describes the adapters to the editor.
   */
  public function getEnumLabels(): array {
    $labels = [];
    foreach ($this->schema['enum'] ?? [] as $value) {
      \assert(\is_scalar($value));
      $labels[(string) $value] = (string) ($this->enumLabels[$value] ?? self::inWords((string) $value, FALSE));
    }
    return $labels;
  }

  /**
   * Writes a machine name in words: `starts_with` is "Starts with".
   *
   * Capitals are kept: a value can be a name ("YouTube").
   *
   * @param string $name
   *   The machine name.
   * @param bool $split_camel_case
   *   Whether a capital that starts a lowercase word is split off, as in an
   *   input name: `imageStyle` is "Image style".
   *
   * @see ui/src/components/form/components/drupal/adapters/model/suggestions.ts
   */
  private static function inWords(string $name, bool $split_camel_case = TRUE): string {
    $words = $split_camel_case
      ? \preg_replace_callback('/([a-z])([A-Z])(?=[a-z])/', static fn (array $matches): string => $matches[1] . ' ' . \strtolower($matches[2]), $name)
      : $name;
    \assert(\is_string($words));
    $words = \trim(\preg_replace('/_+/', ' ', $words) ?? $words);
    return $words === '' ? $name : \ucfirst($words);
  }

  /**
   * Gets the shapes of the fields to offer for this input, if overridden.
   *
   * @return list<JsonSchema>|null
   *   NULL when the fields to offer follow from the input's own schema (or,
   *   for an input that mirrors the output, from the targeted prop). A list
   *   of shapes otherwise: the fields matching any of them are offered. An
   *   empty list for a setting: no field is offered.
   *
   * @internal
   *   For the suggestions of the fields that an input offers.
   */
  public function getCandidateSchemas(): ?array {
    return $this->setting ? [] : $this->candidateSchemas;
  }

}
