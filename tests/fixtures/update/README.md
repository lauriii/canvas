<!-- @cspell:ignore VARCHAR -->
# Updating the database dumps

**NOTE**: You might want to do this using MySQL, as MariaDB doesn't really use JSON columns, which will affect how inputs
are stored. See point 6) in _Creating a new dump_.

If you want to know more about MariaDB JSON datatype, see https://mariadb.com/docs/server/reference/data-types/string-data-types/json.

### Creating a new dump

1) Checkout the version of Drupal core to update from
2) Checkout the version of Drupal Canvas to update from
3) Setup the site with data that needs updating - this could be something like so
```
# Install minimal
drush si minimal -y
# Apply the base recipe
drush recipe modules/contrib/canvas/tests/fixtures/recipes/base
# Apply the test site recipe
drush recipe modules/contrib/canvas/tests/fixtures/recipes/test_site
# Clear cache
drush cr
# Enable all db driver modules
drush en -y pgsql sqlite mysql
# Enable canvas_stark theme
drush then canvas_stark
# Enable some test modules as required
drush en -y canvas_test_code_components canvas_test_sdc
# Uninstall modules that are deleted in HEAD
drush pm-uninstall -y canvas_dev_standard
```
4) Create any content or config as needed. Usually you will prefer to start with `bare` in an update path test though and append to it. So: try to resist.
5) Use core's db-tools to export a new dump
```
php core/scripts/db-tools.php dump-database-d8-mysql > modules/contrib/canvas/tests/fixtures/update/drupal-11.3.0-with-canvas-1.0.0-alpha1.bare.php
```
6) The DB dump tool doesn't correctly dump JSON fields - open the file from step 5 and make the following edits - search for all instances as there will be two for each field - one for the data table and one for the revision

**Before**
```php
'{field_name}_inputs' => [
  'type' => 'json',
  'not null' => FALSE,
  'length' => 100,
],
```
**After**
```php
'{field_name}_inputs' => [
  'description' => 'The input for this component instance in the component tree.',
  'type' => 'json',
  'pgsql_type' => 'jsonb',
  'mysql_type' => 'json',
  'sqlite_type' => 'json',
  'not null' => FALSE,
],
```
7) gzip the resultant file

```
gzip modules/contrib/canvas/tests/fixtures/update/drupal-11.3.0-with-canvas-1.0.0-alpha1.bare.php
```

### Updating an existing dump

1) Drop your database (take a backup first if you need it)
```
drush sql-drop -y
```
2) Gunzip the data dump
```
gunzip modules/contrib/canvas/tests/fixtures/update/drupal-11.3.0-with-canvas-1.0.0-alpha1.bare.php.gz
```
3) Import the dump
```
php core/scripts/db-tools.php import modules/contrib/canvas/tests/fixtures/update/drupal-11.3.0-with-canvas-1.0.0-alpha1.bare.php
```
4) Repeat steps 4-7 from the _Creating a new dump_ section

### Moving a dump to a newer Drupal core version

The dumps must start from a Drupal core version that every supported core
version can update from. Drupal 12 only updates sites from Drupal 11.3 or later,
and it no longer has the Claro theme. The dumps were moved from Drupal 11.2 to
Drupal 11.3.0 like this, keeping the Canvas version and its data unchanged:

1) Set up the new core version with the Canvas version in the dump's file name,
   for example `git archive 1.2.0` into `modules/contrib/canvas`. Add
   `$settings['extension_discovery_scan_tests'] = TRUE;` to `settings.php`, so
   the Canvas test modules are found. Install `justinrainbow/json-schema`
   6.6.3, the version that the Drupal 11.3.0 release locks. Canvas 1.2.0
   disables the image components of `canvas_test_sdc` with json-schema 6.9.0 or
   later, see https://www.drupal.org/project/canvas/issues/3591629.
```
composer update justinrainbow/json-schema --with=justinrainbow/json-schema:6.6.3
```
2) Import the dump, as in steps 1-3 of _Updating an existing dump_
3) Run core's updates, and check that no Canvas update is pending, as the Canvas
   updates are what the tests check
```
drush updatedb:status
drush updatedb -y
```
4) Switch the admin theme to Stark and uninstall Claro, which Drupal 12 removed
```
drush config:set system.theme admin stark -y
drush theme:uninstall claro -y
```
5) Delete the `body` fields. Drupal 12 only updates sites with
   `text_with_summary` fields when the contributed text_with_summary module is
   installed, which needs Drupal 11.5 or later. Core's 11.3 dumps have no such
   fields either.
```
drush php:eval 'foreach (["node.body", "block_content.body"] as $id) { \Drupal\field\Entity\FieldStorageConfig::load($id)?->delete(); } field_purge_batch(1000);'
```
6) Repeat steps 5-7 from the _Creating a new dump_ section, and rename the file
   to the new core version

### Troubleshooting

If you receive this error during import

```
In PdoTrait.php line 115:

  SQLSTATE[42000]: Syntax error or access violation: 1064 You have an error in your SQL syntax;
  check the manual that corresponds to your MySQL server version for the right syntax to use nea
  r 'NULL DEFAULT NULL,
  "field_canvas_demo_label" VARCHAR(255) NULL DEFAULT NULL,
  PRIMA' at line 13
```

It likely means step 6 from the _Creating a new dump_ section was not done properly - perform that step on the .php file and try again.
