<?php

declare(strict_types=1);

namespace Drupal\canvas\ShapeMatcher;

use Drupal\canvas\Plugin\Adapter\AdapterCondition;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\FieldConversion;
use Drupal\canvas\Plugin\AdapterManager;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\Core\StringTranslation\PluralTranslatableMarkup;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\locale\PluralFormulaInterface;

/**
 * Describes the installed adapters to the editor, once per response.
 *
 * The suggestions of a prop say which adapters are offered for it, with the
 * fields their inputs offer. What the editor needs to know about an adapter
 * besides that does not depend on the prop: the labels of its inputs and of
 * their allowed values, their defaults, its condition operators, its field
 * conversion, its editor. That is declared on the adapter and sent once, in
 * `adapters` of the suggestions response.
 *
 * Which adapters are offered for a prop stays decided on the server: the
 * catalog only describes them.
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInput
 * @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::structureSuggestionsForHierarchicalResponse()
 * @see ui/src/components/form/components/drupal/adapters/model/catalog.ts
 *
 * @internal
 */
final readonly class AdapterCatalog {

  public function __construct(
    private AdapterManager $adapterManager,
    private EntityTypeManagerInterface $entityTypeManager,
    private LanguageManagerInterface $languageManager,
    // Only the Locale module knows the plural forms of a language.
    private ?PluralFormulaInterface $pluralFormula = NULL,
  ) {}

  /**
   * Builds the catalog of the installed adapters.
   *
   * @return array<string, array<string, mixed>>
   *   Keyed by adapter ID, sorted by it. Each holds:
   *   - `label`: the label of the adapter.
   *   - `inputs`: keyed by input name, in the declared order, each with its
   *     `label`, and only when declared: `description`, `enumLabels` (for
   *     every allowed value), `default`, `defaultWhen`, `appliesWhen`,
   *     `choices` (the entities of its config entity type, and the adapters
   *     that are a choice of it), `branch` and `pluralForms` (the label of
   *     each plural form of the site's default language, in which a content
   *     template is written).
   *   - only when declared: `condition`, `fieldConversion`, `editor` and
   *     `choiceOf`.
   *   Labels are translated into the current interface language. Every value
   *   that is a map is an array: encode an empty one as a JSON object.
   */
  public function build(): array {
    $definitions = $this->adapterManager->getDefinitions();
    \ksort($definitions);
    $catalog = [];
    foreach ($definitions as $id => $definition) {
      \assert(\is_array($definition));
      $inputs = [];
      foreach ($definition['inputs'] as $input_name => $input) {
        \assert($input instanceof AdapterInput);
        $inputs[$input_name] = $this->describeInput($input_name, $input);
      }
      $entry = [
        'label' => (string) $definition['label'],
        'inputs' => $inputs,
      ];
      if (($definition['condition'] ?? NULL) instanceof AdapterCondition) {
        $entry['condition'] = self::describeCondition($definition['condition']);
      }
      if (($definition['fieldConversion'] ?? NULL) instanceof FieldConversion) {
        $entry['fieldConversion'] = self::describeFieldConversion($definition['fieldConversion']);
      }
      if (\is_string($definition['editor'] ?? NULL)) {
        $entry['editor'] = $definition['editor'];
      }
      if (\is_array($definition['choiceOf'] ?? NULL)) {
        $entry['choiceOf'] = [
          'adapter' => $definition['choiceOf']['adapter'],
          'input' => $definition['choiceOf']['input'],
        ];
      }
      $catalog[$id] = $entry;
    }
    // An adapter that is a choice of a setting of another adapter is listed
    // first among its choices.
    foreach ($definitions as $id => $definition) {
      $choice_of = $definition['choiceOf'] ?? NULL;
      if (\is_array($choice_of) && isset($catalog[$choice_of['adapter']]['inputs'][$choice_of['input']])) {
        $input = &$catalog[$choice_of['adapter']]['inputs'][$choice_of['input']];
        $input['choices'] = [
          ['adapter' => $id, 'label' => (string) $choice_of['label']],
          ...($input['choices'] ?? []),
        ];
        unset($input);
      }
    }
    return $catalog;
  }

  /**
   * Describes an input.
   *
   * @return array<string, mixed>
   */
  private function describeInput(string $input_name, AdapterInput $input): array {
    $description = ['label' => (string) $input->getLabel($input_name)];
    if ($input->description !== NULL) {
      $description['description'] = (string) $input->description;
    }
    $enum_labels = $input->getEnumLabels();
    if ($enum_labels !== []) {
      // Keyed by value: a map also when the values are 0, 1, 2 ….
      $description['enumLabels'] = \array_is_list($enum_labels) ? (object) $enum_labels : $enum_labels;
    }
    if ($input->default !== NULL) {
      $description['default'] = $input->default;
    }
    if ($input->defaultWhen !== []) {
      $description['defaultWhen'] = $input->defaultWhen;
    }
    if ($input->appliesWhen !== []) {
      $description['appliesWhen'] = $input->appliesWhen;
    }
    if ($input->configEntityType !== NULL) {
      $description['choices'] = $this->listConfigEntities($input->configEntityType);
    }
    if ($input->branch) {
      $description['branch'] = TRUE;
    }
    if ($input->pluralForms) {
      $description['pluralForms'] = $this->listPluralForms();
    }
    return $description;
  }

  /**
   * Lists the plural forms of the site's default language, by label.
   *
   * A content template is written in that language: its plural texts have
   * the forms of that language. Config translation shows the forms of each
   * translation language, with the same labels.
   *
   * @return list<string>
   *   One label per form: two for English, three for Polish. Two when the
   *   Locale module, which knows the forms of a language, is not installed.
   *
   * @see \Drupal\config_translation\FormElement\PluralVariants::getTranslationElement()
   */
  private function listPluralForms(): array {
    $count = $this->pluralFormula?->getNumberOfPlurals($this->languageManager->getDefaultLanguage()->getId()) ?? 2;
    $labels = [];
    for ($index = 0; $index < $count; $index++) {
      // The labels of config translation, which Drupal core translates.
      $labels[] = (string) ($index === 0
        ? new TranslatableMarkup('Singular form')
        : new PluralTranslatableMarkup($index, 'First plural form', '@count. plural form'));
    }
    return $labels;
  }

  /**
   * Lists the config entities that a literal can name, by label.
   *
   * A locked entity (a date format that Drupal core needs, such as
   * `html_date`) is not listed: it is not meant for display. The editor
   * accepts any typed ID next to the listed ones.
   *
   * @return list<array{value: string, label: string}>
   */
  private function listConfigEntities(string $entity_type_id): array {
    $choices = [];
    foreach ($this->entityTypeManager->getStorage($entity_type_id)->loadMultiple() as $entity) {
      \assert($entity instanceof ConfigEntityInterface);
      if (\method_exists($entity, 'isLocked') && $entity->isLocked()) {
        continue;
      }
      $choices[] = ['value' => (string) $entity->id(), 'label' => (string) $entity->label()];
    }
    \usort($choices, static fn (array $a, array $b): int => \strnatcasecmp($a['label'], $b['label']));
    return $choices;
  }

  /**
   * Describes a condition.
   *
   * @return array<string, mixed>
   */
  private static function describeCondition(AdapterCondition $condition): array {
    $operators = [];
    foreach ($condition->operators as $key => $operator) {
      $operators[$key] = ['label' => (string) $operator->label, 'settings' => $operator->settings ?: new \stdClass()];
      if ($operator->operandValue !== NULL) {
        $operators[$key]['operandValue'] = $operator->operandValue;
      }
      if ($operator->fieldKinds !== NULL) {
        $operators[$key]['fieldKinds'] = $operator->fieldKinds;
      }
      if ($operator->defaultFor !== []) {
        $operators[$key]['defaultFor'] = $operator->defaultFor;
      }
    }
    return \array_filter([
      'weight' => $condition->weight,
      'operand' => $condition->operand,
      'operators' => $operators,
    ], static fn (mixed $value): bool => $value !== NULL);
  }

  /**
   * Describes a field conversion.
   *
   * @return array<string, mixed>
   */
  private static function describeFieldConversion(FieldConversion $conversion): array {
    return \array_filter([
      'weight' => $conversion->weight,
      'forProp' => $conversion->forProp,
      'fields' => $conversion->fields,
      'prefersKeys' => $conversion->prefersKeys ?: NULL,
      'literals' => $conversion->literals ?: NULL,
      'opensPanel' => $conversion->opensPanel,
      'appliesAtOnceFor' => $conversion->appliesAtOnceFor ?: NULL,
      'hint' => $conversion->hint === NULL ? NULL : (string) $conversion->hint,
    ], static fn (mixed $value): bool => $value !== NULL);
  }

}
