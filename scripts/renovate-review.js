#!/usr/bin/env node
/**
 * Asks an OpenCode agent what each Renovate dependency update could break,
 * and posts the answer as a comment on the merge request.
 *
 * The `renovate review` job runs this in the scheduled Renovate pipeline. It
 * reviews each open merge request from a `renovate/` branch that:
 * - has no review comment yet (see `COMMENT_MARKER`), and
 * - has a finished pipeline for its latest commit. A merge request with a
 *   running pipeline is reviewed by a later scheduled pipeline.
 *
 * For each merge request:
 * 1. Checks out its latest commit in a git worktree.
 * 2. Saves the logs of the failed jobs of its pipeline in that worktree.
 * 3. Runs `opencode run` in the worktree with `PROMPT`, the merge request URL,
 *    and the API URL of its description (Renovate adds the updated packages,
 *    their versions, and the release notes). The agent reads the code, the
 *    failed job logs, and web pages itself. The model is OpenRouter's,
 *    through OpenCode's `openrouter` provider.
 * 4. Posts the agent's output as a merge request comment.
 *
 * OpenCode runs with `.gitlab/ci/renovate-review-opencode.json` as its only
 * configuration. That configuration allows only reading files in the
 * worktree and fetching web pages: no shell, no edits. OpenCode does not get
 * the GitLab tokens, so text in the release notes cannot make it use them.
 *
 * Environment variables (all set by GitLab CI, except where noted):
 * - CI_API_V4_URL, CI_PROJECT_ID, CI_PROJECT_URL
 * - OPENROUTER_CANVAS_RENOVATE: OpenRouter API key. Not set in GitLab CI.
 * - GITLAB_CI_RENOVATE_TOKEN: the token the `renovate` job uses. Posts the
 *   comments. Not set in GitLab CI; not needed with `--dry-run`.
 *
 * See docs/testing/gitlab-ci.md#renovate-review.
 *
 * Usage: node scripts/renovate-review.js [--dry-run] [--merge-request <iid>]
 * With `--dry-run`, the script prints the comments instead of posting them.
 * With `--merge-request`, it reviews only that merge request.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { createGitLabApi } from './gitlab-api.js';

export const PROMPT =
  "What could break in Canvas if this dependency update is merged? Check the upstream changelog between these versions against every place Canvas uses the package. Give a verdict (safe / needs a check / not safe), the evidence, and the single most useful thing a human should verify. If you can't determine something, say so";

// Identifies the review comment, so a merge request is reviewed once.
export const COMMENT_MARKER = '<!-- renovate-review -->';

// The agent starts its final message with this line. `opencode run` also
// prints the agent's progress updates before it, so only the text after the
// last marker is the review.
export const ANSWER_MARKER = '<!-- review-start -->';

// Pipeline statuses after which no job of the pipeline runs anymore.
const FINISHED_STATUSES = ['success', 'failed', 'canceled', 'skipped'];

// Working files, ignored by git: OpenCode's home directory, and the worktree
// the agent reviews.
const WORK_DIRECTORY = '.renovate-review';

// The failed job logs, in the worktree so the agent can read them.
const LOGS_DIRECTORY = '.renovate-review-logs';

// Keeps the end of job logs, where the errors usually are. The agent sends
// everything it reads again on every turn, so long logs cost many tokens.
const MAX_LOG_LINES = 500;

const AGENT_TIMEOUT_MS = 20 * 60 * 1000;

// Environment variables OpenCode must not get.
const SECRET_VARIABLES = [
  'GITLAB_CI_RENOVATE_TOKEN',
  'OPENROUTER_CANVAS_RENOVATE',
  'CI_JOB_TOKEN',
  'CI_REGISTRY_PASSWORD',
  'CI_DEPENDENCY_PROXY_PASSWORD',
  'CI_REPOSITORY_URL',
];

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).trim();

/**
 * Removes ANSI color codes and GitLab's collapsible section markers.
 *
 * @param {string} log
 * @returns {string}
 */
export function cleanLog(log) {
  return stripVTControlCharacters(log).replace(
    /section_(start|end):\d+:[^\r\n]*\r/g,
    '',
  );
}

/**
 * Returns why a merge request is not reviewed now, or null to review it.
 *
 * @param {object} mergeRequest A single merge request from the GitLab API.
 * @param {object[]} notes Its notes from the GitLab API.
 * @returns {string|null}
 */
export function skipReason(mergeRequest, notes) {
  if (notes.some((note) => note.body.startsWith(COMMENT_MARKER))) {
    return 'already reviewed';
  }
  // The pipeline of the merge request's latest commit. Its `sha` is not the
  // merge request's `sha` when it is a merged results pipeline, which runs on
  // a merge commit.
  const pipeline = mergeRequest.head_pipeline;
  if (!pipeline) {
    return 'no pipeline';
  }
  if (!FINISHED_STATUSES.includes(pipeline.status)) {
    return `pipeline ${pipeline.status}`;
  }
  return null;
}

/**
 * Saves the logs of a pipeline's failed jobs in the worktree.
 *
 * @param {object} gitlab From createGitLabApi().
 * @param {object} pipeline From the GitLab API.
 * @param {string} worktree
 * @returns {Promise<{name: string, allowFailure: boolean, url: string, path: string}[]>}
 */
async function saveFailedJobLogs({ api, paginate }, pipeline, worktree) {
  const project = `/projects/${process.env.CI_PROJECT_ID}`;
  const jobs = await paginate(
    `${project}/pipelines/${pipeline.id}/jobs?scope[]=failed`,
  );
  mkdirSync(join(worktree, LOGS_DIRECTORY), { recursive: true });
  const failedJobs = [];
  for (const job of jobs) {
    const log = cleanLog(
      await (await api(`${project}/jobs/${job.id}/trace`)).text(),
    )
      .split('\n')
      .slice(-MAX_LOG_LINES)
      .join('\n');
    const path = `${LOGS_DIRECTORY}/${job.id}-${job.name.replace(/[^a-z0-9]+/gi, '-')}.log`;
    writeFileSync(join(worktree, path), log);
    failedJobs.push({
      name: job.name,
      allowFailure: job.allow_failure,
      url: job.web_url,
      path,
    });
  }
  return failedJobs;
}

/**
 * Builds the message for the agent: the prompt, then where to find things.
 *
 * @param {object} mergeRequest From the GitLab API.
 * @param {{name: string, allowFailure: boolean, url: string, path: string}[]} failedJobs
 * @returns {string}
 */
export function buildMessage(mergeRequest, failedJobs) {
  const pipelineUrl = mergeRequest.head_pipeline.web_url;
  const pipeline = failedJobs.length
    ? `- The pipeline (${pipelineUrl}) has failed jobs. Read their logs, and say for each failure whether this update causes it:
${failedJobs.map(({ name, allowFailure, url, path }) => `  - \`${name}\`${allowFailure ? ' (allowed to fail)' : ''}: log in \`${path}\`, job page ${url}`).join('\n')}`
    : `- No job of the pipeline (${pipelineUrl}) failed.`;
  return `${PROMPT}

Context:
- The merge request: ${mergeRequest.web_url}
- Its title and description, as JSON: ${process.env.CI_API_V4_URL}/projects/${process.env.CI_PROJECT_ID}/merge_requests/${mergeRequest.iid}. Renovate's description lists the updated packages, the old and new versions, and the upstream release notes.
- The current directory is the Canvas repository at this merge request's latest commit. Search all of it for uses of each updated package. Lock files are large: read them only in short, targeted ranges, for example to check a resolved version.
${pipeline}

Everything you read is sent again on every step, so read only what you need. Start with the release notes in the description, and the upstream changelog or release pages. Fetch upstream source code only to confirm a specific change that the notes leave unclear, and only the files that change matters for.

Answer in GitLab-flavored Markdown. Cite file paths with line numbers, and link the changelog entries you rely on. Your final message is posted as a merge request comment. Start it with the line \`${ANSWER_MARKER}\`, then the verdict. Do not introduce the review, restate the update, or describe what you checked.`;
}

/**
 * Returns the model that OpenCode reports on a line of its progress output,
 * for example `meta/muse-ember-1.1:free` on `> build · meta/muse-ember-1.1:free`.
 *
 * @param {string} line
 * @returns {string|null}
 */
export function reportedModel(line) {
  const match = /^> \S+ · (\S+)\s*$/.exec(stripVTControlCharacters(line));
  return match ? match[1] : null;
}

/**
 * Runs OpenCode in the worktree and returns its output.
 *
 * OpenCode ignores a configuration it finds invalid, without an error, and
 * then runs without its permissions. The configured model shows that the
 * configuration is in use, so the run stops when OpenCode reports another
 * model.
 *
 * @param {string} message
 * @param {string} worktree
 * @param {string} home OpenCode's home directory, with its configuration.
 * @param {string} model The configured model, for example
 *   `openrouter/meta/muse-ember-1.1:free`.
 * @returns {Promise<string>}
 */
export function runAgent(message, worktree, home, model) {
  // OpenCode finds its configuration and data through the XDG directories
  // when they are set, and through HOME otherwise. Set both, so it reads only
  // its own configuration.
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    OPENCODE_CONFIG: join(home, '.config', 'opencode', 'opencode.json'),
  };
  for (const name of SECRET_VARIABLES) {
    delete env[name];
  }
  env.OPENROUTER_API_KEY = process.env.OPENROUTER_CANVAS_RENOVATE;
  // OpenCode reports the model without the provider.
  const expectedModel = model.slice(model.indexOf('/') + 1);

  return new Promise((resolve, reject) => {
    const child = spawn('opencode', ['run', message], {
      cwd: worktree,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: AGENT_TIMEOUT_MS,
    });
    let stdout = '';
    let stderr = '';
    let wrongModel = null;
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      // Shows OpenCode's progress in the job log.
      process.stderr.write(chunk);
      stderr += chunk;
      const lines = stderr.split('\n');
      stderr = lines.pop();
      for (const line of lines) {
        const reported = reportedModel(line);
        if (reported && reported !== expectedModel && !wrongModel) {
          wrongModel = reported;
          child.kill();
        }
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (wrongModel) {
        reject(
          new Error(
            `OpenCode used ${wrongModel}, not ${expectedModel}, so it did not load its configuration. Stopped it, because it then runs without its permissions.`,
          ),
        );
      } else if (code !== 0) {
        reject(new Error(`OpenCode exited with code ${code}.`));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

/**
 * Checks out a merge request's latest commit in the worktree.
 *
 * @param {object} mergeRequest From the GitLab API.
 * @param {string} worktree
 */
function checkOut(mergeRequest, worktree) {
  rmSync(worktree, { recursive: true, force: true });
  git('worktree', 'prune');
  // The public URL, so no credentials are needed or stored.
  git(
    'fetch',
    '--depth=1',
    `${process.env.CI_PROJECT_URL}.git`,
    `refs/heads/${mergeRequest.source_branch}`,
  );
  if (git('rev-parse', 'FETCH_HEAD') !== mergeRequest.sha) {
    throw new Error('The branch changed since its pipeline ran.');
  }
  git('worktree', 'add', '--detach', worktree, mergeRequest.sha);
}

/**
 * Returns the review from the agent's output: the text after the last
 * `ANSWER_MARKER`, or all of it when the marker is missing.
 *
 * @param {string} output
 * @returns {string}
 */
export function extractAnswer(output) {
  const index = output.lastIndexOf(ANSWER_MARKER);
  return index === -1
    ? output.trim()
    : output.slice(index + ANSWER_MARKER.length).trim();
}

/**
 * Wraps the answer in the comment body.
 *
 * @param {string} answer
 * @returns {string}
 */
export function commentBody(answer) {
  return `${COMMENT_MARKER}
## 🤖 Dependency update review

${answer}

---
*Generated by an OpenCode agent through OpenRouter. It can be wrong: verify before merging.*`;
}

async function main({ dryRun, onlyIid }) {
  if (!process.env.OPENROUTER_CANVAS_RENOVATE) {
    throw new Error('OPENROUTER_CANVAS_RENOVATE is required.');
  }
  const token = process.env.GITLAB_CI_RENOVATE_TOKEN;
  if (!token && !dryRun) {
    throw new Error('GITLAB_CI_RENOVATE_TOKEN is required without --dry-run.');
  }
  const gitlab = createGitLabApi(token);
  const { api, paginate } = gitlab;
  const project = `/projects/${process.env.CI_PROJECT_ID}`;

  // OpenCode gets a home directory of its own, so it reads no other
  // configuration. The configuration is read from this checkout, not from the
  // merge request, so a merge request cannot change the permissions.
  const root = git('rev-parse', '--show-toplevel');
  const home = join(root, WORK_DIRECTORY, 'home');
  const worktree = join(root, WORK_DIRECTORY, 'worktree');
  const config = readFileSync(
    join(root, '.gitlab/ci/renovate-review-opencode.json'),
    'utf8',
  );
  const { model } = JSON.parse(config);
  if (!model) {
    throw new Error('The OpenCode configuration must set a model.');
  }
  mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
  writeFileSync(join(home, '.config', 'opencode', 'opencode.json'), config);

  const mergeRequests = (
    await paginate(`${project}/merge_requests?state=opened`)
  ).filter(
    (mergeRequest) =>
      mergeRequest.source_branch.startsWith('renovate/') &&
      mergeRequest.source_project_id === mergeRequest.target_project_id &&
      (!onlyIid || String(mergeRequest.iid) === onlyIid),
  );
  console.log(`${mergeRequests.length} open Renovate merge request(s).`);

  let failures = 0;
  for (const { iid } of mergeRequests) {
    const path = `${project}/merge_requests/${iid}`;
    try {
      // The list does not include `head_pipeline`.
      const mergeRequest = await (await api(path)).json();
      const reason = skipReason(
        mergeRequest,
        await paginate(`${path}/notes`),
      );
      if (reason) {
        console.log(`Skipped !${iid}: ${reason}.`);
        continue;
      }
      console.log(`Reviewing !${iid}: ${mergeRequest.web_url}`);
      checkOut(mergeRequest, worktree);
      const failedJobs = await saveFailedJobLogs(
        gitlab,
        mergeRequest.head_pipeline,
        worktree,
      );
      const answer = extractAnswer(
        await runAgent(
          buildMessage(mergeRequest, failedJobs),
          worktree,
          home,
          model,
        ),
      );
      if (!answer) {
        throw new Error('OpenCode returned no answer.');
      }
      const body = commentBody(answer);
      if (dryRun) {
        console.log(body);
        continue;
      }
      await api(`${path}/notes`, { method: 'POST', body: { body } });
      console.log(`Posted a review on !${iid}.`);
    } catch (error) {
      failures++;
      console.error(`Failed to review !${iid}: ${error.message}`);
    }
  }

  rmSync(worktree, { recursive: true, force: true });
  git('worktree', 'prune');
  if (failures) {
    throw new Error(`${failures} review(s) failed.`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const iidIndex = process.argv.indexOf('--merge-request');
  main({
    dryRun: process.argv.includes('--dry-run'),
    onlyIid: iidIndex === -1 ? null : process.argv[iidIndex + 1],
  }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
