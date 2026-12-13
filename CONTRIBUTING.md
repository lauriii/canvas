# Contributing

For joining the development process of Drupal Canvas (Canvas for short) or trying the development process, we strongly recommend the use of [DDEV](https://ddev.com/get-started/) (version 1.24.0 or later), and the use of the [drupal-canvas/ddev-drupal-xb-dev addon](https://github.com/drupal-canvas/ddev-drupal-xb-dev).

## Useful links
1. [Issue queue](https://www.drupal.org/project/issues/canvas?categories=All)
2. [Source code](https://git.drupalcode.org/project/canvas)

## DDEV for your local environment

```shell
# Extracted from the ddev-drupal-xb-dev plugin
mkdir ~/Sites/canvas-dev
cd ~/Sites/canvas-dev
ddev config --project-type=drupal --php-version=8.3 --docroot=web
# Canvas requires Drupal >= 11.4.8
ddev composer create drupal/recommended-project:11.x@dev --no-install
ddev add-on get drupal-canvas/ddev-drupal-xb-dev
# This will clone the 'canvas' repo under web/modules/contrib
ddev xb-setup
ddev xb-dev-extras
```
Additionally, you should add  `$settings['extension_discovery_scan_tests'] = TRUE;` to the end of the `sites/default/settings.php` file (this allows hidden modules to be installed).

### First experience
After this process, you will get the `drush uli` to login into the admin area. You will see an article created. If you edit the article, you will see a new link "Drupal Canvas: Test" to edit this entity with the new Canvas UI.

### Usage
The most common commands in the development process are:
1. `ddev xb-site-install`: This will reinstall the site and enable a couple of commands. Very useful when you update Canvas and what to have a fresh installation.
2. `ddev xb-ui-build`: This will build the `canvas/ui` javascript application. Required whenever you update Canvas.
3. Tests and linting: The commands `xb-eslint`, `xb-fix`, `xb-phpcs`, `xb-phpstan` and `xb-phpunit` must be used before any commit to ensure code looks good and pass tests.
4. More commands with `ddev | grep xb-` and in the [ddev-drupal-xb-dev repo usage](https://github.com/drupal-canvas/ddev-drupal-xb-dev#usage).

Tip: Use `ddev help <command>` for additional information about the command and arguments available.

## Setting up you local manually
1. Clone Drupal 11 (preferably a clone for Git archeology: `git clone git@git.drupal.org:project/drupal.git` — Drupal >=11.4.8 is required, so also do: `git checkout 11.4.x`).
2. `cd drupal && git clone git@git.drupal.org:project/canvas.git modules/contrib/canvas`
3. `composer require drush/drush`
4. Install Canvas's dev dependencies into the host project (required for static analysis and tests): `cd modules/contrib/canvas && composer run install-dev-deps && cd -`
5. Add `$settings['extension_discovery_scan_tests'] = TRUE;` to the end of the `sites/default/settings.php` file (this allows hidden modules to be installed).
6.a Recommended: using Recipes to set up a standardized environment for development *and* testing:
```
php core/scripts/drupal install minimal
php core/scripts/drupal recipe modules/contrib/canvas/tests/fixtures/recipes/base
php core/scripts/drupal recipe modules/contrib/canvas/tests/fixtures/recipes/test_site
```
6.b If you prefer Drush and "Standard", and then subsequently manually installing `canvas_test_*` modules:
7. Build the front end: `cd modules/contrib/canvas/ui` and then either
    * With Node.js available: `npm install && npm run build`
    * With Docker available: `docker build --output dist .`
8. You can access Drupal Canvas at `/canvas` and start by creating your first Canvas Page!
9. If you're curious: look at the code, step through it with a debugger, and join us!
10. If you want to run *all* tests locally: `composer require drupal/simple_oauth:^6 jangregor/phpstan-prophecy league/openapi-psr7-validator devizzent/cebe-php-openapi --dev && composer update`

### During development

From the Canvas project root
```shell
# Runs all Canvas back-end (PHP) linting.
composer run lint

# Runs all other Canvas linting (TS, JS, CSS, YAML, OpenAPI, spelling).
npm run lint
```

(To see everything that's available: `composer run` and `npm run` will show you.)

When you add a setting to a `config_object` in a config schema, add it to [`docs/settings.md`](docs/settings.md). A unit test fails when one is missing.

# Core workarounds
Canvas works around some Drupal core bugs and missing core APIs. Mark each workaround with a single-line `@todo` in one of two forms:

- The core fix is in a released core version. Use the lowest core version that includes it, including a patch release for a backported fix (for example `>= 11.3.5`):
  `@todo When Canvas requires Drupal core >= 11.4: remove this decorator, https://www.drupal.org/i/3400181`
- The core fix is not released yet:
  `@todo When Drupal core includes https://www.drupal.org/i/2862699: remove this workaround`

Keep the action after the colon: remove, refactor to use `HookDependsOnModule`, simplify, convert to a `\LogicException`, and so on. When a core fix is released, change its `@todo`s from the second form to the first.

Prefer a workaround that asserts the core behavior it works around, so it fails when that behavior changes. Such an assert only detects a core fix that changes that behavior, so the workaround still needs its `@todo`. For example, `ComponentSourceManager::generateComponents()` asserts that a recipe does not claim to be syncing while it imports configuration. The core fix for that, https://www.drupal.org/i/3613607, added `RecipeRunner::isApplying()` and did not change `isSyncing()`, so the assert still passes on core versions with the fix.

When raising the minimum core version (`core_version_requirement` in `canvas.info.yml` and `drupal/core` in `composer.json`), these searches list the workarounds to revisit:
```shell
grep -rn '@todo When Canvas requires Drupal core >=' src modules config tests canvas.install canvas.module
grep -rn '@todo When Drupal core includes' src modules config tests canvas.install canvas.module
```

# Architectural Decision Records
When architectural decisions are made, they should be recorded in _ADRs_. To create an ADR:

1. Install <https://github.com/npryce/adr-tools> — see [installation instructions](https://github.com/npryce/adr-tools/blob/master/INSTALL.md).
2. From the root of this project: ```adr new This Is A New Decision```.


# Developer Tips & Tricks

## 1. Inspecting the rendered preview markup
There is a secret keyboard shortcut that is very helpful for debugging the HTML inside the iFrame.

If you press and hold the `V` key, the React app will 'disappear' until you release the `V` key.

If you press & hold the `V` key and then click on the iFrame (focusing into it),  then the V key can be released and the UI will remain hidden. Once hidden, it becomes much easier to use the browser's developer tools to inspect elements inside the iFrame.

You can then click (focus) outside the iFrame and tap the `V` key once more to return the UI.

## 2. Always start from a fresh start
1. Reinstall the site frequently (`ddev xb-site-install`).
2. If you're working with sqlite, delete the database frequently (`rm web/sites/default/.ht.sqlite`).
3. Build the UI frequently (`ddev xb-ui-build`).

# Releases

See `docs/release-process.md`.

# Frequent contributors: expert tips

1. When early in an MR and/or developing low-level functionality that is unlikely to affect end-to-end (E2E) tests,
   disable them by changing `_CANVAS_E2E_TESTS: true` to `false`.
2. _Please contribute more! 🙏_
