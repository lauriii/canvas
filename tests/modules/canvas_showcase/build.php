<?php

/**
 * @file
 * Builds a showcase vertical: bundle, fields, sample content, content template.
 *
 * Usage:
 *   drush php:script <module path>/build.php -- <vertical> [command]
 *
 * Commands:
 *   build     (default) Create/refresh everything, publish the template, report.
 *   schema    Create only the bundle, vocabularies and fields.
 *   suggest   Print what the editor offers for `<component> [prop]`: direct
 *             fields and, per transform, the candidates of every input slot.
 *             e.g. `-- event suggest page-hero badge_tone`
 *   report    Evaluate every transform of the template against every node.
 *
 * A spec (specs/<vertical>.php) returns an array; see specs/event.php.
 *
 * Template DSL, available inside spec files:
 *   C('page-hero', ['heading' => F('Title'), ...], ['main' => [C(...), ...]])
 *   F('Label → path')        an entity field, by the label the editor shows
 *   L($value)                a literal typed into a transform input slot
 *   A('equals', ['value' => F(...), 'comparison' => L('x'), ...])   a transform
 *   A('combine', [L('From '), F('City')])   Compose text: parts in order
 *   Anything else as a prop value is a static value typed into the prop form.
 * Chaining: pass an A(...) as the primary (first) input of another A(...).
 * Every F() is resolved against the suggestions the editor offers for that
 * exact prop or slot, so a template that builds here can be built in the UI.
 */

declare(strict_types=1);

use Drupal\canvas\Entity\Component;
use Drupal\canvas\Entity\ContentTemplate;
use Drupal\canvas\PropSource\PropSource;
use Drupal\canvas\ShapeMatcher\PropSourceSuggester;
use Drupal\Core\Datetime\Entity\DateFormat;
use Drupal\Core\Entity\TypedData\EntityDataDefinition;
use Drupal\Core\File\FileExists;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\taxonomy\Entity\Term;
use Drupal\taxonomy\Entity\Vocabulary;
use Drupal\user\Entity\User;

if (!function_exists('C')) {

  function C(string $component, array $inputs = [], array $slots = []): array {
    return ['component' => $component, 'inputs' => $inputs, 'slots' => $slots];
  }

  function F(string $label): array {
    return ['#field' => $label];
  }

  function L(mixed $value): array {
    return ['#literal' => $value];
  }

  function A(string $adapter, array $inputs): array {
    if ($adapter === 'combine' && array_is_list($inputs)) {
      $named = [];
      foreach ($inputs as $i => $part) {
        $named['text_' . ($i + 1)] = $part;
      }
      // The pill editor writes an empty separator: parts concatenate directly.
      $inputs = $named + ['separator' => L('')];
    }
    return ['#adapter' => $adapter, 'inputs' => $inputs];
  }

  /**
   * A date relative to the build time, so the demo never goes stale.
   */
  function sc_date(string $relative, string $format = 'Y-m-d\TH:i:s'): string {
    return gmdate($format, strtotime($relative));
  }

  function sc_fail(string $message): never {
    throw new \RuntimeException($message);
  }

  /**
   * Flattens hierarchical field suggestions to `label path => source`.
   */
  function sc_flatten(array $items, string $prefix = ''): array {
    $flat = [];
    foreach ($items as $item) {
      if (isset($item['adapter'])) {
        continue;
      }
      $label = $prefix . $item['label'];
      if (isset($item['items'])) {
        $flat += sc_flatten($item['items'], $label . ' → ');
      }
      elseif (isset($item['source'])) {
        $flat[$label] = $item['source'];
      }
    }
    return $flat;
  }

  /**
   * The editor's suggestions for one component on one bundle.
   *
   * @return array<string, array{fields: array, adapters: array}>
   */
  function sc_suggestions(string $bundle, string $component_id): array {
    static $cache = [];
    return $cache["$bundle:$component_id"] ??= (function () use ($bundle, $component_id) {
      $source = Component::load($component_id)?->getComponentSource() ?? sc_fail("Unknown component $component_id.");
      $suggestions = PropSourceSuggester::structureSuggestionsForHierarchicalResponse(\Drupal::service(PropSourceSuggester::class)->suggest(
        $source->getSourceSpecificComponentId(),
        $source->getMetadata(),
        EntityDataDefinition::createFromDataType("entity:node:$bundle"),
      ));
      $out = [];
      foreach ($suggestions as $prop => $items) {
        $items = array_values($items);
        $out[$prop] = ['fields' => sc_flatten($items), 'adapters' => []];
        foreach ($items as $item) {
          if (isset($item['adapter'])) {
            $out[$prop]['adapters'][$item['adapter']['id']] = array_column($item['adapter']['inputs'], NULL, 'name');
          }
        }
      }
      return $out;
    })();
  }

  function sc_pick(array $candidates, string $label, string $where): array {
    return $candidates[$label] ?? sc_fail("$where: no field labelled \"$label\". Offered: " . (implode(' | ', array_filter(array_keys($candidates), fn ($l) => !str_contains($l, 'Revision user') && !str_contains($l, 'Picture →'))) ?: '(none)'));
  }

  /**
   * Resolves a DSL value used inside a transform input slot.
   */
  function sc_resolve_adapter(array $spec, array $prop_suggestions, string $where): array {
    $id = $spec['#adapter'];
    $slots = $prop_suggestions['adapters'][$id] ?? sc_fail("$where: the editor does not offer the `$id` transform here. Offered: " . implode(', ', array_keys($prop_suggestions['adapters'])));
    $inputs = [];
    foreach ($spec['inputs'] as $name => $value) {
      $slot = $slots[$name] ?? sc_fail("$where: `$id` has no input `$name`. Inputs: " . implode(', ', array_keys($slots)));
      $slot_where = "$where › $id.$name";
      if (isset($value['#adapter'])) {
        $inputs[$name] = sc_resolve_adapter($value, $prop_suggestions, $slot_where);
      }
      elseif (isset($value['#field'])) {
        $inputs[$name] = sc_pick(array_column($slot['candidates'], 'source', 'label'), $value['#field'], $slot_where);
      }
      elseif (is_array($value) && array_key_exists('#literal', $value)) {
        $static = $slot['static'] ?? sc_fail("$slot_where: this slot does not accept a literal value.");
        $literal = $value['#literal'];
        $inputs[$name] = ['value' => is_array($literal) && $name === 'cases' ? json_encode($literal, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : $literal] + $static;
      }
      else {
        sc_fail("$slot_where: use F(), L() or A() for transform inputs.");
      }
    }
    return ['sourceType' => "adapter:$id", 'adapterInputs' => $inputs];
  }

  /**
   * Turns the DSL component list into a stored component tree.
   */
  function sc_tree(string $bundle, array $components, ?string $parent = NULL, ?string $slot = NULL, string $path = ''): array {
    $tree = [];
    foreach ($components as $index => $c) {
      $component_id = str_contains($c['component'], '.') ? $c['component'] : 'sdc.canvas_showcase.' . $c['component'];
      $component = Component::load($component_id) ?? sc_fail("Unknown component $component_id.");
      $source = $component->getComponentSource();
      $suggestions = sc_suggestions($bundle, $component_id);
      $here = "$path/$index:{$c['component']}";
      // Deterministic UUIDs keep rebuilds stable.
      $hash = md5("canvas_showcase:$bundle:$here");
      $uuid = sprintf('%s-%s-4%s-a%s-%s', substr($hash, 0, 8), substr($hash, 8, 4), substr($hash, 13, 3), substr($hash, 17, 3), substr($hash, 20, 12));
      $inputs = [];
      foreach ($c['inputs'] as $prop => $value) {
        $where = "$here.$prop";
        $prop_suggestions = $suggestions[$prop] ?? sc_fail("$where: the component has no such prop. Props: " . implode(', ', array_keys($suggestions)));
        if (is_array($value) && isset($value['#field'])) {
          $inputs[$prop] = sc_pick($prop_suggestions['fields'], $value['#field'], $where);
        }
        elseif (is_array($value) && isset($value['#adapter'])) {
          // Round trip through the parser for the canonical stored form.
          $inputs[$prop] = PropSource::parse(sc_resolve_adapter($value, $prop_suggestions, $where))->toArray();
        }
        else {
          // A static value: stored collapsed, like the editor does.
          $inputs[$prop] = $source->getDefaultStaticPropSource($prop, TRUE)->withValue($value)->getValue();
        }
      }
      $tree[] = [
        'uuid' => $uuid,
        'component_id' => $component_id,
        'component_version' => $component->getActiveVersion(),
        'inputs' => $inputs,
      ] + ($parent ? ['parent_uuid' => $parent, 'slot' => $slot] : []);
      foreach ($c['slots'] as $slot_name => $children) {
        $tree = [...$tree, ...sc_tree($bundle, $children, $uuid, $slot_name, $here . ".$slot_name")];
      }
    }
    return $tree;
  }

  function sc_schema(array $spec): void {
    $bundle = $spec['bundle'];
    if (!NodeType::load($bundle)) {
      NodeType::create(['type' => $bundle, 'name' => $spec['label'], 'display_submitted' => FALSE])->save();
    }
    foreach ($spec['vocabularies'] ?? [] as $vid => $vocabulary) {
      if (!Vocabulary::load($vid)) {
        Vocabulary::create(['vid' => $vid, 'name' => $vocabulary['label']])->save();
      }
      foreach ($vocabulary['terms'] as $name) {
        if (!\Drupal::entityTypeManager()->getStorage('taxonomy_term')->loadByProperties(['vid' => $vid, 'name' => $name])) {
          Term::create(['vid' => $vid, 'name' => $name])->save();
        }
      }
    }
    foreach ($spec['date_formats'] ?? [] as $id => [$label, $pattern]) {
      if (!DateFormat::load($id)) {
        DateFormat::create(['id' => $id, 'label' => $label, 'pattern' => $pattern])->save();
      }
    }
    if (!empty($spec['anonymous_permissions'])) {
      user_role_grant_permissions('anonymous', $spec['anonymous_permissions']);
    }
    $displays = \Drupal::service('entity_display.repository');
    $form = $displays->getFormDisplay('node', $bundle);
    $view = $displays->getViewDisplay('node', $bundle, 'full');
    foreach ($spec['fields'] as $name => $field) {
      if (!FieldStorageConfig::loadByName('node', $name)) {
        FieldStorageConfig::create([
          'field_name' => $name,
          'entity_type' => 'node',
          'type' => $field['type'],
          'cardinality' => $field['cardinality'] ?? 1,
          'settings' => $field['storage_settings'] ?? [],
        ])->save();
      }
      if (!FieldConfig::loadByName('node', $bundle, $name)) {
        FieldConfig::create([
          'field_name' => $name,
          'entity_type' => 'node',
          'bundle' => $bundle,
          'label' => $field['label'],
          'required' => $field['required'] ?? FALSE,
          'settings' => $field['settings'] ?? [],
        ])->save();
      }
      $form->setComponent($name);
      $view->setComponent($name);
    }
    $form->save();
    $view->save();
  }

  function sc_file(string $relative_path): array {
    $source = __DIR__ . '/' . $relative_path;
    file_exists($source) || sc_fail("Missing file $relative_path in the module.");
    $uri = 'public://showcase/' . basename($relative_path);
    $existing = \Drupal::entityTypeManager()->getStorage('file')->loadByProperties(['uri' => $uri]);
    if ($existing) {
      return ['target_id' => reset($existing)->id()];
    }
    $directory = 'public://showcase';
    \Drupal::service('file_system')->prepareDirectory($directory, 1 | 2);
    \Drupal::service('file_system')->copy($source, $uri, FileExists::Replace);
    $file = File::create(['uri' => $uri, 'status' => 1, 'uid' => 1]);
    $file->save();
    return ['target_id' => $file->id()];
  }

  function sc_content(array $spec): array {
    $bundle = $spec['bundle'];
    $storage = \Drupal::entityTypeManager()->getStorage('node');
    $storage->delete($storage->loadByProperties(['type' => $bundle]));
    foreach ($spec['users'] ?? [] as $account) {
      $user = user_load_by_name($account['name']) ?: User::create(['name' => $account['name'], 'status' => 1]);
      foreach (array_diff_key($account, ['name' => 1]) as $field => $value) {
        $user->set($field, $field === 'user_picture' ? sc_file($value['file']) + ['alt' => $value['alt']] : $value);
      }
      $user->save();
    }
    $nodes = [];
    foreach ($spec['nodes'] as $values) {
      foreach ($values as $name => $value) {
        $type = $spec['fields'][$name]['type'] ?? NULL;
        if ($name === 'uid') {
          $values[$name] = (user_load_by_name($value) ?: sc_fail("Unknown user $value."))->id();
        }
        elseif ($name === 'created' || $name === 'changed') {
          $values[$name] = strtotime($value);
        }
        elseif ($type === 'image' && $value) {
          $values[$name] = sc_file($value['file']) + ['alt' => $value['alt']];
        }
        elseif ($type === 'entity_reference' && ($spec['fields'][$name]['storage_settings']['target_type'] ?? '') === 'taxonomy_term') {
          $values[$name] = array_map(function (string $term_name) {
            $terms = \Drupal::entityTypeManager()->getStorage('taxonomy_term')->loadByProperties(['name' => $term_name]);
            return ['target_id' => (reset($terms) ?: sc_fail("Unknown term $term_name."))->id()];
          }, (array) $value);
        }
        elseif (in_array($type, ['text_long', 'text_with_summary'], TRUE) && is_string($value)) {
          $values[$name] = ['value' => $value, 'format' => 'basic_html'];
        }
      }
      $node = Node::create($values + ['type' => $bundle, 'status' => 1, 'uid' => 1]);
      $node->save();
      if (isset($values['changed'])) {
        // Node::preSave() overwrites `changed` unless it is set after creation.
        $node->setChangedTime($values['changed'])->save();
      }
      $nodes[] = $node;
    }
    return $nodes;
  }

  function sc_template(array $spec): ContentTemplate {
    $bundle = $spec['bundle'];
    $template = ContentTemplate::load("node.$bundle.full") ?? ContentTemplate::create([
      'id' => "node.$bundle.full",
      'content_entity_type_id' => 'node',
      'content_entity_type_bundle' => $bundle,
      'content_entity_type_view_mode' => 'full',
    ]);
    $template->set('component_tree', sc_tree($bundle, $spec['template']));
    $template->setStatus(TRUE);
    $violations = $template->getTypedData()->validate();
    if ($violations->count()) {
      $messages = [];
      foreach ($violations as $violation) {
        $messages[] = $violation->getPropertyPath() . ': ' . $violation->getMessage();
      }
      sc_fail("The template is invalid:\n  " . implode("\n  ", $messages));
    }
    $template->save();
    return $template;
  }

  /**
   * A compact description of a transform: `mapping(Ticket status)`.
   */
  function sc_label(array $input): string {
    if (isset($input['expression']) && $input['sourceType'] === 'entity-field') {
      return preg_replace('/^.*?␝/u', '', str_replace(['␞␟value', '␞␟', '␜␜entity:user␝', '␜␜entity:taxonomy_term␝'], ['', '.', '→', '→'], $input['expression']));
    }
    if (!isset($input['adapterInputs'])) {
      return json_encode($input['value'] ?? NULL, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    return substr($input['sourceType'], 8) . '(' . implode(', ', array_map(sc_label(...), array_diff_key($input['adapterInputs'], ['separator' => 1]))) . ')';
  }

  /**
   * Evaluates every transform of the template against every node.
   */
  function sc_report(string $bundle): void {
    $template = ContentTemplate::load("node.$bundle.full") ?? sc_fail("No template for $bundle.");
    $nodes = \Drupal::entityTypeManager()->getStorage('node')->loadByProperties(['type' => $bundle]);
    $tree = \Drupal::config("canvas.content_template.node.$bundle.full")->get('component_tree');
    foreach ($tree as $item) {
      foreach ($item['inputs'] as $prop => $input) {
        if (!is_array($input) || !str_starts_with((string) ($input['sourceType'] ?? ''), 'adapter:')) {
          continue;
        }
        $source = PropSource::parse($input);
        echo "\n" . substr($item['component_id'], strrpos($item['component_id'], '.') + 1) . ".$prop  ← " . sc_label($input) . "\n";
        foreach ($nodes as $node) {
          try {
            $value = $source->evaluate($node, is_required: FALSE)->value;
            $shown = is_array($value) ? json_encode(array_intersect_key($value, ['src' => 1, 'alt' => 1]) ?: $value, JSON_UNESCAPED_SLASHES) : var_export($value, TRUE);
          }
          catch (\Throwable $e) {
            $shown = '!! ' . get_class($e) . ': ' . $e->getMessage();
          }
          echo sprintf("    %-44s %s\n", mb_strimwidth($node->label(), 0, 42, '…'), mb_strimwidth((string) $shown, 0, 110, '…'));
        }
      }
    }
  }

}

$vertical = $extra[0] ?? sc_fail('Usage: build.php -- <vertical> [build|schema|suggest|report]');
$command = $extra[1] ?? 'build';
$spec = require __DIR__ . "/specs/$vertical.php";
$bundle = $spec['bundle'];

// One build at a time: field and config writes are not safe to interleave.
$lock = \Drupal::lock();
for ($i = 0; !$lock->acquire('canvas_showcase_build', 600); $i++) {
  $i < 120 || sc_fail('Another build holds the lock.');
  sleep(5);
}
try {
  // Pick up components added to the module since the last build.
  \Drupal::service('plugin.manager.sdc')->clearCachedDefinitions();
  \Drupal::service('Drupal\canvas\ComponentSource\ComponentSourceManager')->generateComponents('sdc');

  if ($command === 'suggest') {
    sc_schema($spec);
    $component_id = 'sdc.canvas_showcase.' . ($extra[2] ?? sc_fail('suggest needs a component name.'));
    foreach (sc_suggestions($bundle, $component_id) as $prop => $suggestions) {
      if (isset($extra[3]) && $extra[3] !== $prop) {
        continue;
      }
      echo "\n## $prop\n  direct fields: " . (implode(' | ', array_keys($suggestions['fields'])) ?: '(none)') . "\n";
      foreach ($suggestions['adapters'] as $id => $slots) {
        echo "  transform `$id`\n";
        $seen = [];
        foreach ($slots as $name => $slot) {
          if (preg_match('/^text_([3-9]|10)$/', $name)) {
            continue;
          }
          $fields = implode(' | ', array_column($slot['candidates'], 'label')) ?: '(none)';
          $fields = isset($seen[$fields]) ? "same as `{$seen[$fields]}`" : $fields;
          $seen[$fields] ??= $name;
          echo sprintf("    %-12s %s%s %s\n      fields: %s\n", $name, $slot['required'] ? 'required' : 'optional', $slot['static'] ? ', accepts a literal' : ', no literal', json_encode($slot['schema']), $fields);
        }
      }
    }
    return;
  }
  if ($command === 'report') {
    sc_report($bundle);
    return;
  }

  sc_schema($spec);
  if ($command === 'schema') {
    echo "Schema for $bundle is in place.\n";
    return;
  }
  $nodes = sc_content($spec);
  sc_template($spec);
  drupal_flush_all_caches();
  echo "Built node.$bundle.full with " . count($nodes) . " nodes:\n";
  foreach ($nodes as $node) {
    echo sprintf("  /node/%d  %s\n", $node->id(), $node->label());
  }
  echo "Editor: /canvas/template/node/$bundle/full/" . $nodes[0]->id() . "\n";
  sc_report($bundle);
}
finally {
  $lock->release('canvas_showcase_build');
}
