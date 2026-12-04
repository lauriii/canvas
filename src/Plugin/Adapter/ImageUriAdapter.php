<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\file\FileInterface;

/**
 * Extracts the URL of an image.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Extract image URL'),
  inputs: [
    'imageUri' => new AdapterInput(
      label: new TranslatableMarkup('Image URI'),
      schema: ['type' => 'string', '$ref' => 'json-schema-definitions://canvas.module/stream-wrapper-image-uri'],
      required: TRUE,
    ),
  ],
  output: ['type' => 'string', '$ref' => 'json-schema-definitions://canvas.module/image-uri'],
)]
final class ImageUriAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use EntityTypeManagerDependentAdapterTrait;

  public const string PLUGIN_ID = 'image_extract_url';

  public function adapt(array $inputs): EvaluationResult {
    // Without an image there is nothing to adapt.
    if (!\is_string($inputs['imageUri'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    $files = $this->entityTypeManager
      ->getStorage('file')
      ->loadByProperties(['filename' => urldecode(basename($inputs['imageUri']))]);
    $image = reset($files);
    if (!$image instanceof FileInterface) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter does not refer to an existing image file.', 'imageUri', self::PLUGIN_ID), self::PLUGIN_ID, 'imageUri');
    }

    return new EvaluationResult(
      $image->createFileUrl(FALSE),
      (new CacheableMetadata())
        ->addCacheableDependency($image)
        // An absolute URL was generated, so a different one must be generated
        // per site served by this Drupal instance.
        // @see \Drupal\Core\Cache\Context\SiteCacheContext
        ->addCacheContexts(['url.site']),
    );
  }

}
