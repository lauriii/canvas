<?php

declare(strict_types=1);

namespace Drupal\canvas_showcase\Controller;

use Drupal\canvas\Entity\ContentTemplate;
use Drupal\Core\Controller\ControllerBase;
use Drupal\node\Entity\NodeType;

/**
 * Lists the showcase verticals: their pages and their template editor link.
 */
final class ShowcaseController extends ControllerBase {

  public function index(): array {
    $cards = '';
    foreach (\glob(\dirname(__DIR__, 2) . '/specs/*.php') ?: [] as $file) {
      $bundle = \basename($file, '.php');
      $type = NodeType::load($bundle);
      $template = ContentTemplate::load("node.$bundle.full");
      $nodes = $this->entityTypeManager()->getStorage('node')->loadByProperties(['type' => $bundle, 'status' => 1]);
      if (!$type || !$template || !$nodes) {
        continue;
      }
      $transforms = \substr_count((string) \json_encode($this->config("canvas.content_template.node.$bundle.full")->get('component_tree')), '"sourceType":"adapter:');
      $items = '';
      foreach ($nodes as $node) {
        $items .= \sprintf('<li><a href="%s">%s</a></li>', $node->toUrl()->toString(), \htmlspecialchars((string) $node->label()));
      }
      $cards .= \sprintf(
        '<section class="sc-panel"><h2 class="sc-panel__heading">%s · %d transforms</h2><ul class="sc-index__list">%s</ul><p><a class="sc-button sc-button--secondary" href="/canvas/template/node/%s/full/%d">Open the template in the editor</a></p></section>',
        \htmlspecialchars((string) $type->label()), $transforms, $items, $bundle, \reset($nodes)->id(),
      );
    }
    return [
      '#type' => 'inline_template',
      '#template' => '<header class="sc-hero sc-hero--ink"><div class="sc-hero__inner"><div class="sc-hero__text"><p class="sc-hero__eyebrow">Canvas</p><h1 class="sc-hero__heading">Transform showcase</h1><p class="sc-hero__lede">Content templates built from one generic component kit. The components know nothing about the content model: transforms bridge fields to props.</p></div></div></header><div class="sc-index">{{ cards|raw }}</div>',
      '#context' => ['cards' => $cards],
      '#attached' => ['library' => ['canvas_showcase/base']],
      '#cache' => ['tags' => ['node_list', 'config:canvas.content_template_list'], 'contexts' => ['user.permissions']],
    ];
  }

}
