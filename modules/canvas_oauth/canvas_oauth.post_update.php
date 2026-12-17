<?php

declare(strict_types=1);

use Drupal\canvas_oauth\MediaScopesHelper;
use Drupal\simple_oauth\Entity\Oauth2Scope;

/**
 * Install scopes for the canvas page entity type.
 */
function canvas_oauth_post_update_0001_canvas_page_scopes(array &$sandbox): void {
  $dependencies = [
    'enforced' => [
      'module' => [
        'canvas_oauth',
      ],
    ],
  ];
  $scopes = Oauth2Scope::loadMultiple([
    'canvas_page_create',
    'canvas_page_read',
    'canvas_page_edit',
    'canvas_page_delete',
  ]);
  if (!array_key_exists('canvas_page_create', $scopes)) {
    Oauth2Scope::create([
      'id' => 'canvas_page_create',
      'name' => 'canvas:page:create',
      'description' => 'Drupal Canvas: Create Pages',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for creating Canvas Pages',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for creating Canvas Pages',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for creating Canvas Pages',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'create canvas_page',
      ],
      'dependencies' => $dependencies,
    ])->save();
  }
  if (!array_key_exists('canvas_page_read', $scopes)) {
    Oauth2Scope::create([
      'id' => 'canvas_page_read',
      'name' => 'canvas:page:read',
      'description' => 'Drupal Canvas: Read Pages',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for reading Canvas Pages',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for reading Canvas Pages',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for reading Canvas Pages',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'access content',
      ],
      'dependencies' => $dependencies,
    ])->save();
  }
  if (!array_key_exists('canvas_page_edit', $scopes)) {
    Oauth2Scope::create([
      'id' => 'canvas_page_edit',
      'name' => 'canvas:page:edit',
      'description' => 'Drupal Canvas: Edit Pages',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for editing Canvas Pages',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for editing Canvas Pages',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for editing Canvas Pages',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'edit canvas_page',
      ],
      'dependencies' => $dependencies,
    ])->save();
  }
  if (!array_key_exists('canvas_page_delete', $scopes)) {
    Oauth2Scope::create([
      'id' => 'canvas_page_delete',
      'name' => 'canvas:page:delete',
      'description' => 'Drupal Canvas: Delete Pages',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for deleting Canvas Pages',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for deleting Canvas Pages',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for deleting Canvas Pages',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'delete canvas_page',
      ],
      'dependencies' => $dependencies,
    ])->save();
  }
}

/**
 * Install scope for the Canvas brand kit.
 */
function canvas_oauth_post_update_0002_canvas_brand_kit_scope(array &$sandbox): void {
  $dependencies = [
    'enforced' => [
      'module' => [
        'canvas_oauth',
      ],
    ],
  ];
  $scope = Oauth2Scope::load('canvas_brand_kit');
  if (!$scope) {
    Oauth2Scope::create([
      'id' => 'canvas_brand_kit',
      'name' => 'canvas:brand_kit',
      'description' => 'Drupal Canvas: Full access to brand kits',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for brand kits',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for brand kits',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for brand kits',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'administer brand kit',
      ],
      'dependencies' => $dependencies,
    ])->save();
  }

}

/**
 * Install scopes for media types with the image source plugin.
 */
function canvas_oauth_post_update_0003_media_image_scopes(array &$sandbox): void {
  \Drupal::classResolver(MediaScopesHelper::class)->ensureMediaScopes();
}

/**
 * Install the canvas:media:view scope.
 */
function canvas_oauth_post_update_0004_media_view_scope(array &$sandbox): void {
  $scope = Oauth2Scope::load('canvas_media_view');
  if (!$scope) {
    Oauth2Scope::create([
      'id' => 'canvas_media_view',
      'name' => 'canvas:media:view',
      'description' => 'Drupal Canvas: View Media',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for viewing media',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for viewing media',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for viewing media',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'view media',
      ],
      'dependencies' => [
        'enforced' => [
          'module' => [
            'canvas_oauth',
          ],
        ],
      ],
    ])->save();
  }
}

/**
 * Install scopes for content templates and viewing content entities.
 */
function canvas_oauth_post_update_0005_canvas_content_template_scope(array &$sandbox): void {
  $scope = Oauth2Scope::load('canvas_content_template');
  if (!$scope) {
    Oauth2Scope::create([
      'id' => 'canvas_content_template',
      'name' => 'canvas:content_template',
      'description' => 'Drupal Canvas: Full access to content templates',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'administer content templates',
      ],
      'dependencies' => [
        'enforced' => [
          'module' => [
            'canvas_oauth',
          ],
        ],
      ],
    ])->save();
  }
}

/**
 * Install the canvas:page_region scope.
 */
function canvas_oauth_post_update_0006_page_region_scope(array &$sandbox): void {
  $scope = Oauth2Scope::load('canvas_page_region');
  if (!$scope) {
    Oauth2Scope::create([
      'id' => 'canvas_page_region',
      'name' => 'canvas:page_region',
      'description' => 'Drupal Canvas: Full access to global regions (page regions)',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for global regions',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for global regions',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for global regions',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'administer page template',
      ],
      'dependencies' => [
        'enforced' => [
          'module' => [
            'canvas_oauth',
          ],
        ],
      ],
    ])->save();
  }
}

/**
 * Install the canvas:page_variant scope.
 */
function canvas_oauth_post_update_0007_page_variant_scope(array &$sandbox): void {
  $scope = Oauth2Scope::load('canvas_page_variant');
  if (!$scope) {
    Oauth2Scope::create([
      'id' => 'canvas_page_variant',
      'name' => 'canvas:page_variant',
      'description' => 'Drupal Canvas: Full access to page variants',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for page variants',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for page variants',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for page variants',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'administer page template',
      ],
      'dependencies' => [
        'enforced' => [
          'module' => [
            'canvas_oauth',
          ],
        ],
      ],
    ])->save();
  }
}

/**
 * Install scopes for media types with the file source plugin.
 */
function canvas_oauth_post_update_0008_media_document_scopes(array &$sandbox): void {
  \Drupal::classResolver(MediaScopesHelper::class)->ensureMediaScopes();
}

/**
 * Install scope for Canvas style libraries (experimental).
 *
 * The Canvas CLI requests this scope together with `canvas:brand_kit`, so
 * clients that may request the brand kit scope get this one too.
 */
function canvas_oauth_post_update_0009_canvas_style_library_scope(array &$sandbox): void {
  if (!Oauth2Scope::load('canvas_style_library')) {
    Oauth2Scope::create([
      'id' => 'canvas_style_library',
      'name' => 'canvas:style_library',
      'description' => 'Drupal Canvas: Full access to style libraries',
      'status' => TRUE,
      'grant_types' => [
        'authorization_code' => [
          'status' => TRUE,
          'description' => 'Authorization code access for style libraries',
        ],
        'refresh_token' => [
          'status' => TRUE,
          'description' => 'Refresh token access for style libraries',
        ],
        'client_credentials' => [
          'status' => TRUE,
          'description' => 'Client credentials access for style libraries',
        ],
      ],
      'umbrella' => FALSE,
      'granularity_id' => 'permission',
      'granularity_configuration' => [
        'permission' => 'administer style libraries',
      ],
      'dependencies' => [
        'enforced' => [
          'module' => [
            'canvas_oauth',
          ],
        ],
      ],
    ])->save();
  }
  $consumer_storage = \Drupal::entityTypeManager()->getStorage('consumer');
  $ids = $consumer_storage->getQuery()
    ->accessCheck(FALSE)
    ->condition('scopes.scope_id', 'canvas_brand_kit')
    ->execute();
  foreach ($consumer_storage->loadMultiple($ids) as $consumer) {
    $scopes = array_column($consumer->get('scopes')->getValue(), 'scope_id');
    if (!in_array('canvas_style_library', $scopes, TRUE)) {
      $consumer->get('scopes')->appendItem(['scope_id' => 'canvas_style_library']);
      $consumer->save();
    }
  }
}
