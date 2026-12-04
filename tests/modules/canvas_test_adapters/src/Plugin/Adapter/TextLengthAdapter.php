<?php

declare(strict_types=1);

namespace Drupal\canvas_test_adapters\Plugin\Adapter;

use Drupal\canvas\Plugin\Adapter\Adapter;
use Drupal\canvas\Plugin\Adapter\AdapterBase;
use Drupal\canvas\Plugin\Adapter\AdapterCondition;
use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas\Plugin\Adapter\ConditionOperator;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Adapts text conditionally: if it is shorter or longer than a length.
 *
 * An adapter as another module would write it. Everything the editor needs
 * to show it is declared: the labels of its inputs and of the values of its
 * operator, and the operators that it adds to the condition row.
 */
#[Adapter(
  id: 'text_length',
  label: new TranslatableMarkup('Text length'),
  inputs: [
    'text' => new AdapterInput(
      label: new TranslatableMarkup('Text'),
      schema: ['type' => 'string'],
      required: TRUE,
      toleratesEmpty: TRUE,
    ),
    'comparison' => new AdapterInput(
      label: new TranslatableMarkup('Comparison'),
      schema: ['type' => 'string', 'enum' => ['shorter_than', 'longer_than']],
      enumLabels: [
        'shorter_than' => new TranslatableMarkup('Shorter than'),
        'longer_than' => new TranslatableMarkup('Longer than'),
      ],
      default: 'shorter_than',
      setting: TRUE,
    ),
    'length' => new AdapterInput(
      label: new TranslatableMarkup('Number of characters'),
      description: new TranslatableMarkup('Counted in characters, not bytes.'),
      schema: ['type' => 'integer', 'minimum' => 0],
      required: TRUE,
      toleratesEmpty: TRUE,
    ),
    'then' => new AdapterInput(
      label: new TranslatableMarkup('Then'),
      required: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
    'else' => new AdapterInput(
      label: new TranslatableMarkup('Else'),
      requiredWhenOutputRequired: TRUE,
      mirrorsOutput: TRUE,
      branch: TRUE,
      translatable: TRUE,
    ),
  ],
  condition: new AdapterCondition(
    operand: 'length',
    operators: [
      'shorter_than' => new ConditionOperator(
        label: new TranslatableMarkup('is shorter than'),
        settings: ['comparison' => 'shorter_than'],
        fieldKinds: ['text'],
      ),
      'longer_than' => new ConditionOperator(
        label: new TranslatableMarkup('is longer than'),
        settings: ['comparison' => 'longer_than'],
        fieldKinds: ['text'],
      ),
    ],
  ),
)]
final class TextLengthAdapter extends AdapterBase {

  public function adapt(array $inputs): EvaluationResult {
    $length = \mb_strlen((string) ($inputs['text'] ?? ''));
    $limit = $inputs['length'] ?? NULL;
    if (!\is_int($limit)) {
      return new EvaluationResult($inputs['else'] ?? NULL);
    }
    $matches = ($inputs['comparison'] ?? 'shorter_than') === 'longer_than' ? $length > $limit : $length < $limit;
    return new EvaluationResult($matches ? ($inputs['then'] ?? NULL) : ($inputs['else'] ?? NULL));
  }

}
