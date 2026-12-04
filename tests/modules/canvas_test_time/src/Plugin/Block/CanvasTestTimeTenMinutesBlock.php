<?php

declare(strict_types=1);

namespace Drupal\canvas_test_time\Plugin\Block;

use Drupal\Core\Block\Attribute\Block;
use Drupal\Core\Block\BlockBase;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * A block whose output is accurate for ten minutes, without any transform.
 */
#[Block(
  id: "canvas_test_time_ten_minutes",
  admin_label: new TranslatableMarkup("Accurate for ten minutes"),
)]
final class CanvasTestTimeTenMinutesBlock extends BlockBase {

  /**
   * {@inheritdoc}
   */
  public function build(): array {
    return ['#markup' => $this->t('Accurate for ten minutes')];
  }

  /**
   * {@inheritdoc}
   */
  public function getCacheMaxAge(): int {
    return 600;
  }

}
