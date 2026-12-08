<?php

declare(strict_types=1);

namespace Drupal\canvas\Extension;

/**
 * The Canvas UI modes an extension can appear in.
 *
 * Edit is for making and updating pages and content. Build is for changing
 * the parts that pages share: code components, templates, patterns and the
 * brand kit. The modes are a UX layer: they decide where the UI lists an
 * extension, not who may use it. Use the extension's permissions for that.
 *
 * @see \Drupal\canvas\Extension\CanvasExtensionInterface::getModes()
 */
enum CanvasExtensionModeEnum: string {
  case Edit = 'edit';
  case Build = 'build';

  /**
   * Returns the modes an extension of a type appears in by default.
   *
   * Code editor extensions help change shared parts, so they appear in Build.
   * All others appear in Edit.
   */
  public static function defaultsForType(CanvasExtensionTypeEnum $type): array {
    return match ($type) {
      CanvasExtensionTypeEnum::CodeEditor => [self::Build],
      CanvasExtensionTypeEnum::Canvas, CanvasExtensionTypeEnum::Page => [self::Edit],
    };
  }

}
