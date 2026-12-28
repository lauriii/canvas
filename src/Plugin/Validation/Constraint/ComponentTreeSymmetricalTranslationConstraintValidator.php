<?php

declare(strict_types=1);

namespace Drupal\canvas\Plugin\Validation\Constraint;

use Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer;
use Drupal\canvas\Plugin\DataType\ComponentInputs;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItem;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\content_translation\ContentTranslationManagerInterface;
use Drupal\content_translation\FieldTranslationSynchronizerInterface;
use Drupal\Core\DependencyInjection\ContainerInjectionInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityTypeBundleInfoInterface;
use Drupal\Core\Url;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;

/**
 * Validates non-translatable component inputs match the default translation.
 *
 * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint
 */
final class ComponentTreeSymmetricalTranslationConstraintValidator extends ConstraintValidator implements ContainerInjectionInterface {

  public function __construct(
    private readonly FieldTranslationSynchronizerInterface $synchronizer,
    private readonly ContentTranslationManagerInterface $contentTranslationManager,
    private readonly EntityTypeBundleInfoInterface $entityTypeBundleInfo,
  ) {}

  /**
   * {@inheritdoc}
   */
  public static function create(ContainerInterface $container): self {
    return new static(
      $container->get(FieldTranslationSynchronizerInterface::class),
      $container->get(ContentTranslationManagerInterface::class),
      $container->get(EntityTypeBundleInfoInterface::class),
    );
  }

  /**
   * {@inheritdoc}
   */
  public function validate(mixed $value, Constraint $constraint): void {
    \assert($constraint instanceof ComponentTreeSymmetricalTranslationConstraint);

    if (!$value instanceof ContentEntityInterface) {
      return;
    }

    $translations = $value->getTranslationLanguages();
    if (\count($translations) < 2) {
      return;
    }

    $default_entity = $value->getUntranslated();
    $default_langcode = $default_entity->language()->getId();

    foreach ($default_entity->getFieldDefinitions() as $field_name => $field_definition) {
      if ($field_definition->getType() !== ComponentTreeItem::PLUGIN_ID) {
        continue;
      }
      if (!ComponentTreeFieldSymmetricalTranslationSynchronizer::isSymmetricallyTranslated($this->synchronizer, $field_definition)) {
        continue;
      }
      // The `translation_sync` setting of the field has no effect by itself:
      // core synchronizes field translations on save only for a bundle that
      // has Content Translation enabled, and symmetric synchronization runs
      // only when core's does. Without it, nothing keeps the translations'
      // component trees symmetric, so there is nothing to compare either.
      // This differs from core on purpose. Core's constraint for synchronized
      // fields validates nothing for such a bundle: there, synchronization is
      // a choice per field. In Canvas, a symmetric translation is required, so
      // an entity that cannot be synchronized must not validate.
      // @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraintValidator::validate()
      // @see \Drupal\content_translation\Hook\ContentTranslationHooks::entityPresave()
      // @see \Drupal\canvas\ContentTranslation\ComponentTreeFieldSymmetricalTranslationSynchronizer::synchronizeFields()
      if (!$this->contentTranslationManager->isEnabled($value->getEntityTypeId(), $value->bundle())) {
        $entity_type = $value->getEntityType();
        // An entity type without bundles has a single bundle with the entity
        // type's ID and label: naming it twice would only repeat its label.
        $violation = $entity_type->hasKey('bundle')
          ? $this->context->buildViolation($constraint->contentTranslationNotEnabledMessage)
            ->setParameter('%bundle', (string) ($this->entityTypeBundleInfo->getBundleInfo($value->getEntityTypeId())[$value->bundle()]['label'] ?? $value->bundle()))
          : $this->context->buildViolation($constraint->contentTranslationNotEnabledForEntityTypeMessage);
        $violation
          ->setParameter('%entity_type', (string) $entity_type->getLabel())
          ->setParameter(':url', Url::fromRoute('language.content_settings_page')->toString())
          ->addViolation();
        return;
      }

      $default_tree = $default_entity->get($field_name);
      \assert($default_tree instanceof ComponentTreeItemList);

      foreach ($translations as $langcode => $language) {
        if ($langcode === $default_langcode) {
          continue;
        }
        $target_tree = $value->getTranslation($langcode)->get($field_name);
        \assert($target_tree instanceof ComponentTreeItemList);

        foreach ($target_tree->componentTreeItemsIterator() as $target_item) {
          \assert($target_item instanceof ComponentTreeItem);
          $uuid = $target_item->getUuid();
          $default_item = $default_tree->getComponentTreeItemByUuid($uuid);
          if ($default_item === NULL) {
            // Structural mismatch (missing UUID in default) is a different
            // invariant, covered by other constraints.
            continue;
          }

          $default_inputs = $default_item->getInputs() ?? [];
          $target_inputs = $target_item->getInputs() ?? [];

          $inputs_data = $default_item->get('inputs');
          \assert($inputs_data instanceof ComponentInputs);
          $translatable_keys = \array_flip($inputs_data->getTranslatableInputKeys());
          $non_translatable_default = \array_diff_key($default_inputs, $translatable_keys);

          foreach ($non_translatable_default as $key => $expected_value) {
            $actual_value = $target_inputs[$key] ?? NULL;
            if ($actual_value !== $expected_value) {
              $this->context->addViolation($constraint->message, [
                '%key' => $key,
                '%uuid' => $uuid,
                '%langcode' => $langcode,
              ]);
            }
          }
        }
      }
    }
  }

}
