<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Adapter;

use Drupal\canvas\Exception\AdapterInputException;
use Drupal\canvas\JsonSchemaInterpreter\JsonSchemaObjectRef;
use Drupal\canvas\PropExpressions\StructuredData\EvaluationResult;
use Drupal\Core\Plugin\ContainerFactoryPluginInterface;
use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\file\FileInterface;

/**
 * Makes the relative URL of an image absolute.
 *
 * @internal
 *   A plugin: its ID, input names and setting values are stored API, its
 *   class is not. See "The adapter API" in docs/prop-adapters.md.
 */
#[Adapter(
  id: self::PLUGIN_ID,
  label: new TranslatableMarkup('Make relative image URL absolute'),
  inputs: [
    'image' => new AdapterInput(
      label: new TranslatableMarkup('Image'),
      schema: ['type' => 'object', '$ref' => JsonSchemaObjectRef::Image->value],
      required: TRUE,
    ),
  ],
  output: ['type' => 'object', '$ref' => JsonSchemaObjectRef::Image->value],
)]
final class ImageAdapter extends AdapterBase implements ContainerFactoryPluginInterface {

  use EntityTypeManagerDependentAdapterTrait;

  public const string PLUGIN_ID = 'image_url_rel_to_abs';

  public function adapt(array $inputs): EvaluationResult {
    // Without an image there is nothing to adapt.
    if (!\is_array($inputs['image'] ?? NULL)) {
      return new EvaluationResult(NULL);
    }
    /** @var array{src: string, alt: string, width:integer, height:integer} $input_image */
    $input_image = $inputs['image'];
    $files = $this->entityTypeManager
      ->getStorage('file')
      ->loadByProperties(['filename' => urldecode(basename($input_image['src']))]);
    $image = reset($files);
    if (!$image instanceof FileInterface) {
      throw new AdapterInputException(\sprintf('The `%s` input of the `%s` adapter does not refer to an existing image file.', 'image', self::PLUGIN_ID), self::PLUGIN_ID, 'image');
    }

    return new EvaluationResult(
      [
        'src' => $image->createFileUrl(FALSE),
        'alt' => $input_image['alt'],
        'width' => $input_image['width'],
        'height' => $input_image['height'],
      ],
      $image,
    );
  }

}
