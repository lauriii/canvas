<?php

declare(strict_types=1);

namespace Drupal\canvas_vite\Hook;

use Drupal\Core\Hook\Attribute\Hook;
use Drupal\Core\Hook\Order\OrderBefore;

/**
 * Uses Vite's development server for the Canvas UI library.
 */
final class LibraryHooks {

  /**
   * Implements hook_library_info_alter().
   */
  #[Hook('library_info_alter', order: new OrderBefore(['canvas']))]
  public static function libraryInfoAlter(array &$libraries, string $extension): void {
    if ($extension !== 'canvas' || !isset($libraries['canvas-ui'])) {
      return;
    }

    // Replace the built UI before Canvas resolves its manifest entries.
    unset($libraries['canvas-ui']['assetManifest']);

    $base = [
      'attributes' => ['type' => 'module'],
      // Disable preprocessing so edits can load without clearing caches.
      'preprocess' => FALSE,
    ];
    $vite_server_origin = \getenv('VITE_SERVER_ORIGIN');
    $vite_server_origin = $vite_server_origin === FALSE ? 'http://localhost:5173' : $vite_server_origin;

    $libraries['canvas-ui']['drupalSettings']['canvas_vite'] = [
      'serverOrigin' => $vite_server_origin,
    ];

    // Serve the source from Drupal so the preview iframe's import map can
    // resolve its bare imports.
    $libraries['canvas-ui']['codeEditorPreviewPath'] = 'ui/lib/code-editor-preview.js';

    // @see https://vitejs.dev/guide/backend-integration.html
    $libraries['canvas-ui']['js'] = [
      'modules/canvas_vite/window.js' => $base,
      $vite_server_origin . '/@vite/client' => ['type' => 'external'] + $base,
      $vite_server_origin . '/src/main.tsx' => ['type' => 'external'] + $base,
    ];
    $libraries['canvas-ui']['css'] = [];
  }

}
