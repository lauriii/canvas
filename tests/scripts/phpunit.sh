#!/bin/bash
set -eo pipefail

# cspell:ignore getconf NPROCESSORS ONLN PSQL PGPASSWORD

# Function to set variable only if not already set
set_if_unset() {
    local var_name="$1"
    local var_value="$2"
    if [[ -z "${!var_name:-}" ]]; then
        export "$var_name"="$var_value"
    fi
}

# Function to load env file
load_env_file() {
    local file="$1"
    if [[ ! -f "$file" ]]; then
        return 0
    fi

    while IFS='=' read -r key value || [[ -n "$key" ]]; do
        # Skip comments and empty lines.
        if [[ "$key" =~ ^[[:space:]]*# ]] || [[ -z "$key" ]]; then
            continue
        fi

        key="${key#"${key%%[^[:space:]]*}"}"
        key="${key%"${key##*[^[:space:]]}"}"
        value="${value#"${value%%[^[:space:]]*}"}"
        value="${value%"${value##*[^[:space:]]}"}"

        # Strip matching surrounding quotes.
        if [[ "$value" == \'*\' ]] || [[ "$value" == \"*\" ]]; then
            value="${value:1:${#value}-2}"
        fi

        if [[ -n "$key" ]]; then
            set_if_unset "$key" "$value"
        fi
    done < "$file"
}

# Handle --help.
for arg in "$@"; do
  if [[ "$arg" == "--help" || "$arg" == "-h" ]]; then
    cat <<'EOF'
Usage: composer run phpunit [-- [OPTIONS]]

Runs all tests in the module via Drupal core's run-tests.sh (parallel).
Single .php files are run directly via phpunit.

Examples:
  composer run phpunit
  composer run phpunit -- --types PHPUnit-Unit
  composer run phpunit -- modules/canvas/oauth
  composer run phpunit -- tests/src/Kernel/PropExpressionKernelTest.php
  composer run phpunit -- tests/src/Kernel/PropExpressionKernelTest.php --filter testLabel

Options passed through to run-tests.sh (parallel mode):
  --types <type>    Limit to a test type. Values:
                      PHPUnit-Unit
                      PHPUnit-Kernel
                      PHPUnit-Functional
                    On Drupal 12 and later, these are converted to the
                    new names (unit, kernel, functional).
  <directory>       Run tests in a specific directory (parallel via run-tests.sh)

Options passed through to phpunit directly (single-file mode):
  <file.php>        Run a single test file
  --filter <name>   Run a single test method (requires a .php file argument)

Environment:
  Copy .env.defaults to .env and edit to override environment variables
  such as SIMPLETEST_BASE_URL, SIMPLETEST_DB, DRUPAL_TEST_CONCURRENCY.
  DRUPAL_TEST_CONCURRENCY defaults to the number of CPUs available: the
  container's CPU quota if it has one, otherwise the online CPUs.

With DDEV:
  ddev exec -d /var/www/html/modules/contrib/canvas composer run phpunit
EOF
    exit 0
  fi
done

# Load defaults, then overrides.
set -a
load_env_file ".env"
load_env_file ".env.defaults"
set +a

# Ensure test results can be written.
DRUPAL_WEB_ROOT=$(realpath "$(pwd)/../../../")
mkdir -p test-results
if [ -n "$DRUPAL_TEST_WEBSERVER_USER" ]; then
  sudo chown "$DRUPAL_TEST_WEBSERVER_USER" test-results
fi

# Parse args: .php files run via phpunit directly; directories become --directory
# for run-tests.sh (parallel); everything else passes through.
PHPUNIT_DIRECT_FILE=""
DIRECTORY="$(pwd)"
PASSTHROUGH_ARGS=()
for arg in "$@"; do
  if [[ "$arg" == *.php ]]; then
    [[ "$arg" != /* ]] && arg="$(pwd)/$arg"
    PHPUNIT_DIRECT_FILE="$arg"
  elif [[ -d "$arg" ]]; then
    [[ "$arg" != /* ]] && arg="$(pwd)/$arg"
    DIRECTORY="$arg"
  else
    PASSTHROUGH_ARGS+=("$arg")
  fi
done

if [ -n "$PHPUNIT_DIRECT_FILE" ]; then
  exec php "$DRUPAL_WEB_ROOT/vendor/bin/phpunit" --configuration "$(pwd)" "$PHPUNIT_DIRECT_FILE" "${PASSTHROUGH_ARGS[@]}"
fi

# Prints the number of CPUs this process may use: the cgroup CPU quota when a
# container sets one, otherwise the number of online CPUs. Inside a container,
# getconf reports the host's CPUs, not the container's share.
available_cpus() {
  local cpus quota period
  cpus=$(getconf _NPROCESSORS_ONLN)
  if [ -r /sys/fs/cgroup/cpu.max ]; then
    # cgroup v2: "<quota> <period>", or "max <period>" without a quota.
    read -r quota period < /sys/fs/cgroup/cpu.max
  elif [ -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us ] && [ -r /sys/fs/cgroup/cpu/cpu.cfs_period_us ]; then
    # cgroup v1: a quota of -1 means no quota.
    quota=$(cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us)
    period=$(cat /sys/fs/cgroup/cpu/cpu.cfs_period_us)
  fi
  if [[ "$quota" =~ ^[0-9]+$ ]] && [[ "$period" =~ ^[0-9]+$ ]] && [ "$period" -gt 0 ]; then
    # Round up, and never exceed the online CPUs.
    quota=$(( (quota + period - 1) / period ))
    [ "$quota" -ge 1 ] && [ "$quota" -lt "$cpus" ] && cpus=$quota
  fi
  echo "$cpus"
}

CONCURRENCY="${DRUPAL_TEST_CONCURRENCY:-$(available_cpus)}"

DRUPAL_VERSION=$(sed -n "s/.*const VERSION = '\([^']*\)'.*/\1/p" "$DRUPAL_WEB_ROOT/core/lib/Drupal.php")
DRUPAL_MINOR=$(echo "$DRUPAL_VERSION" | cut -d. -f1,2)
DRUPAL_MAJOR=$(echo "$DRUPAL_VERSION" | cut -d. -f1)

# Converts old test type names to the ones Drupal 12 uses, like "PHPUnit-Unit"
# to "unit" and "PHPUnit-FunctionalJavascript" to "functional-javascript".
# Drupal 11 only accepts the old names when --directory is used, which this
# script always does.
# @see https://www.drupal.org/project/drupal/issues/3581399
convert_test_types() {
  echo "$1" | sed -e 's/PHPUnit-//g' -e 's/\([a-z]\)\([A-Z]\)/\1-\2/g' | tr '[:upper:]' '[:lower:]'
}

# @todo Remove this, and use the new test type names everywhere, once Canvas requires Drupal 12.
if [ "$DRUPAL_MAJOR" -ge 12 ]; then
  for i in "${!PASSTHROUGH_ARGS[@]}"; do
    if [[ "${PASSTHROUGH_ARGS[$i]}" == *PHPUnit-* ]]; then
      PASSTHROUGH_ARGS[$i]=$(convert_test_types "${PASSTHROUGH_ARGS[$i]}")
    fi
  done
fi

RUN_TESTS_ARGS=(
  php "$DRUPAL_WEB_ROOT/core/scripts/run-tests.sh"
  --php "$(command -v php)"
  --url "$SIMPLETEST_BASE_URL"
  --dburl "$SIMPLETEST_DB"
  --sqlite "/tmp/run-tests.sqlite"
  # @see https://stackoverflow.com/a/64571679
  --concurrency "$CONCURRENCY"
  --color
  --verbose
  --xml "$(pwd)/test-results"
  --directory "$DIRECTORY"
  "${PASSTHROUGH_ARGS[@]}"
)

# This can be removed when we stop supporting 11.2, --phpunit-configuration
# isn't an option until 11.3.
if [[ "$DRUPAL_MINOR" != "11.2" ]]; then
  PHPUNIT_CONFIGURATION="$(pwd)"
  # Some tests need contrib projects that don't support Drupal 12 yet: the
  # canvas_ai, canvas_headless and canvas_oauth submodules, which declare only
  # Drupal 11 compatibility, and the TMGMT and Search API integrations. On
  # Drupal 12, a copy of the PHPUnit configuration excludes their test groups.
  # The copy is in this directory, so its relative paths work.
  # @todo Remove each group once its contrib dependencies support Drupal 12.
  if [[ "$DRUPAL_MAJOR" -ge 12 ]]; then
    SOURCE_CONFIGURATION="phpunit.xml"
    [[ -f "$SOURCE_CONFIGURATION" ]] || SOURCE_CONFIGURATION="phpunit.xml.dist"
    PHPUNIT_CONFIGURATION="$(pwd)/phpunit.drupal12.xml"
    {
      sed '/<\/phpunit>/d' "$SOURCE_CONFIGURATION"
      printf '%s\n' \
        '    <groups>' \
        '        <exclude>' \
        '            <group>canvas_ai</group>' \
        '            <group>canvas_headless</group>' \
        '            <group>canvas_oauth</group>' \
        '            <group>canvas_search_api</group>' \
        '            <group>canvas_tmgmt</group>' \
        '        </exclude>' \
        '    </groups>' \
        '</phpunit>'
    } > "$PHPUNIT_CONFIGURATION"
  fi
  RUN_TESTS_ARGS+=(--phpunit-configuration "$PHPUNIT_CONFIGURATION")
fi

# If the database is PostgreSQL pre-create the pg_trgm extension in template1
# so that all test databases cloned from it inherit it automatically. Without
# this, each parallel test worker calls CREATE EXTENSION IF NOT EXISTS pg_trgm
# during Drupal's kernel test installer setup. The IF NOT EXISTS guard is not
# atomic in PostgreSQL, so two workers can both pass the existence check before
# either has committed, causing a unique constraint violation on
# pg_extension_name_index and a random test failure unrelated to the code
# under test.
if [[ "$SIMPLETEST_DB" == pgsql://* ]]; then
  DB_USER=$(echo "$SIMPLETEST_DB" | sed -n 's|pgsql://\([^:@]*\).*|\1|p')
  DB_PASS=$(echo "$SIMPLETEST_DB" | sed -n 's|pgsql://[^:@]*:\([^@]*\)@.*|\1|p')
  DB_HOST=$(echo "$SIMPLETEST_DB" | sed -n 's|pgsql://[^@]*@\([^:/]*\).*|\1|p')
  DB_PORT=$(echo "$SIMPLETEST_DB" | sed -n 's|pgsql://[^@]*@[^:]*:\([0-9]*\)/.*|\1|p')
  DB_NAME=$(echo "$SIMPLETEST_DB" | sed -n 's|pgsql://[^@]*@[^/]*/\([^?]*\).*|\1|p')

  PSQL_ARGS=(-U "$DB_USER" -h "${DB_HOST:-localhost}")
  [[ -n "$DB_PORT" ]] && PSQL_ARGS+=(-p "$DB_PORT")

  # Create in template1 so future databases inherit it, and also in the actual
  # test database since Drupal kernel tests share an existing database with table
  # prefixes rather than creating new databases. Without the latter, all parallel
  # workers race to run CREATE EXTENSION IF NOT EXISTS pg_trgm in the same
  # database simultaneously, hitting a PostgreSQL unique constraint violation.
  PGPASSWORD="$DB_PASS" psql "${PSQL_ARGS[@]}" -c "CREATE EXTENSION IF NOT EXISTS pg_trgm;" template1
  PGPASSWORD="$DB_PASS" psql "${PSQL_ARGS[@]}" -d "$DB_NAME" -c "CREATE EXTENSION IF NOT EXISTS pg_trgm;"
fi

echo "Running with $CONCURRENCY parallel workers"

if [ -z "$DRUPAL_TEST_WEBSERVER_USER" ]; then
  "${RUN_TESTS_ARGS[@]}"
else
  sudo -E -u "$DRUPAL_TEST_WEBSERVER_USER" "${RUN_TESTS_ARGS[@]}"
fi
