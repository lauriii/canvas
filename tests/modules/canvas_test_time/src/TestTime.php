<?php

declare(strict_types=1);

namespace Drupal\canvas_test_time;

use Drupal\Component\Datetime\Time;
use Drupal\Core\Site\Settings;

/**
 * Moves the current time by the `canvas_test_time_offset` setting, in seconds.
 *
 * A setting, not state: reading state from its cache can need the time
 * service.
 *
 * Only Drupal's time service moves. PHP's clock and the `REQUEST_TIME` of the
 * request do not.
 */
final class TestTime extends Time {

  /**
   * The number of seconds to move the time by.
   */
  private function getOffset(): int {
    return (int) Settings::get('canvas_test_time_offset', 0);
  }

  /**
   * {@inheritdoc}
   */
  public function getRequestTime() {
    return parent::getRequestTime() + $this->getOffset();
  }

  /**
   * {@inheritdoc}
   */
  public function getRequestMicroTime() {
    return parent::getRequestMicroTime() + $this->getOffset();
  }

  /**
   * {@inheritdoc}
   */
  public function getCurrentTime() {
    return parent::getCurrentTime() + $this->getOffset();
  }

  /**
   * {@inheritdoc}
   */
  public function getCurrentMicroTime() {
    return parent::getCurrentMicroTime() + $this->getOffset();
  }

}
