<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

/**
 * Declares that an adapter tests a value, for the condition row of the editor.
 *
 * The editor shows every adapter that declares this as one row: "If", the
 * field in the primary input, an operator, the operand, and the branches
 * `then` and `else` when the adapter has them. Its operators join the
 * operators of the other conditions in one list, which follows the kind of
 * the field. An operator that several adapters declare (Is set and If set
 * both store "is set") has the same key in each: the editor then stores the
 * first adapter, by weight, that is offered for the prop and that keeps what
 * the step holds.
 *
 * @code
 * #[Adapter(
 *   id: 'contains',
 *   ...
 *   condition: new AdapterCondition(
 *     operand: 'needle',
 *     operators: [
 *       'contains' => new ConditionOperator(label: new TranslatableMarkup('contains'), settings: ['negate' => FALSE, 'position' => 'contains'], fieldKinds: ['text', 'link', 'list']),
 *       ...
 *     ],
 *     weight: -30,
 *   ),
 * )]
 * @endcode
 *
 * @see \Drupal\canvas\Plugin\Adapter\Adapter::__construct()
 * @see ui/src/components/form/components/drupal/adapters/model/condition.ts
 *
 * @internal
 */
final class AdapterCondition {

  /**
   * @param array<string, \Drupal\canvas\Plugin\Adapter\ConditionOperator> $operators
   *   The operators, keyed by an ID that the editor uses to tell them apart,
   *   in the order of the operator list. The operators that decide the
   *   operand (see ConditionOperator::$operandValue) are listed before all
   *   others, as they are the more specific ones.
   * @param string|null $operand
   *   The input that holds what the field is compared with (the `comparison`
   *   of Equals, the `needle` of Contains), if any. The editor names it
   *   "Value", and offers a typed value for it first.
   * @param int $weight
   *   The order of the conditions: a new condition is the first one, by
   *   weight, that is offered for the prop. A lighter condition is also
   *   stored first for an operator that several declare.
   */
  public function __construct(
    public readonly array $operators,
    public readonly ?string $operand = NULL,
    public readonly int $weight = 0,
  ) {}

}
