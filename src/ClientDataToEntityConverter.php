<?php

declare(strict_types=1);

namespace Drupal\canvas;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\ContentTranslation\SymmetricalTranslationSynchronizationTrait;
use Drupal\canvas\Controller\ClientServerConversionTrait;
use Drupal\canvas\Controller\EntityFormTrait;
use Drupal\canvas\Entity\EntityConstraintViolationList;
use Drupal\canvas\Exception\ConstraintViolationException;
use Drupal\canvas\Form\ClientFormSubmissionHelper;
use Drupal\canvas\Plugin\Field\FieldType\ComponentTreeItemList;
use Drupal\canvas\Storage\ComponentTreeLoader;
use Drupal\Component\Datetime\TimeInterface;
use Drupal\Component\Render\PlainTextOutput;
use Drupal\Component\Utility\Crypt;
use Drupal\Component\Utility\NestedArray;
use Drupal\content_translation\FieldTranslationSynchronizerInterface;
use Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraint;
use Drupal\Core\Access\AccessException;
use Drupal\Core\Access\CsrfTokenGenerator;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Entity\EntityChangedInterface;
use Drupal\Core\Entity\EntityFormInterface;
use Drupal\Core\Entity\EntityTypeManagerInterface;
use Drupal\Core\Entity\FieldableEntityInterface;
use Drupal\Core\Entity\Plugin\Validation\Constraint\EntityUntranslatableFieldsConstraint;
use Drupal\Core\Field\FieldItemListInterface;
use Drupal\Core\Form\FormBuilderInterface;
use Drupal\Core\Form\FormCacheInterface;
use Drupal\Core\Form\FormState;
use Drupal\Core\Form\FormStateInterface;
use Drupal\Core\Render\Element;
use Drupal\file\Plugin\Field\FieldType\FileItem;
use GuzzleHttp\Psr7\Query;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Validator\ConstraintViolation;

class ClientDataToEntityConverter {

  use ClientServerConversionTrait;
  use EntityFormTrait;
  use SymmetricalTranslationSynchronizationTrait;

  /**
   * Entity constraints ignored when collecting errors for a staged draft.
   *
   * Staged drafts in a workspace are non-default revisions. Core validation
   * still compares them against their loaded revision. This causes inaccurate
   * form violations that block publishing:
   * - ContentTranslationSynchronizedFieldsConstraint: flags structural changes
   *   to synchronized component-tree properties on draft revisions.
   * - EntityUntranslatableFieldsConstraint: flags changes to non-translatable
   *   fields on translatable entities.
   *
   * Component-tree structural edits are allowed on drafts. Cross-translation
   * input symmetry is handled by ComponentTreeSymmetricalTranslationConstraint,
   * but changes such as ones to page templates trigger unwanted validation from
   * EntityUntranslatableFieldsConstraint.
   *
   * @see ::applyEntityFormFields()
   * @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraintValidator::validate()
   * @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraintValidator::hasSynchronizedPropertyChanges()
   * @see \Drupal\Core\Entity\Plugin\Validation\Constraint\EntityUntranslatableFieldsConstraintValidator::validate()
   * @see \Drupal\canvas\Plugin\Validation\Constraint\ComponentTreeSymmetricalTranslationConstraint
   * @see \Drupal\canvas\Health\Doctor::WRITE_PATH_ONLY_CONSTRAINTS
   */
  private const array DRAFT_REVISION_CONSTRAINTS = [
    ContentTranslationSynchronizedFieldsConstraint::class,
    EntityUntranslatableFieldsConstraint::class,
  ];

  public function __construct(
    private readonly EntityTypeManagerInterface $entityTypeManager,
    #[Autowire(service: FormBuilderInterface::class)]
    private readonly FormBuilderInterface & FormCacheInterface $formBuilder,
    private readonly CsrfTokenGenerator $csrfTokenGenerator,
    private readonly ComponentTreeLoader $componentTreeLoader,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly TimeInterface $time,
    // The synchronizer belongs to content_translation, an optional dependency,
    // so it is NULL when that module is not installed.
    // @see \Drupal\canvas\CanvasServiceProvider
    private readonly ?FieldTranslationSynchronizerInterface $translationSynchronizer = NULL,
  ) {}

  /**
   * Applies client data onto the given entity, for auto-save — NOT for saving.
   *
   * When the entity has multiple translations, non-translatable component
   * inputs are synchronized in place across its translations (see below). The
   * converted entity must therefore NOT be saved via ::save():
   * content_translation's presave hook would synchronize a second time, and
   * FieldTranslationSynchronizer::synchronizeItems() is not idempotent after a
   * structural (insert/reorder) edit — the second pass re-maps the already-
   * synchronized translations and corrupts their inputs. Auto-saving is safe:
   * the auto-save entry only captures the edited translation, so the in-place
   * synchronization of sibling translations is never persisted.
   *
   * @see \Drupal\canvas\Controller\ApiAutoSaveController::getConflictAwareContentEntityViolations()
   *
   * @todo remove the validate flag in https://www.drupal.org/i/3505018.
   */
  public function convert(array $client_data, FieldableEntityInterface $entity, bool $validate = TRUE): void {
    $expected_keys = ['layout', 'model', 'entity_form_fields'];
    if (!empty(array_diff_key($client_data, array_flip($expected_keys)))) {
      throw new \LogicException();
    }
    ['layout' => $layout, 'model' => $model, 'entity_form_fields' => $entity_form_fields] = $client_data;

    $item_list = $this->componentTreeLoader->load($entity);
    try {
      \assert(count(array_intersect(['nodeType', 'id', 'name', 'components'], \array_keys($layout))) === 4);
      \assert($layout['nodeType'] === 'region');
      \assert($layout['id'] === 'content');
      \assert(\is_array($layout['components']));
      // Storage loads every column, so core's synchronized-fields validator
      // reads `parent_uuid` and `slot` from each item of the stored revision;
      // the client omits them for root items.
      // @see \Drupal\content_translation\Plugin\Validation\Constraint\ContentTranslationSynchronizedFieldsConstraintValidator::hasSynchronizedPropertyChanges()
      $items = self::convertClientToServer($layout['components'], $model, $entity, $validate);
      $item_list->setValue(\array_map(static fn (array $item): array => $item + ['parent_uuid' => NULL, 'slot' => NULL], $items));
    }
    catch (ConstraintViolationException $e) {
      // @todo Remove iterator_to_array() after https://www.drupal.org/project/drupal/issues/3497677
      throw new ConstraintViolationException(new EntityConstraintViolationList($entity, iterator_to_array($e->getConstraintViolationList())));
    }

    // The current user may not have access any other fields on the entity or
    // this function may have been called to only update the layout. This also
    // converges the translations before either validation below runs.
    $form_validation = $this->applyEntityFormFields($entity, $entity_form_fields, $validate);

    // Validate the updated entity:
    // - at minimum the component tree field has been updated based on `layout`
    //   and `model`
    // - perhaps also other fields, if `entity_form_fields` was not empty
    // Validate inside the staging workspace, where core's
    // EntityWorkspaceConflict lock on the draft passes.
    $this->autoSaveManager->executeInStagingWorkspace(function () use ($entity, $form_validation, $validate, $item_list): void {
      $updated_entity_violations = $entity->validate();
      $updated_entity_violations->addAll($form_validation);
      // Validation happens using the server-side representation, but the
      // error message should use the client-side representation received in
      // the request body.
      // @see ::convertClientToServer()
      if ($updated_entity_violations->count() && $validate) {
        $field_name = $item_list->getFieldDefinition()->getName();
        // @todo Remove iterator_to_array() after https://www.drupal.org/project/drupal/issues/3497677
        throw (new ConstraintViolationException(new EntityConstraintViolationList($entity, iterator_to_array($updated_entity_violations))))->renamePropertyPaths([
          "$field_name.0.tree[" . ComponentTreeItemList::ROOT_UUID . "]" => 'layout.children',
          "$field_name.0.tree" => 'layout',
          "$field_name.0.inputs" => 'model',
        ]);
      }
    });
  }

  /**
   * Converges translations, then applies submitted entity form fields.
   *
   * Unlike ::convert(), this does not touch a Canvas field, so it also works
   * for templated entities, whose slot fields the caller writes. Call it after
   * writing the component tree(s): it first converges them across the
   * translations, as ::convert() does. As with ::convert(), the entity must
   * then only be auto-saved, NOT saved via ::save().
   *
   * @param \Drupal\Core\Entity\FieldableEntityInterface $entity
   *   The entity to update.
   * @param array<string, mixed> $entity_form_fields
   *   The submitted entity form field values.
   * @param bool $validate
   *   Whether validation errors should surface (vs. be recorded on auto-save).
   *
   * @return \Drupal\canvas\Entity\EntityConstraintViolationList
   *   The form-field constraint violations, if any.
   */
  public function applyEntityFormFields(FieldableEntityInterface $entity, array $entity_form_fields, bool $validate = TRUE): EntityConstraintViolationList {
    // Converge stale sibling translations' non-translatable component inputs
    // before any validation runs, mirroring what content_translation's presave
    // hook does on save. Otherwise
    // ComponentTreeSymmetricalTranslationConstraint records a violation —
    // persisted via AutoSaveManager::saveEntityFormViolations() and re-attached
    // at publish — for a transient state the save path converges anyway.
    // @see \Drupal\canvas\Controller\ApiAutoSaveController::getConflictAwareContentEntityViolations()
    // @see \Drupal\canvas\ContentTranslation\SymmetricalTranslationSynchronizationTrait
    self::synchronizeTranslations($this->translationSynchronizer, $entity);

    // Apply the form fields inside the staging workspace, where core's
    // EntityWorkspaceConflict lock on the draft passes.
    return $this->autoSaveManager->executeInStagingWorkspace(function () use ($entity, $entity_form_fields, $validate): EntityConstraintViolationList {
      $form_validation = new EntityConstraintViolationList($entity);
      if (\count($entity_form_fields) > 0) {
        try {
          $this->setEntityFields($entity, $entity_form_fields);
          $this->autoSaveManager->saveEntityFormViolations($entity);
        }
        catch (ConstraintViolationException $e) {
          if (!$validate) {
            // @todo Remove this in https://drupal.org/i/3505018
            $this->autoSaveManager->saveEntityFormViolations($entity, $e->getConstraintViolationList());
          }
          $form_validation->addAll($e->getConstraintViolationList());
        }
      }
      return $form_validation;
    });
  }

  /**
   * Checks whether the given field should be PATCHed.
   *
   * @param \Drupal\Core\Field\FieldItemListInterface $original_field
   *   The original (stored) value for the field.
   * @param \Drupal\Core\Field\FieldItemListInterface $received_field
   *   The received value for the field.
   *
   * @return bool
   *   Whether the field should be PATCHed or not.
   *
   * @throws \Drupal\Core\Access\AccessException
   *   Thrown when the user sending the request is not allowed to update the
   *   field. Only thrown when the user could not abuse this information to
   *   determine the stored value.
   *
   * @see \Drupal\jsonapi\Controller\EntityResource::checkPatchFieldAccess
   */
  private static function checkPatchFieldAccess(FieldItemListInterface $original_field, FieldItemListInterface $received_field): bool {
    // If the user is allowed to edit the field, it is always safe to set the
    // received value. We may be setting an unchanged value, but that is ok.
    $field_edit_access = $original_field->access('edit', NULL, TRUE);
    if ($field_edit_access->isAllowed()) {
      return TRUE;
    }

    // The user might not have access to edit the field, but still needs to
    // submit the current field value as part of the PATCH request. For
    // example, the entity keys required by denormalizers. Therefore, if the
    // received value equals the stored value, return FALSE without throwing an
    // exception. But only for fields that the user has access to view, because
    // the user has no legitimate way of knowing the current value of fields
    // that they are not allowed to view, and we must not make the presence or
    // absence of a 403 response a way to find that out.
    if ($original_field->access('view') && $original_field->equals($received_field)) {
      return FALSE;
    }

    // It's helpful and safe to let the user know when they are not allowed to
    // update a field.
    $field_name = $received_field->getName();
    throw new AccessException("The current user is not allowed to update the field '$field_name'.");
  }

  /**
   * Sets the value of a form's `changed` element, wherever it is nested.
   *
   * @param array<int|string, mixed> $form
   *   A processed form, or a render array nested in it.
   */
  private static function setChangedElementValue(array &$form, string $value): void {
    if (($form['#parents'] ?? NULL) === ['changed'] && !empty($form['#input'])) {
      $form['#value'] = $value;
      return;
    }
    foreach (Element::children($form) as $key) {
      \assert(\is_array($form[$key]));
      self::setChangedElementValue($form[$key], $value);
    }
  }

  private function setEntityFields(FieldableEntityInterface $entity, array $entity_form_fields): array {
    $expect_form_to_update_changed = FALSE;
    $request_time = $this->time->getRequestTime();
    if ($entity instanceof EntityChangedInterface && $entity->hasField('changed')) {
      // TRICKY: We call `$form_object->submitForm($form, $form_state);` which
      // unless overridden by the form class will call
      // \Drupal\Core\Entity\ContentEntityForm::submitForm() then
      // \Drupal\Core\Entity\ContentEntityForm::updateChangedTime() then
      // call \Drupal\Core\Entity\EntityChangedInterface::setChangedTime().
      // We do not support the client sending 'changed' as it will be set by
      // the entity form logic. Allowing the client to set 'changed' could lead
      // to inconsistencies in the entity's changed time, as different edits
      // could be done on different clients and some edits may be done outside
      // Drupal Canvas which would use timestamps provided by the server.
      // \Drupal\Core\Entity\EntityChangedInterface::setChangedTime().
      // @see \Drupal\Core\Entity\ContentEntityForm::updateChangedTime()
      // Submit the request time and raise the entity's own timestamp to it.
      // EntityChangedConstraint compares 'changed' against loadUnchanged(),
      // which here is the staged draft that another preview's deferred flush
      // can advance at any moment, so a build-time timestamp records a false
      // conflict. The request time is never behind a flush and is what
      // ::updateChangedTime() persists anyway. Real client staleness is
      // caught by the autoSaves hashes.

      // @see \Drupal\Core\Entity\Plugin\Validation\Constraint\EntityChangedConstraintValidator
      // @see \Drupal\canvas\Controller\ApiLayoutController::validateAutoSaves()
      $entity_form_fields['changed'] = (string) $request_time;
      if ($entity instanceof ContentEntityInterface && !$entity->isNew()) {
        foreach (\array_keys($entity->getTranslationLanguages()) as $langcode) {
          $translation = $entity->getTranslation($langcode);
          \assert($translation instanceof EntityChangedInterface);
          $translation->setChangedTime(\max($translation->getChangedTime() ?? 0, $request_time));
        }
      }
      $expect_form_to_update_changed = TRUE;
    }
    // Create a form state from the received entity fields.
    $form_state = new FormState();
    $form_state->set('entity', $entity);

    // 'Peek' at the form to identify controls that need special handling.
    $peek_form_object = $this->entityTypeManager->getFormObject($entity->getEntityTypeId(), 'default');
    $peek_form_state = $this->buildFormState($peek_form_object, $entity, 'default')
      // Don't fetch any form values from the request
      ->setUserInput([])
      // Don't process any input or interfere with form caches.
      ->setProcessInput(FALSE)
      // Don't perform any submission logic.
      ->setProgrammed(FALSE);
    $peek_form = $this->formBuilder->buildForm($peek_form_object, $peek_form_state);

    // Selects with Drupal's `_none` option use it as their empty value. Convert
    // their NULL values before `http_build_query()`, which would otherwise omit
    // them.
    $empty_option_selects = self::spotElementsByType(
      $peek_form,
      'select',
      static fn (array $element): bool => \is_array($element['#options'] ?? NULL) && \array_key_exists('_none', $element['#options']),
    );
    foreach (\array_intersect_key($entity_form_fields, \array_flip($empty_option_selects)) as $name => $value) {
      if ($value === NULL) {
        // An explicit empty value supersedes stale flattened values for the
        // same field, regardless of their order in the request.
        foreach (\array_keys($entity_form_fields) as $submitted_name) {
          if (\is_string($submitted_name) && \str_starts_with($submitted_name, $name . '[')) {
            unset($entity_form_fields[$submitted_name]);
          }
        }
        $entity_form_fields[$name] = '_none';
      }
    }

    // Expand form values from their respective element name, e.g.
    // ['title[0][value]' => 'Node title'] becomes
    // ['title' => ['value' => 'Node title']].
    // @see \Drupal\canvas\Controller\ApiLayoutController::getEntityData
    \parse_str(\http_build_query($entity_form_fields), $entity_form_fields);

    // Form tokens are user session-specific. It may be that a user is
    // publishing an entity for another user. Therefore, we need to ensure that
    // the form_token is for the current user.
    if (\array_key_exists('form_id', $entity_form_fields)) {
      \assert(\is_string($entity_form_fields['form_id']));
      // @see \Drupal\Core\Form\FormBuilder::prepareForm
      $token_value = 'form_token_placeholder_' . Crypt::hashBase64($entity_form_fields['form_id']);
      $entity_form_fields['form_token'] = $this->csrfTokenGenerator->get($token_value);
    }

    // Handle quirks of managed file elements.
    // @todo Remove this when https://www.drupal.org/project/drupal/issues/3498054 is fixed.
    $file_fields = \array_keys(\array_filter(
      $entity->getFields(),
      static fn (FieldItemListInterface $fieldItemList): bool => \is_a($fieldItemList->getItemDefinition()->getClass(), FileItem::class, TRUE)
    ));
    foreach (\array_intersect_key($entity_form_fields, \array_flip($file_fields)) as $field_name => $values) {
      if (!\is_array($values)) {
        continue;
      }
      foreach ($values as $delta => $value) {
        // @see \Drupal\file\Element\ManagedFile::valueCallback
        if (\array_key_exists('fids', $value) && \is_array($value['fids'])) {
          $entity_form_fields[$field_name][$delta]['fids'] = \implode(' ', $value['fids']);
        }
      }
    }

    $form_object = $this->entityTypeManager->getFormObject($entity->getEntityTypeId(), 'default');
    $form_object->setEntity($entity);
    // Flag this as a programmatic build of the entity form - but do not flag
    // the form as submitted, as we don't want to execute submit handlers such
    // as ::save that would save the entity.
    $form_state = ClientFormSubmissionHelper::prepareProgrammedFormStateForFormObject($form_state, $form_object)
      // With the values provided from the front-end.
      ->setUserInput($entity_form_fields);
    $ajax_form_build_id = $ajax_submitted_form = NULL;
    $was_programmed = TRUE;
    $was_bypassing_programmed_access_checks = FALSE;
    $was_processing_input = TRUE;
    if (\array_key_exists('form_build_id', $entity_form_fields) && \is_string($entity_form_fields['form_build_id'])) {
      // If an AJAX form submission has modified the form state, and we've
      // recorded the form_build_id in entity form fields, load the cached form
      // state and form. Widgets like Media Library keep track of the selected
      // items in form state so we need to make sure we're using the updated
      // form state.
      $ajax_submitted_form = $this->formBuilder->getCache($entity_form_fields['form_build_id'], $form_state);
      // The form builder validates through the cached form object, whose
      // entity the AJAX rebuild built from Live. Raise its `changed` the same
      // way, or EntityChangedConstraint reads Live as older than the staged
      // revision and records a false conflict.
      // @see \Drupal\canvas\Controller\EntityFormController::form()
      $cached_form_object = $form_state->getFormObject();
      if ($ajax_submitted_form !== NULL && $expect_form_to_update_changed && $cached_form_object instanceof EntityFormInterface) {
        $cached_entity = $cached_form_object->getEntity();
        if ($cached_entity instanceof ContentEntityInterface && $cached_entity instanceof EntityChangedInterface && !$cached_entity->isNew()) {
          foreach (\array_keys($cached_entity->getTranslationLanguages()) as $langcode) {
            $translation = $cached_entity->getTranslation($langcode);
            \assert($translation instanceof EntityChangedInterface);
            $translation->setChangedTime(\max($translation->getChangedTime() ?? 0, $request_time));
          }
        }
        // A processed form keeps each element's `#value`, which wins over the
        // input injected above; a hidden `changed` element still holds the
        // timestamp of the entity the rebuild was built from.
        // @see \Drupal\node\NodeForm::form()
        // @see \Drupal\Core\Entity\ContentEntityForm::copyFormValuesToEntity()
        self::setChangedElementValue($ajax_submitted_form, (string) $request_time);
      }
      // We've retrieved a form state from the cache, but it might now no longer
      // be programmed - despite us flagging it as so above. When we call
      // ::buildForm below, it will attempt to load the form state from the
      // cache. In doing so, it will load the version that might not be flagged
      // as programmed. We have to ensure that our call to ::buildForm doesn't
      // reload the cached form-state with this non-programmed status. When a
      // non-programmed form submission occurs, the form builder looks for a
      // triggering element. This involves looking for the 'op' form state value
      // and if that is not present it falls back to the first button on the
      // form. If the first button on the form has #limit_validation_errors set,
      // this will prevent validation callbacks being executed for the whole
      // form. Some widgets make use of validate callbacks to update the
      // submitted form values, so if these aren't executed - the form values
      // can be in an invalid state. We prevent this occurring by rewriting the
      // form state cache with the programmed flag set before we call
      // ::buildForm. When we're finished submitting the form to build the
      // entity, we will put back the cache entry the way it was.
      $ajax_form_build_id = $entity_form_fields['form_build_id'];
      if (!$form_state->isProgrammed()) {
        // Make note of the cached values so we can reinstate them after
        // submitting the form.
        $was_programmed = $form_state->isProgrammed();
        $was_bypassing_programmed_access_checks = $form_state->isBypassingProgrammedAccessChecks();
        $was_processing_input = $form_state->isProcessingInput();
        // A cached un-programmed form state exists, we have to prevent the form
        // builder from loading the cached form state as it will not be a
        // programmatic submission.
        // @see \Drupal\Core\Form\FormBuilder::buildForm
        // @see \Drupal\Core\Field\Plugin\Field\FieldWidget\OptionsWidgetBase::validateElement
        $form_state->setProcessInput()
          ->setProgrammed()
          ->setProgrammedBypassAccessCheck(FALSE);
      }
      if ($ajax_submitted_form !== NULL) {
        // Update the form state cache so that the Form Builder picks up the
        // programmed version, and the raised `changed`, during ::buildForm.
        $this->formBuilder->setCache($ajax_form_build_id, $ajax_submitted_form, $form_state);
      }
    }

    $buttons = array_merge(self::spotElementsByType($peek_form, 'button'), self::spotElementsByType($peek_form, 'submit'));
    $entity_form_fields = array_diff_key($entity_form_fields, \array_flip($buttons));
    // Checkboxes are unique in that the browser doesn't submit a value when the
    // field is unchecked. We need to remove these from the field values when
    // that is the case.
    $checkboxes_parents = ClientFormSubmissionHelper::spotCheckboxesParents($peek_form);
    $empty_checkboxes = \array_filter($checkboxes_parents, static fn (array $parents) => NestedArray::getValue($entity_form_fields, $parents) === '0');
    foreach ($empty_checkboxes as $parents) {
      $value = NestedArray::getValue($entity_form_fields, $parents);
      // This covers NULL, FALSE, 0 and '0' by design.
      if (empty($value)) {
        // Unchecked checkboxes are expected to be set with value NULL. For a
        // normal form submission, this is done for us by the Form Builder. But
        // for a programmatic form submission, this needs to be done manually.
        // @see \Drupal\Core\Form\FormBuilder::handleInputElement
        NestedArray::setValue($entity_form_fields, $parents, NULL);
      }
    }

    // Update the form values with unchecked checkboxes set to NULL and any
    // buttons removed.
    $form_state->setUserInput($entity_form_fields);

    $form = $this->formBuilder->buildForm($form_object, $form_state);
    // 'changed' was injected above, not sent by the client, so skip its field
    // access check.
    if ($expect_form_to_update_changed) {
      unset($entity_form_fields['changed']);
    }
    $violations_list = new EntityConstraintViolationList($entity);
    $errors = $form_state->getErrors();
    $invalid_fields = [];
    if (\array_key_exists('', $errors)) {
      // The form state keeps one entity-level error: the first violation
      // flagged, whichever constraint raised it.
      // @see \Drupal\Core\Entity\ContentEntityForm::flagViolations()
      $entity_level_error = self::getEntityLevelError($form_object, $form, $form_state);
      if ($entity_level_error === NULL) {
        unset($errors['']);
      }
      else {
        $errors[''] = $entity_level_error;
      }
    }
    if (\count($errors) > 0) {
      foreach ($errors as $element_path => $error) {
        $parents = \explode('][', $element_path);
        // Reverse the property path to element path change made in
        // ContentEntityForm.
        // @see \Drupal\Core\Entity\ContentEntityForm::flagViolations
        $property_path = \implode('.', $parents);
        $invalid_value = NestedArray::getValue($entity_form_fields, $parents);
        $violations_list->add(new ConstraintViolation(
          // Some errors may contain markup from the user of % placeholders in
          // TranslatableMarkup. We just want the plain text version.
          PlainTextOutput::renderFromHtml((string) $error),
          NULL,
          [],
          NULL,
          $property_path,
          $invalid_value,
        ));
        $field_name = \reset($parents);
        $invalid_fields[$property_path] = $field_name;
      }
    }
    // Now trigger the form level submit handler.
    $form_object->submitForm($form, $form_state);
    if ($ajax_form_build_id !== NULL && $ajax_submitted_form !== NULL) {
      // This conversion submitted the form and didn't trigger a form rebuild.
      // That means that the form cache entry will be deleted. The AJAX form in
      // the page however still has a hidden form field pointing to the old form
      // build ID and corresponding form cache entry. This means any further
      // AJAX interactions in the page data form will send this build ID but the
      // form cache won't find the corresponding entry because the building and
      // submission we performed above has removed the form cache. As we're only
      // making use of form submissions to utilize widgets - we don't want to
      // clear the form cache for the form_build_id the actual form in the
      // browser is making use of. So we make sure to re-instate the old form
      // and form state cache entries.
      // @see \Drupal\Core\Form\FormBuilder::processForm
      $form_state->setProgrammedBypassAccessCheck($was_bypassing_programmed_access_checks)
        ->setProcessInput($was_processing_input)
        ->setProgrammed($was_programmed);
      $this->formBuilder->setCache($ajax_form_build_id, $ajax_submitted_form, $form_state);
    }
    // And retrieve the updated entity.
    $updated_entity = $form_object->getEntity();
    \assert($updated_entity instanceof FieldableEntityInterface);
    $fields_to_update = \array_intersect_key(
      $updated_entity->getFields(),
      $entity_form_fields + ($expect_form_to_update_changed ? ['changed' => NULL] : [])
    );
    foreach ($fields_to_update as $name => $items) {
      // For any form elements that yielded validation errors, revert back to
      // the value from the original entity. We do this on a per-delta basis to
      // ensure new valid deltas or any valid changes to existing deltas are
      // retained.
      \assert($items instanceof FieldItemListInterface);
      $new_value = $items->getValue();
      if (!\is_string($name) || !$entity->hasField($name) || \in_array($name, $invalid_fields, TRUE)) {
        $invalid_property_paths = \array_keys(\array_filter($invalid_fields, static fn (string $field_name) => $field_name === $name));
        $original_value = $entity->get($name);
        foreach ($invalid_property_paths as $invalid_property_path) {
          [, $delta] = \explode('.', $invalid_property_path);
          if (\is_numeric($delta)) {
            $new_value[$delta] = $original_value->get($delta)?->getValue();
          }
        }
      }
      $entity->set($name, $new_value);
    }

    \assert(!\is_null($entity->id()));
    $original_entity = $this->entityTypeManager->getStorage($entity->getEntityTypeId())->loadUnchanged($entity->id());
    \assert($original_entity instanceof FieldableEntityInterface);
    // Filter out form_build_id, form_id and form_token.
    $entity_form_fields = array_filter(
      $entity_form_fields,
      static fn (string|int $key): bool => \is_string($key) && $entity->hasField($key),
      ARRAY_FILTER_USE_KEY,
    );
    // Copied from
    // \Drupal\jsonapi\Controller\EntityResource::updateEntityField().
    foreach ($entity_form_fields as $field_name => $field_value) {
      \assert(\is_string($field_name));
      try {
        $original_field = $original_entity->get($field_name);
        // The field value on `$entity` will have been set in the call to
        // \Drupal\Core\Entity\Display\EntityFormDisplayInterface::extractFormValues()
        // above. `checkPatchFieldAccess()` will not
        // return a violation if the user does not have 'edit' access but the
        // user has 'view' access and  the received value equals the stored
        // value.
        if (!$this->checkPatchFieldAccess($original_field, $entity->get($field_name))) {
          $entity->set($field_name, $original_field->getValue());
        }
      }
      catch (\Exception $e) {
        $violations_list->add(new ConstraintViolation($e->getMessage(), $e->getMessage(), [], $field_value, "entity_form_fields.$field_name", $field_value));
      }
    }
    if ($violations_list->count()) {
      throw new ConstraintViolationException($violations_list);
    }
    // Filter out form values that are not accessible to the client.
    $values = self::filterFormValues($form_state->getValues(), $form, $original_entity);
    // Collapse form values into the respective element name, e.g.
    // ['title' => ['value' => 'Node title']] becomes
    // ['title[0][value]' => 'Node title'. This keeps the data sent in the same
    // shape as the 'name' attributes on each of the form elements built by the
    // form element and avoids needing to smooth out the idiosyncrasies of each
    // widget's structure.
    // @see \Drupal\canvas\Controller\EntityFormController::form
    $values = Query::parse(\http_build_query(\array_intersect_key($values, $entity->toArray())));
    if ($ajax_form_build_id !== NULL) {
      // Update the form build ID.
      $values['form_build_id'] = $ajax_form_build_id;
    }
    if (\array_key_exists('#form_id', $form)) {
      // Update the form ID.
      $values['form_id'] = $form['#form_id'];
    }
    return $values;
  }

  /**
   * Gets the entity-level form error that applies to a staged draft.
   *
   * @param \Drupal\Core\Entity\EntityFormInterface $form_object
   *   The entity form that was validated.
   * @param array<int|string, mixed> $form
   *   The built form.
   * @param \Drupal\Core\Form\FormStateInterface $form_state
   *   The form state holding the submitted values.
   *
   * @return string|\Stringable|null
   *   The message of the first entity-level violation that is not raised by one
   *   of ::DRAFT_REVISION_CONSTRAINTS, or NULL if there is none.
   */
  private static function getEntityLevelError(EntityFormInterface $form_object, array $form, FormStateInterface $form_state): string|\Stringable|null {
    $built_entity = $form_object->buildEntity($form, $form_state);
    \assert($built_entity instanceof FieldableEntityInterface);
    foreach ($built_entity->validate()->getEntityViolations() as $violation) {
      $constraint = $violation->getConstraint();
      if ($constraint === NULL || !\in_array($constraint::class, self::DRAFT_REVISION_CONSTRAINTS, TRUE)) {
        return $violation->getMessage();
      }
    }
    return NULL;
  }

  private static function spotElementsByType(array $form, string $type, ?\Closure $filter = NULL): array {
    $elements = [];
    foreach (Element::children($form) as $child) {
      $element = $form[$child];
      $elements = \array_merge($elements, self::spotElementsByType($element, $type, $filter));

      if (($element['#type'] ?? NULL) === $type && \array_key_exists('#name', $element) && ($filter === NULL || $filter($element))) {
        $elements[] = $element['#name'];
      }
    }
    return $elements;
  }

}
