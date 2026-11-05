<?php

declare(strict_types=1);

namespace Drupal\canvas\Controller;

use Drupal\canvas\AutoSave\AutoSaveManager;
use Drupal\canvas\AutoSave\Workspace\WorkspaceAutoSave;
use Drupal\canvas\Workspace\OptionalWorkspaceManagerTrait;
use Drupal\Core\Config\Entity\ConfigEntityInterface;
use Drupal\Core\Entity\ContentEntityInterface;
use Drupal\Core\Language\LanguageManagerInterface;
use Drupal\language\ConfigurableLanguageManagerInterface;
use Drupal\workspaces\WorkspaceManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;

/**
 * HTTP API for interacting with Canvas entity translations.
 *
 * @internal This HTTP API is intended only for the Canvas UI. These controllers
 *   and associated routes may change at any time.
 */
final class ApiTranslationControllers extends ApiControllerBase {

  use OptionalWorkspaceManagerTrait;

  public function __construct(
    private readonly LanguageManagerInterface $languageManager,
    private readonly AutoSaveManager $autoSaveManager,
    private readonly WorkspaceAutoSave $workspaceAutoSave,
    // NULL while a 1.x site has not yet run canvas_update_11201().
    #[Autowire(service: 'workspaces.manager')]
    private readonly ?WorkspaceManagerInterface $workspaceManager,
  ) {}

  /**
   * Deletes a single translation of a canvas_page entity.
   *
   * The translation is removed from Live and from every workspace's staged
   * copy: core has no staged deletion, inside a workspace the save would
   * become a pending revision, and core forbids deleting the translation's
   * path alias there.
   *
   * @param \Drupal\Core\Entity\ContentEntityInterface $canvas_page
   *   The entity whose translation should be deleted. Route upcasting runs
   *   inside the active workspace, so this may be the staged revision.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse
   *   204 No Content on success, 400 if attempting to delete the default
   *   translation.
   *
   * @see \Drupal\workspaces\Provider\WorkspaceProviderBase::entityPredelete()
   * @see \Drupal\canvas\Hook\AutoSaveHooks::entityTranslationDelete()
   */
  public function delete(ContentEntityInterface $canvas_page): JsonResponse {
    // Guard: cannot delete the default (original/untranslated) language via
    // this endpoint. Callers should use the full entity delete route instead.
    // @see \Drupal\canvas\Controller\ApiContentControllers::delete()
    if ($canvas_page->isDefaultTranslation()) {
      return new JsonResponse(
        ['message' => \sprintf('Cannot delete the default translation for %s %s.', $canvas_page->getEntityTypeId(), $canvas_page->id())],
        Response::HTTP_BAD_REQUEST,
      );
    }
    // Another workspace's staged revision may still hold the translation and
    // would put it back on publish, so the owner decides: 409 naming it, as
    // for staged writes.
    $this->workspaceAutoSave->assertNotLockedInAnotherWorkspace($canvas_page);
    $langcode = $canvas_page->language()->getId();
    $live = $this->workspaceAutoSave->loadLiveVersion($canvas_page)->getUntranslated();
    if ($live->hasTranslation($langcode)) {
      $live->removeTranslation($langcode);
      // The save fires hook_entity_translation_delete(), which drops the
      // translation from every workspace's staged copy.
      $this->executeOutsideWorkspace(static fn () => $live->save());
    }
    else {
      // The translation only exists in the active workspace's draft, so no
      // Live save fires the hook for it.
      $this->autoSaveManager->deleteTranslation($canvas_page);
    }
    return new JsonResponse(status: Response::HTTP_NO_CONTENT);
  }

  /**
   * Deletes the language config override (translation) for a config entity.
   *
   * @param \Drupal\Core\Config\Entity\ConfigEntityInterface $config_entity
   *   The Canvas config entity whose translation should be deleted.
   *
   * @return \Symfony\Component\HttpFoundation\JsonResponse
   *   204 No Content on success, 400 if no translation exists for the current
   *   language.
   */
  public function deleteConfigTranslation(ConfigEntityInterface $config_entity): JsonResponse {
    $lang_id = $this->languageManager->getCurrentLanguage()->getId();
    $config_name = $config_entity->getConfigDependencyName();
    \assert($this->languageManager instanceof ConfigurableLanguageManagerInterface);
    $override = $this->languageManager->getLanguageConfigOverride($lang_id, $config_name);
    if ($override->isNew()) {
      return new JsonResponse(
        ['message' => \sprintf('No %s translation found for %s %s.', $lang_id, $config_entity->getEntityTypeId(), $config_entity->id())],
        Response::HTTP_BAD_REQUEST,
      );
    }
    // Delete from Live: core has no staged config deletion.
    // @see \Drupal\canvas\Controller\ApiConfigControllers
    $this->executeOutsideWorkspace(static fn () => $override->delete());
    return new JsonResponse(status: Response::HTTP_NO_CONTENT);
  }

}
