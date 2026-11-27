<?php

declare(strict_types=1);

namespace Drupal\canvas\EventSubscriber;

use Drupal\canvas\Style\ComponentStyles;
use Drupal\Core\Config\ConfigCrudEvent;
use Drupal\Core\Config\ConfigEvents;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

/**
 * Rebuilds style definitions when the experimental styles setting changes.
 *
 * Style libraries join core's definitions only while styles are on.
 *
 * @see \Drupal\canvas\Hook\StyleHooks::styleAlter()
 */
final class StyleSettingsSubscriber implements EventSubscriberInterface {

  /**
   * {@inheritdoc}
   */
  public static function getSubscribedEvents(): array {
    return [ConfigEvents::SAVE => 'onConfigSave'];
  }

  public function onConfigSave(ConfigCrudEvent $event): void {
    if ($event->getConfig()->getName() === 'canvas.settings' && $event->isChanged('experimental.styles')) {
      \Drupal::service(ComponentStyles::class)->clearCachedDefinitions();
    }
  }

}
