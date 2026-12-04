<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Cache\CacheableMetadata;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\file\FileInterface;
use Drupal\image\Entity\ImageStyle;
use Drupal\image\ImageStyleInterface;

/**
 * Applies an image style to an image.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Apply image style'),
  inputs: [
    'image' => new AdapterInput(
      label: new TranslatableMarkup('Image'),
      schema: [
        'type' => 'object',
        // @todo Make `width` and `height` required?
        'required' => ['src'],
        'properties' => [
          'src' => [
            'title' => 'Original image stream wrapper URI',
            '$ref' => 'json-schema-definitions://canvas.module/stream-wrapper-image-uri',
          ],
          'width' => [
            'title' => 'Original image width',
            'type' => 'integer',
          ],
          'height' => [
            'title' => 'Original image height',
            'type' => 'integer',
          ],
          'alt' => [
            'title' => 'Original image alternative text',
            'type' => 'string',
          ],
        ],
      ],
      required: TRUE,
    ),
    'imageStyle' => new AdapterInput(
      label: new TranslatableMarkup('Image style'),
      schema: ['type' => 'string', '$ref' => 'json-schema-definitions://canvas.module/config-entity-id'],
    ),
  ],
  output: ['type' => 'object', '$ref' => JsonSchemaObjectRef::Image->value],
)]
final class ImageAndStyleAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use EntityTypeManagerDependentAdapterTrait;

  public const string PLUGIN_ID = 'image_apply_style';

  public function adapt(array $inputs): EvaluationResult {
    // Without an image there is nothing to adapt.
    if (!\is_array($inputs['image'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    /** @var array{src:string, alt: string, width:integer, height:integer} $input_image */
    $input_image = $inputs['image'];
    // The `imageStyle` input is optional: without it, the plain URL.
    $image_style_id = $inputs['imageStyle'] ?? '';
    \assert(\is_string($image_style_id));
    $adaptation_cacheability = new CacheableMetadata();

    $files = $this->entityTypeManager
      ->getStorage('file')
      ->loadByProperties(['filename' => urldecode(basename($input_image['src']))]);
    $image = reset($files);
    if (!$image instanceof FileInterface) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter does not refer to an existing image file.', 'image', self::PLUGIN_ID), self::PLUGIN_ID, 'image');
    }
    $adaptation_cacheability->addCacheableDependency($image);

    $image_style = ImageStyle::load($image_style_id);
    // No derivative image can be generated for a file whose extension the image
    // toolkit does not support (for example SVG): fall back to the original.
    // @see \Drupal\image\Entity\ImageStyle::supportsUri()
    if ($image_style instanceof ImageStyleInterface && $image_style->supportsUri((string) $image->getFileUri())) {
      $src = $image_style->buildUrl((string) $image->getFileUri());
      $dimensions = ['width' => $input_image['width'], 'height' => $input_image['height']];
      $image_style->transformDimensions($dimensions, $input_image['src']);
      ['width' => $width, 'height' => $height] = $dimensions;
    }
    else {
      $src = $image->createFileUrl(FALSE);
      // An absolute URL was generated, so a different one must be generated per
      // site served by this Drupal instance.
      // @see \Drupal\Core\Cache\Context\SiteCacheContext
      $adaptation_cacheability->addCacheContexts(['url.site']);
      $height = $input_image['height'];
      $width = $input_image['width'];
    }

    return new EvaluationResult(
      [
        'src' => $src,
        'alt' => $input_image['alt'],
        'width' => $width,
        'height' => $height,
      ],
      $adaptation_cacheability,
    );
  }

}
