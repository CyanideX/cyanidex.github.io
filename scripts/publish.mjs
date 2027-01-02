// No GitHub Actions. Run it by hand, or the admin runs it after a save. Lines starting with > are the steps the admin shows
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const BRANCH = 'gh-pages';
const REMOTE = `refs/remotes/origin/${BRANCH}`;
// Pages caches HTML for 10 minutes and browsers can hold it longer. An old page still asks for the
// old hashed CSS and JS, so those stay this long after a build stops using them or it loads unstyled
const KEEP_DAYS = 14;
const ASSETS = ['_astro', 'minecraft/_astro'];
const LEDGER = '_astro/.retired.json';

const git = (args, { cwd = root, input, env } = {}) =>
  execFileSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } }).trim();
const step = (text) => console.log(`> ${text}`);

class ChildFailed extends Error {}
function node(script, args = [], cwd = root) {
  try {
    execFileSync(process.execPath, [path.join(root, script), ...args], { cwd, stdio: 'inherit' });
  } catch {
    // It already printed why
    throw new ChildFailed(`${script} stopped`);
  }
}

// The branch is put together in git's own database, not in a folder. Windows won't delete a folder something
// is watching, and one left behind used to stop every publish after it
function commitSite(old, source) {
  const gitDir = git(['rev-parse', '--absolute-git-dir']);
  const index = path.join(gitDir, 'cx-publish-index');
  const env = { GIT_INDEX_FILE: index };
  const add = (list) => git(['update-index', '-z', '--index-info'], { env, input: list.map((l) => `${l}\0`).join('') });
  const addText = (file, text) => add([`100644 blob ${git(['hash-object', '-w', '--stdin'], { input: text })}\t${file}`]);
  rmSync(index, { force: true });
  try {
    git(['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', `--git-dir=${gitDir}`, `--work-tree=${dist}`, 'add', '-A', '-f', '.'], { cwd: dist, env });
    // Names this exact build. The admin asks the live site for it to know the publish has landed
    const id = git(['write-tree'], { env });

    const fresh = new Set(ASSETS.flatMap((dir) => readdirSync(path.join(dist, dir)).map((f) => `${dir}/${f}`)));
    const before = old ? git(['ls-tree', '-r', '-z', old, ...ASSETS.map((dir) => `${dir}/`)]).split('\0').filter(Boolean) : [];
    const had = before.some((l) => l.endsWith(`\t${LEDGER}`)) ? JSON.parse(git(['show', `${old}:${LEDGER}`])) : {};
    const now = Date.now();
    const retired = {};
    const keep = [];
    for (const line of before) {
      const file = line.slice(line.indexOf('\t') + 1);
      if (file === LEDGER || fresh.has(file)) continue;
      const name = path.posix.basename(file);
      const since = had[name] ?? now;
      if (now - since > KEEP_DAYS * 864e5) continue;
      retired[name] = since;
      keep.push(line);
    }
    if (keep.length) add(keep);
    addText(LEDGER, JSON.stringify(retired, null, 1));
    addText('.nojekyll', '');
    addText('build.json', JSON.stringify({ id }));

    const tree = git(['write-tree'], { env });
    const message = `Published site from ${source}`;
    const same = old && git(['rev-parse', `${old}^{tree}`]) === tree && git(['log', '-1', '--format=%s', old]) === message;
    // A parentless commit every time, so gh-pages never grows a history
    return { id, commit: same ? null : git(['commit-tree', tree, '-m', message]) };
  } finally {
    rmSync(index, { force: true });
  }
}

try {
  step('Getting the latest from Nexus, GOG and CurseForge');
  node('scripts/fetch.mjs');
  node('minecraft/scripts/fetch.mjs');
  step('Building the site');
  node('node_modules/astro/bin/astro.mjs', ['build']);
  step('Building the Minecraft site');
  node('node_modules/astro/bin/astro.mjs', ['build'], path.join(root, 'minecraft'));

  step('Sending it to GitHub');
  // Where the build used to be staged. Nothing needs it now, so it doesn't matter if this fails
  const leftover = path.join(root, '.publish');
  if (existsSync(leftover)) try { rmSync(leftover, { recursive: true, force: true }); git(['worktree', 'prune']); } catch {}

  let old = '';
  if (git(['ls-remote', '--heads', 'origin', BRANCH])) {
    git(['fetch', 'origin', `+refs/heads/${BRANCH}:${REMOTE}`]);
    old = git(['rev-parse', REMOTE]);
  }
  const { id, commit } = commitSite(old, git(['rev-parse', 'HEAD']));
  if (commit) {
    // Only replaces the version it was built on top of
    git(['push', `--force-with-lease=refs/heads/${BRANCH}:${old}`, 'origin', `${commit}:refs/heads/${BRANCH}`]);
    git(['update-ref', REMOTE, commit]);
    console.log(`Published to ${BRANCH}`);
  } else {
    console.log('Nothing changed, nothing to publish');
  }
  console.log(`build ${id}`);
} catch (e) {
  if (!(e instanceof ChildFailed)) console.error(String(e.stderr || e.message).trim());
  process.exitCode = 1;
}
