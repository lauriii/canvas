<?php

declare(strict_types=1);

namespace Drupal\canvas_test_adapters_alter\Hook;

use Drupal\canvas\Plugin\Adapter\AdapterInput;
use Drupal\canvas_test_adapters_alter\TruncateAtCharacterAdapter;
use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\StringTranslation\TranslatableMarkup;

/**
 * Alters the adapters of another module, as canvas.api.php shows.
 *
 * @see hook_canvas_adapter_manager_info_alter()
 * @see \Drupal\Tests\canvas\Kernel\ShapeMatcher\AdapterCatalogTest::testAlter()
 */
final class CanvasTestAdaptersAlterHooks {

  /**
   * Implements hook_canvas_adapter_manager_info_alter().
   *
   * @param array<string, array<string, mixed>> $definitions
   *   The adapter definitions, keyed by adapter ID.
   */
  #[Hook('canvas_adapter_manager_info_alter')]
  public function adapterManagerInfoAlter(array &$definitions): void {
    // Relabel an adapter and one of its inputs. A declaration is immutable:
    // the input is declared anew, with everything else that it declared.
    $definitions['truncate']['label'] = new TranslatableMarkup('Trim text');
    $length = $definitions['truncate']['inputs']['length'];
    \assert($length instanceof AdapterInput);
    $definitions['truncate']['inputs']['length'] = new AdapterInput(...[
      ...\get_object_vars($length),
      'label' => new TranslatableMarkup('Characters'),
    ]);

    // Swap the class, for one that adapts the same declarations.
    $definitions['truncate']['class'] = TruncateAtCharacterAdapter::class;

    // Remove an adapter that the site does not use.
    unset($definitions['text_length']);
  }

}
