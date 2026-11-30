#!/usr/bin/env node
/**
 * Labels inactive merge requests as stale, and closes them if they stay
 * inactive.
 *
 * For each open merge request:
 * 1. Its last activity is the most recent `updated_at` of the merge request
 *    and of its issue. The issue number is the leading number of the source
 *    branch name, for example `3592433-fix-flaky-test`.
 * 2. Merge requests are skipped when their issue is in a state that waits for
 *    a reviewer or maintainer (see `WAITING_ISSUE_STATES`), or when their
 *    source branch is created by a bot (see `SKIPPED_BRANCH_PREFIXES`).
 * 3. A merge request without activity for `STALE_MRS_STALE_DAYS` gets the
 *    `STALE_LABEL` label and a comment.
 * 4. A labeled merge request with activity after the label was added (a
 *    comment, a push, or an issue update) loses the label.
 * 5. A labeled merge request without activity for `STALE_MRS_CLOSE_DAYS`
 *    after the label was added gets a comment and is closed. Its issue is not
 *    changed.
 *
 * Environment variables (all set by GitLab CI, except where noted):
 * - CI_API_V4_URL, CI_PROJECT_ID
 * - STALE_MRS_API_TOKEN: project access token with the `api` scope and at
 *   least the Developer role. Not set in GitLab CI; required unless
 *   `--dry-run` is passed.
 * - STALE_MRS_STALE_DAYS: days without activity before the label is added.
 *   Defaults to 60.
 * - STALE_MRS_CLOSE_DAYS: days without activity after the label is added
 *   before the merge request is closed. Defaults to 30.
 *
 * See docs/testing/gitlab-ci.md#stale-merge-requests.
 *
 * Usage: node scripts/close-stale-merge-requests.js [--dry-run]
 * With `--dry-run`, the script only prints what it would do.
 */
import { fileURLToPath } from 'node:url';

import { createGitLabApi } from './gitlab-api.js';

export const STALE_LABEL = 'stale';

// Issue states where the next step is up to a reviewer or maintainer, not the
// merge request author.
export const WAITING_ISSUE_STATES = ['state::needsReview', 'state::rtbc'];

// The `version packages` job and Renovate update these merge requests.
export const SKIPPED_BRANCH_PREFIXES = ['changeset-release/', 'renovate/'];

// The comment added together with the label updates the merge request a few
// seconds after the label event. Activity within this margin is not counted.
const LABEL_ACTIVITY_MARGIN_MS = 10 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the issue number from a source branch name, or null.
 *
 * @param {string} branch
 * @returns {number|null}
 */
export function issueNumber(branch) {
  const match = /^(\d+)-/.exec(branch);
  return match ? Number(match[1]) : null;
}

/**
 * Decides what to do with one merge request.
 *
 * @param {object} mergeRequest A merge request from the GitLab API.
 * @param {object|null} issue Its issue from the GitLab API, if any.
 * @param {Date|null} labeledAt When the stale label was last added, if any.
 * @param {Date} now
 * @param {{staleDays: number, closeDays: number}} config
 * @returns {'skip'|'label'|'removeLabel'|'close'}
 */
export function decide(mergeRequest, issue, labeledAt, now, config) {
  const isLabeled = mergeRequest.labels.includes(STALE_LABEL);
  const isSkipped =
    SKIPPED_BRANCH_PREFIXES.some((prefix) =>
      mergeRequest.source_branch.startsWith(prefix),
    ) ||
    (issue?.state === 'opened' &&
      issue.labels.some((label) => WAITING_ISSUE_STATES.includes(label)));
  if (isSkipped) {
    return isLabeled ? 'removeLabel' : 'skip';
  }

  const lastActivity = Math.max(
    Date.parse(mergeRequest.updated_at),
    issue ? Date.parse(issue.updated_at) : 0,
  );

  if (isLabeled) {
    // A label added by a person, or one whose event is missing, counts from
    // the last activity.
    const labelTime = labeledAt?.getTime() ?? lastActivity;
    if (lastActivity > labelTime + LABEL_ACTIVITY_MARGIN_MS) {
      return 'removeLabel';
    }
    return now.getTime() - labelTime >= config.closeDays * DAY_MS
      ? 'close'
      : 'skip';
  }

  return now.getTime() - lastActivity >= config.staleDays * DAY_MS
    ? 'label'
    : 'skip';
}

export function staleComment(config) {
  return `This merge request has had no activity for ${config.staleDays} days, so it is labeled ~${STALE_LABEL}.

It will be closed in ${config.closeDays} days if there is still no activity. To keep it open, push a commit, add a comment, or update the issue. Closing it does not change the issue.`;
}

export function closeComment(config) {
  return `This merge request is closed because it had no activity for ${config.closeDays} days after it was labeled ~${STALE_LABEL}.

The issue is not changed. To continue this work, reopen this merge request or open a new one.`;
}

function numberFromEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${name} must be a positive integer, got "${value}".`);
  }
  return number;
}

async function main({ dryRun }) {
  const token = process.env.STALE_MRS_API_TOKEN;
  if (!token && !dryRun) {
    throw new Error('STALE_MRS_API_TOKEN is required without --dry-run.');
  }
  const config = {
    staleDays: numberFromEnv('STALE_MRS_STALE_DAYS', 60),
    closeDays: numberFromEnv('STALE_MRS_CLOSE_DAYS', 30),
  };
  const { api, paginate } = createGitLabApi(token);
  const project = `/projects/${process.env.CI_PROJECT_ID}`;
  const now = new Date();

  const mergeRequests = await paginate(
    `${project}/merge_requests?state=opened`,
  );
  console.log(
    `${mergeRequests.length} open merge request(s). Stale after ${config.staleDays} days, closed ${config.closeDays} days later.${dryRun ? ' Dry run.' : ''}`,
  );

  const issues = new Map();
  async function fetchIssue(number) {
    if (!issues.has(number)) {
      const response = await api(`${project}/issues/${number}`, {
        allowNotFound: true,
      });
      issues.set(number, response ? await response.json() : null);
    }
    return issues.get(number);
  }

  async function fetchLabeledAt(mergeRequest) {
    const events = await paginate(
      `${project}/merge_requests/${mergeRequest.iid}/resource_label_events`,
    );
    const added = events.filter(
      (event) => event.action === 'add' && event.label?.name === STALE_LABEL,
    );
    return added.length ? new Date(added.at(-1).created_at) : null;
  }

  async function comment(mergeRequest, body) {
    await api(`${project}/merge_requests/${mergeRequest.iid}/notes`, {
      method: 'POST',
      body: { body },
    });
  }

  async function updateMergeRequest(mergeRequest, body) {
    await api(`${project}/merge_requests/${mergeRequest.iid}`, {
      method: 'PUT',
      body,
    });
  }

  const counts = { label: 0, removeLabel: 0, close: 0 };
  for (const mergeRequest of mergeRequests) {
    const number = issueNumber(mergeRequest.source_branch);
    const issue = number ? await fetchIssue(number) : null;
    const labeledAt = mergeRequest.labels.includes(STALE_LABEL)
      ? await fetchLabeledAt(mergeRequest)
      : null;
    const action = decide(mergeRequest, issue, labeledAt, now, config);
    if (action === 'skip') {
      continue;
    }
    counts[action]++;
    console.log(`${action}: !${mergeRequest.iid} ${mergeRequest.web_url}`);
    if (dryRun) {
      continue;
    }
    if (action === 'label') {
      // Comment first, so the label event is the last update.
      await comment(mergeRequest, staleComment(config));
      await updateMergeRequest(mergeRequest, { add_labels: STALE_LABEL });
    } else if (action === 'removeLabel') {
      await updateMergeRequest(mergeRequest, { remove_labels: STALE_LABEL });
    } else if (action === 'close') {
      await comment(mergeRequest, closeComment(config));
      await updateMergeRequest(mergeRequest, { state_event: 'close' });
    }
  }

  console.log(
    `${dryRun ? 'Would label' : 'Labeled'} ${counts.label}, ${dryRun ? 'would remove the label from' : 'removed the label from'} ${counts.removeLabel}, ${dryRun ? 'would close' : 'closed'} ${counts.close} merge request(s).`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main({ dryRun: process.argv.includes('--dry-run') }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
