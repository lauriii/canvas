<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts text conditionally: if it contains a needle, then/else results.
 *
 * The `position` input selects the match position: `contains` (default),
 * `starts_with`, or `ends_with`. With `negate`, this also covers the
 * "does not contain / start with / end with" conditions. Parametric: the
 * output shape mirrors the `then` and `else` inputs, so this adapter can
 * populate a prop of any shape.
 *
 * The searched text can be a URL too. A link field evaluates to the URI it
 * stores (`mailto:jobs@example.com`, `internal:/about`, `entity:node/1`); its
 * "Resolved URL" is the address a visitor gets.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Contains'),
  inputs: [
    // Empty matched text merely selects the else branch.
    'text' => new AdapterInput(
      label: new TranslatableMarkup('Text'),
      schema: ['type' => 'string'],
      required: TRUE,
      toleratesEmpty: TRUE,
      // The searched text can also be a URL: does the link start with
      // `mailto:`, does it end with `.pdf`? Next to that, list what a plain
      // text input offers by default.
      // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
      candidateSchemas: [
        ['type' => 'string'],
        ['type' => 'integer'],
        ['type' => 'number'],
        ['type' => 'string', 'format' => 'email'],
        ['type' => 'string', 'format' => 'uri-reference'],
      ],
    ),
    'needle' => new AdapterInput(
      label: new TranslatableMarkup('Needle'),
      schema: ['type' => 'string'],
      required: TRUE,
      toleratesEmpty: TRUE,
    ),
    // The match position is a setting: no field is offered for it.
    'position' => new AdapterInput(
      label: new TranslatableMarkup('Position'),
      enumLabels: [
        'contains' => new TranslatableMarkup('Contains'),
        'starts_with' => new TranslatableMarkup('Starts with'),
        'ends_with' => new TranslatableMarkup('Ends with'),
      ],
      default: 'contains',
      schema: ['type' => 'string', 'enum' => ['contains', 'starts_with', 'ends_with']],
      toleratesEmpty: TRUE,
      setting: TRUE,
    ),
    'negate' => new AdapterInput(
      label: new TranslatableMarkup('Negate'),
      default: FALSE,
      schema: ['type' => 'boolean'],
      toleratesEmpty: TRUE,
    ),
    // Only the selected branch is evaluated. Its text is read by visitors,
    // unlike the searched text.
    'then' => new AdapterInput(
      label: new TranslatableMarkup('Then'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    // Without an else branch, non-matching text yields an empty output.
    'else' => new AdapterInput(
      label: new TranslatableMarkup('Else'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  // The condition row of the editor shows it with these operators.
  condition: new AdapterCondition(
    operand: 'needle',
    operators: [
      'contains' => new ConditionOperator(
        label: new TranslatableMarkup('contains'),
        settings: ['negate' => FALSE, 'position' => 'contains'],
        fieldKinds: ['text', 'link', 'list'],
      ),
      'not_contains' => new ConditionOperator(
        label: new TranslatableMarkup('does not contain'),
        settings: ['negate' => TRUE, 'position' => 'contains'],
        fieldKinds: ['text', 'link', 'list'],
      ),
      'starts_with' => new ConditionOperator(
        label: new TranslatableMarkup('starts with'),
        settings: ['negate' => FALSE, 'position' => 'starts_with'],
        fieldKinds: ['text', 'link', 'list'],
      ),
      'not_starts_with' => new ConditionOperator(
        label: new TranslatableMarkup('does not start with'),
        settings: ['negate' => TRUE, 'position' => 'starts_with'],
        fieldKinds: [],
      ),
      'ends_with' => new ConditionOperator(
        label: new TranslatableMarkup('ends with'),
        settings: ['negate' => FALSE, 'position' => 'ends_with'],
        fieldKinds: ['text', 'link', 'list'],
      ),
      'not_ends_with' => new ConditionOperator(
        label: new TranslatableMarkup('does not end with'),
        settings: ['negate' => TRUE, 'position' => 'ends_with'],
        fieldKinds: [],
      ),
    ],
    weight: -30,
  ),
)]
final class ContainsAdapter extends AdapterBase {

  public const string PLUGIN_ID = 'contains';

  public function adapt(array $inputs): EvaluationResult {
    $text = (string) ($inputs['text'] ?? '');
    $needle = (string) ($inputs['needle'] ?? '');
    $matches = match ($inputs['position'] ?? 'contains') {
      'starts_with' => \str_starts_with($text, $needle),
      'ends_with' => \str_ends_with($text, $needle),
      default => \str_contains($text, $needle),
    };
    if ($inputs['negate'] ?? NULL) {
      $matches = !$matches;
    }
    return new EvaluationResult($matches ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL));
  }

}
