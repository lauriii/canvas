<?php

declare(strict_types=1);

namespace Drupal\canvas\Block;

use Drupal\block_content\Plugin\Block\BlockContentBlock;

/**
 * Replaces the block plugin class for a content block placed as a block.
 *
 * @see \Drupal\canvas\Block\BuildsContentBlockImmediatelyTrait
 * @see \Drupal\canvas\Hook\ContentTemplateHooks::blockAlter()
 *
 * @todo When Drupal core includes https://www.drupal.org/i/3638853: remove this.
 *
 * @drupalOptionalDependency block_content
 *
 * @internal
 */
final class ContentTemplateAwareBlockContentBlock extends BlockContentBlock {

  use BuildsContentBlockImmediatelyTrait;

}
