<?php

declare(strict_types=1);

namespace Drupal\canvas_ai;

/**
 * Holds the current page layout the client sent with the request.
 *
 * The Canvas AI controllers set it from every request, and the agents' tools
 * read it while the agent runs in that request. The layout is not kept between
 * requests: two tabs of the same user cannot overwrite each other's layout,
 * and a request without a layout cannot read the layout of an earlier request.
 *
 * @see \Drupal\canvas_ai\Controller\CanvasBuilder::render()
 * @see \Drupal\canvas_ai_legacy\Controller\CanvasAiLegacyBuilder::render()
 *
 * @internal
 */
final class CanvasAiCurrentLayout {

  /**
   * The current layout, JSON-encoded, or an empty string when there is none.
   */
  private string $layout = '';

  /**
   * Sets the current layout for the request.
   *
   * @param string $layout
   *   The layout the client sent, JSON-encoded, or an empty string when the
   *   request has none.
   */
  public function setCurrentLayout(string $layout): void {
    $this->layout = $layout;
  }

  /**
   * Gets the current layout for the request.
   *
   * @return string
   *   The layout the client sent, JSON-encoded, or an empty string when the
   *   request has none.
   */
  public function getCurrentLayout(): string {
    return $this->layout;
  }

}
