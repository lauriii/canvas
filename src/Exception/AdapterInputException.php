<?php

declare(strict_types=1);

namespace Drupal\canvas\Exception;

/**
 * Thrown when a transform cannot use how one of its inputs is configured.
 *
 * It says which transform failed and where it is in the tree of transforms
 * of a prop: its path lists, outermost first, each transform on the way to
 * the failing one and the input that leads to the next, e.g.
 * `fallback > value > format_date`. The failing input, when the error is
 * about one, completes the location: `fallback > value > format_date >
 * format`.
 *
 * An adapter throws it with its own plugin ID and the input. A transform
 * that holds the failing one prefixes the path with itself and the input
 * that holds it, while the exception passes through it.
 *
 * The message of a nested transform's error starts with the path to that
 * transform. ::getReason() is the message as it was thrown, for a caller that
 * shows the location by itself (the preview endpoint).
 *
 * @see \Drupal\canvas\PropSource\AdaptedPropSource::parse()
 * @see \Drupal\canvas\PropSource\AdaptedPropSource::evaluate()
 * @see \Drupal\canvas\Controller\ApiUiContentTemplateControllers::previewPropSource()
 *
 * @internal
 */
final class AdapterInputException extends \LogicException {

  /**
   * The path to the failing transform, outermost first.
   *
   * Adapter IDs and input names alternate. It ends with the ID of the
   * failing adapter.
   *
   * @var non-empty-list<string>
   */
  private array $path;

  /**
   * Constructs an AdapterInputException.
   *
   * @param string $reason
   *   What is wrong, e.g. "The `format` input of the `format_date` adapter
   *   does not accept its configured value: …".
   * @param string $adapterId
   *   The plugin ID of the failing adapter.
   * @param string|null $inputName
   *   The input of that adapter that the error is about, or NULL when it is
   *   about the adapter as a whole (e.g. a rule across its inputs).
   * @param \Throwable|null $previous
   *   The exception that caused it, if any.
   */
  public function __construct(
    private readonly string $reason,
    public readonly string $adapterId,
    public readonly ?string $inputName = NULL,
    ?\Throwable $previous = NULL,
  ) {
    $this->path = [$adapterId];
    parent::__construct($reason, 0, $previous);
  }

  /**
   * Records the transform that holds the failing one, in the input given.
   *
   * @param string $adapter_id
   *   The plugin ID of the adapter whose input holds the failing transform.
   * @param string $input_name
   *   That input.
   *
   * @return $this
   *
   * @internal
   *   Canvas records the path while the exception passes through the
   *   transforms that hold the failing one: an adapter throws the exception
   *   with its own plugin ID only.
   */
  public function prefixPath(string $adapter_id, string $input_name): static {
    $this->path = [$adapter_id, $input_name, ...$this->path];
    $this->message = \sprintf('%s: %s', \implode(' > ', $this->path), $this->reason);
    return $this;
  }

  /**
   * Gets the path to the failing transform, outermost first.
   *
   * @return non-empty-list<string>
   *   Adapter IDs and input names alternate, e.g.
   *   `['fallback', 'value', 'format_date']`.
   */
  public function getPath(): array {
    return $this->path;
  }

  /**
   * Gets the path to the failing input, or to the failing transform.
   *
   * @return non-empty-list<string>
   *   The path, followed by the failing input when the error is about one,
   *   e.g. `['fallback', 'value', 'format_date', 'format']`.
   */
  public function getLocation(): array {
    return $this->inputName === NULL ? $this->path : [...$this->path, $this->inputName];
  }

  /**
   * Gets the message as the failing adapter gave it, without the path.
   */
  public function getReason(): string {
    return $this->reason;
  }

  /**
   * Finds the error of a transform that caused an exception.
   *
   * @param \Throwable $e
   *   An exception, e.g. one thrown while rendering a component.
   *
   * @return self|null
   *   The exception itself or the first one of its previous exceptions that
   *   is the error of a transform, or NULL if none is.
   *
   * @internal
   *   For the error handling of Canvas.
   */
  public static function find(\Throwable $e): ?self {
    for ($current = $e; $current !== NULL; $current = $current->getPrevious()) {
      if ($current instanceof self) {
        return $current;
      }
    }
    return NULL;
  }

}
