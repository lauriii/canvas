# GitLab CI

This project includes automated testing with GitLab CI, configured through
[.gitlab-ci.yml](../../.gitlab-ci.yml),.

Some jobs extend from the [drupal.org GitLab CI templates](https://git.drupalcode.org/project/gitlab_templates/-/blob/main/includes/include.drupalci.main.yml).

If you want to run a test locally exactly as it would be run in the CI, you can
do so by installing [gitlab-ci-local](https://github.com/firecow/gitlab-ci-local).
Then, run the following, replacing the job name where appropriate:

```shell
gitlab-ci-local \
        --remote-variables git@git.drupal.org:project/gitlab_templates=includes/include.drupalci.variables.yml=main \
        --variable="_GITLAB_TEMPLATES_REPO=project/gitlab_templates" "lint (php)"
```

## Tracked Files

Untracked and ignored files will not be synced inside isolated jobs, only tracked
files are synced, so remember to `git add` first.

## PHP assertions in the test web server

Drupal core 11.4.12 and later disable PHP assertions in the scaffolded
`.htaccess`. The CI web server setup removes that directive from the generated
test installation so the testing image's assertion settings remain effective.
Canvas's development-only OpenAPI request and response validation requires
assertions to be enabled in web requests, not just in the CLI running PHPUnit.
This adjustment only affects the CI test installation, not production sites.

## Automatic job retries

The `default` section of [.gitlab-ci.yml](../../.gitlab-ci.yml) retries a failed
job up to two times when:

- the runner fails (`runner_system_failure`), for example when Kubernetes
  terminates the pod because its node shuts down;
- the runner cannot reach an external dependency, such as the image registry
  (`runner_external_dependency_failure`);
- the script exits with code `100`, which Composer uses for network errors, for
  example a timeout while downloading from Packagist.

GitLab retries a job when either `retry:when` or `retry:exit_codes` matches. Do
not add `script_failure` to `retry:when`, because that retries every failed test.
Jobs that exceed their timeout are not retried, except the `playwright` job,
which also retries on `job_execution_timeout`. A job with its own `retry`
does not inherit these values, so it reuses them through the
`*retry-infrastructure` YAML anchor.

## Cypress E2E parallelization

The `cypress E2E` job runs the specs in `ui/tests/e2e/` across several parallel
nodes (`parallel:` in [.gitlab-ci.yml](../../.gitlab-ci.yml)).
[`ui/tests/support/parallel.js`](../../ui/tests/support/parallel.js) decides which
specs each node runs, balancing them by expected runtime rather than by count.

Because that script runs before the tests, it can't measure timings — instead it
reads an optional marker on the first line of a spec:

```js
// @canvas-ci weight=12
// @canvas-ci flaky
// @canvas-ci weight=13 flaky
```

- `weight=N` — the spec's relative runtime, one unit ≈ 30 seconds (default 1).
  Tag a spec once it runs longer than ~2 minutes so it is spread across nodes
  instead of stacking on one; seed the number from the spec's CI duration.
- `flaky` — the spec occasionally needs retries. Flaky specs are spread across
  nodes so their retries don't pile up, and the job auto-retries when one fails.
  The retry guard reads the tagged specs via
  [`flaky-specs.js`](../../ui/tests/support/flaky-specs.js), so this marker is the
  single source of truth — there is no separate flaky list in `.gitlab-ci.yml`.

The manual `cypress E2E (12)` jobs run the same specs on the Drupal 12 version
in `DRUPAL_CORE_NEXT_MAJOR`, with PHP 8.5. They are allowed to fail. Some dev
dependencies don't support Drupal 12 yet, so these jobs ignore their core
constraints. See also the [Drupal 12 Playwright jobs](playwright.md#drupal-12).

## Stale merge requests

The `stale merge requests` job runs
[`close-stale-merge-requests.js`](../../scripts/close-stale-merge-requests.js).
It processes open merge requests as follows:

- A merge request without activity for 60 days gets the `stale` label and a
  comment.
- A labeled merge request with new activity loses the label.
- A labeled merge request without activity for 30 more days is closed with a
  comment. Its issue is not changed.

Activity is the last update of the merge request or of its issue. The issue
number is the leading number of the source branch name. Merge requests are
skipped when their issue is `state::needsReview` or `state::rtbc`, and when
their source branch starts with `changeset-release/` or `renovate/`.

The job runs from a pipeline schedule on `1.x` with these variables:

- `CI_SCHEDULE_TYPE`: `stale-merge-requests`.
- `STALE_MRS_API_TOKEN`: a project access token with the `api` scope and at
  least the Developer role. Store it as a masked variable.
- Optional: `STALE_MRS_STALE_DAYS` (default `60`) and `STALE_MRS_CLOSE_DAYS`
  (default `30`).

A manual pipeline on `1.x` can run the job with `--dry-run`. It then prints
the merge requests it would label, remove the label from, or close, and changes nothing.

To preview locally:

```shell
CI_API_V4_URL=https://git.drupalcode.org/api/v4 CI_PROJECT_ID=19391 \
  node scripts/close-stale-merge-requests.js --dry-run
```

## Renovate review

The `renovate review` job runs
[`renovate-review.js`](../../scripts/renovate-review.js) in the scheduled
Renovate pipeline (`CI_SCHEDULE_TYPE`: `renovate`). It reviews each open merge
request from a `renovate/` branch that has no review comment yet, and whose
pipeline for its latest commit has finished. A merge request with a running
pipeline is reviewed by a later scheduled pipeline. The job is allowed to
fail.

The job uses these CI/CD variables:

- `OPENROUTER_CANVAS_RENOVATE`: an OpenRouter API key.
- `GITLAB_CI_RENOVATE_TOKEN`: the token the `renovate` job uses, to post the
  comments.

A manual pipeline on `1.x` can also run the job.

To preview locally, with `opencode` installed:

```shell
CI_API_V4_URL=https://git.drupalcode.org/api/v4 CI_PROJECT_ID=19391 \
  CI_PROJECT_URL=https://git.drupalcode.org/project/canvas \
  OPENROUTER_CANVAS_RENOVATE=<key> \
  node scripts/renovate-review.js --dry-run --merge-request <iid>
```

With `--dry-run`, the script prints the reviews instead of posting them.
