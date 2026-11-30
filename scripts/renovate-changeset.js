#!/usr/bin/env node
/**
 * Writes a changeset for a Renovate branch.
 *
 * Renovate runs this as a `postUpgradeTasks` command (see renovate.json),
 * after it updates the files and before it commits them. The script compares
 * each changed `packages/<name>/package.json` with `HEAD`:
 * - A public package with changed `dependencies`, `peerDependencies`, or
 *   `optionalDependencies` gets a patch bump.
 * - A public package with only other changes (for example `devDependencies`)
 *   gets an empty changeset, so the `changesets` CI job passes without a
 *   release.
 * - Private packages are never versioned, so they are skipped.
 *
 * The changeset file name is derived from the branch name, so a rerun on the
 * same branch overwrites the file.
 *
 * Renovate runs this in its own container without `npm ci`, so the script
 * uses only Node.js built-ins.
 *
 * See .changeset/README.md.
 *
 * Usage: node scripts/renovate-changeset.js <branch-name>
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RUNTIME_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
];

const branch = process.argv[2];
if (!branch) {
  console.error('Usage: node scripts/renovate-changeset.js <branch-name>');
  process.exit(1);
}

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).trim();

const root = git('rev-parse', '--show-toplevel');
const changedManifests = git('diff', '--name-only', 'HEAD')
  .split('\n')
  .filter((path) => /^packages\/[^/]+\/package\.json$/.test(path));

const releases = new Map();
const updates = new Set();
let publicPackageChanged = false;

for (const path of changedManifests) {
  const after = JSON.parse(readFileSync(join(root, path), 'utf8'));
  if (after.private === true) {
    continue;
  }
  publicPackageChanged = true;

  const before = JSON.parse(git('show', `HEAD:${path}`));
  for (const field of RUNTIME_FIELDS) {
    const previous = before[field] ?? {};
    for (const [name, range] of Object.entries(after[field] ?? {})) {
      if (previous[name] !== range) {
        releases.set(after.name, 'patch');
        updates.add(`\`${name}\` to \`${range}\``);
      }
    }
  }
}

if (!publicPackageChanged) {
  console.log('No public package changed; no changeset needed.');
  process.exit(0);
}

const frontmatter = [...releases]
  .map(([name, bump]) => `"${name}": ${bump}`)
  .join('\n');
const summary = updates.size
  ? `Update ${[...updates].sort().join(', ')}.\n`
  : '';
const content = `---\n${frontmatter ? `${frontmatter}\n` : ''}---\n\n${summary}`;

const slug = branch.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const file = join(root, '.changeset', `${slug}.md`);
writeFileSync(file, content);
console.log(`Wrote ${file}`);
