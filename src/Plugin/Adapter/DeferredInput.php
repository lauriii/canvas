<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

/**
 * Stands for the value of a branch input that is not evaluated yet.
 *
 * An adapter receives this placeholder for each of its branch inputs. When
 * ::adapt() outputs it, the input it stands for is evaluated, and that value
 * is the output. The inputs of the branches that are not selected are never
 * evaluated.
 *
 * An adapter must not read the value of a branch input. This placeholder is
 * `\Stringable` only because it is passed on as an evaluation result, which
 * accepts no other object: reading it as text fails.
 *
 * An adapter neither creates this nor names its class: it returns the value
 * of a branch input as it is, or not at all. That is all the adapter API
 * says about it.
 *
 * @see \Drupal\canvas\Plugin\Adapter\AdapterInput::$branch
 * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
 *
 * @internal
 */
final class DeferredInput implements \Stringable {

  public function __construct(
    public readonly string $inputName,
  ) {}

  /**
   * {@inheritdoc}
   *
   * @throws \LogicException
   *   Always: the value is not known to the adapter.
   */
  public function __toString(): string {
    throw new \LogicException(\sprintf('The `%s` input is a branch input: its value is not evaluated until the adapter outputs it.', $this->inputName));
  }

}
