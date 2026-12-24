import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const STATUS = 'data/status.json';
const MAIN = 'main';
export const git = (cwd, ...args) => run('git', args, { cwd, maxBuffer: 1 << 24, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).then((r) => r.stdout.trim());

const HINTS = [
  [/\[rejected\]|fetch first|non-fast-forward|stale info/i, 'GitHub has changes this PC doesn\u2019t. Run "git pull" in the site folder, then publish again.'],
  [/could not resolve host|unable to access|failed to connect|connection (was )?(reset|timed out)/i, 'Couldn\u2019t reach GitHub. Check your connection, then publish again.'],
  [/authentication failed|could not read (username|password)|permission (to .* )?denied to|publickey/i, 'GitHub didn\u2019t accept this PC\u2019s git login. Sign in again, then publish.'],
  [/index\.lock|cannot lock ref/i, 'Another git program is using the site folder. Close it, or wait a moment, then publish again.'],
  [/has no upstream branch/i, 'This branch isn\u2019t on GitHub yet. Switch the site folder back to main.'],
  [/cannot find module|cannot find package|ERR_MODULE_NOT_FOUND/i, 'A package is missing. Run "npm install" in the site folder, then publish again.']
];

/** The one line worth showing out of a whole pile of output. The last line of a Node crash is only its version */
export function explain(e) {
  const text = (typeof e === 'string' ? e : e.stderr || e.message || String(e)).replace(/\x1b\[[0-9;]*m/g, '').trim();
  const hint = HINTS.find(([re]) => re.test(text));
  if (hint) return hint[1];
  const lines = text.split(/\r?\n/).map((l) => l.trim().replace(/^[\d:]+ (?=\[)/, '').replace(/^\[ERROR\] /, 'error: ')).filter((l) => l && !/^Node\.js v/.test(l));
  const line = lines.find((l) => /^(fatal|error):/.test(l)) ?? lines.find((l) => /^(\w*Error)( \[\w+\])?: /.test(l)) ?? lines.at(-1) ?? 'No reason given';
  return line.replace(/^((fatal|error|\w*Error( \[\w+\])?):\s*)+/, '');
}

const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.length <= max;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY = { call: (v) => ['works', 'progress', 'needs'].includes(v), next: (v) => text(v, 160), note: (v) => text(v, 160), patch: (v) => text(v, 40), set: (v) => text(v, 40) && !Number.isNaN(Date.parse(v)) };

/** What's wrong with a status file, or an empty string. A bad one would break the build or go out on the site */
export function problem(s) {
  if (!obj(s)) return 'That isn\u2019t a status file';
  if (!obj(s.alert) || !['auto', 'on', 'off'].includes(s.alert.mode) || !['yellow', 'blackwall'].includes(s.alert.home)) return 'The patch alert settings are wrong';
  if (!Number.isInteger(s.alert.threshold) || s.alert.threshold < 1) return 'The alert needs a whole number of mods, 1 or more';
  if (!text(s.alert.head, 200) || !text(s.alert.body, 2000)) return 'The alert message is missing or too long';
  if (!Array.isArray(s.breaking) || !s.breaking.every((b) => text(b, 40))) return 'The breaking hotfix list is wrong';
  if (!obj(s.game) || !text(s.game.version, 16) || !/^\d+\.\d+/.test(s.game.version) || !DAY.test(s.game.date) || typeof s.game.checked !== 'boolean') return 'The game version is wrong';
  if (!obj(s.kind) || !Object.entries(s.kind).every(([id, k]) => /^\d+$/.test(id) && ['script', 'asset'].includes(k))) return 'A mod has an unknown type';
  if (!obj(s.mods)) return 'The mod list is missing';
  for (const [id, m] of Object.entries(s.mods)) {
    if (!/^\d+$/.test(id) || !obj(m)) return `Mod ${id} is wrong`;
    for (const [k, v] of Object.entries(m)) if (!ENTRY[k]?.(v)) return `Mod ${id} has a bad "${k}"`;
  }
  return '';
}

export const readStatus = async (root) => JSON.parse(await readFile(path.join(root, STATUS), 'utf8'));

/** Writes and commits only status.json */
export async function saveStatus(root, status, message) {
  const file = path.join(root, STATUS);
  await writeFile(`${file}.part`, `${JSON.stringify(status, null, 2)}\n`);
  await rename(`${file}.part`, file);
  // Committing an unchanged file fails, and the publish should still run
  if (await git(root, 'status', '--porcelain', '--', STATUS)) {
    await git(root, 'commit', '-m', String(message ?? '').trim().slice(0, 200) || 'Update mod statuses', '--', STATUS);
  }
}

const REV = /^[0-9a-f]{7,40}$/;
export async function history(root) {
  const out = await git(root, 'log', '-12', '--format=%h%x09%cI%x09%s', '--', STATUS);
  return out.split('\n').filter(Boolean).map((l) => { const [rev, at, ...s] = l.split('\t'); return { rev, at, subject: s.join(' ') }; });
}
export async function versionAt(root, rev) {
  if (!REV.test(rev)) throw new Error('Bad version');
  const status = JSON.parse(await git(root, 'show', `${rev}:${STATUS}`));
  const wrong = problem(status);
  if (wrong) throw new Error(`That save is from an older format. ${wrong}`);
  return status;
}

const count = (root, ...args) => git(root, 'rev-list', '--count', ...args).then(Number);
const SITE_FILES = ['data', 'src', 'public', 'scripts', 'astro.config.mjs', 'package-lock.json'];

/** Everything that can stop a publish or leave the live site behind, checked before it happens */
export async function health(root) {
  const checks = [];
  const add = (level, label) => checks.push({ level, label });
  const branch = await git(root, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== MAIN) add('bad', `On the ${branch} branch, not ${MAIN}. Publishing now would put that version live.`);

  const online = await run('git', ['fetch', 'origin', `+refs/heads/${MAIN}:refs/remotes/origin/${MAIN}`, '+refs/heads/gh-pages:refs/remotes/origin/gh-pages'], { cwd: root, timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).then(() => '', explain);
  if (online) add('bad', online);

  const live = await git(root, 'log', '-1', '--format=%cI%x09%s', 'refs/remotes/origin/gh-pages').catch(() => '');
  let published = null;
  if (live) {
    const [at, subject] = live.split('\t');
    published = at;
    // Older publishes didn't say which commit they came from, so those go by date
    const from = /from ([0-9a-f]{40})$/.exec(subject)?.[1];
    const known = from && (await git(root, 'cat-file', '-e', `${from}^{commit}`).then(() => true, () => false));
    const behind = await count(root, ...(known ? [`${from}..HEAD`] : [`--since=${at}`, 'HEAD']), '--', ...SITE_FILES);
    if (behind) add('bad', `${behind} ${behind === 1 ? 'save isn\u2019t' : 'saves aren\u2019t'} on the live site yet. Press Publish.`);
    else add('ok', 'The last publish has everything you\u2019ve saved');
  } else if (!online) add('warn', 'Never published');

  const up = `refs/remotes/origin/${MAIN}`;
  if (await git(root, 'rev-parse', '--verify', '-q', up).then(() => true, () => false)) {
    const missing = await count(root, `HEAD..${up}`);
    const ahead = await count(root, `${up}..HEAD`);
    if (missing) add('bad', `GitHub has ${missing} ${missing === 1 ? 'commit' : 'commits'} this PC doesn\u2019t. Run "git pull" first.`);
    else if (ahead && branch === MAIN) add('warn', `${ahead} ${ahead === 1 ? 'commit isn\u2019t' : 'commits aren\u2019t'} on GitHub yet. The next publish sends ${ahead === 1 ? 'it' : 'them'}.`);
    else if (!online) add('ok', 'In step with GitHub');
  }

  const dirty = (await git(root, 'status', '--porcelain')).split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/).slice(1).join(' '));
  if (dirty.length) add('warn', `Not committed, but would still go live: ${dirty.slice(0, 4).join(', ')}${dirty.length > 4 ? ` and ${dirty.length - 4} more` : ''}`);

  const site = JSON.parse(await readFile(path.join(root, 'data/site.json'), 'utf8'));
  const list = path.resolve(root, site.conflicts.file);
  add(...(existsSync(list) ? ['ok', 'Conflict Begone list found'] : ['warn', `No Conflict Begone list at ${list}. My stack uses the last copy.`]));
  return { branch, published, checks };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** One publish at a time. It carries on if the page is closed or reloaded, and the page asks how it's going */
export function publisher(root, site) {
  let job = null;

  // GitHub Pages takes a minute or two after the push. build.json says which build is really up
  async function watchLive(mine) {
    const until = Date.now() + 10 * 60_000;
    while (job === mine && Date.now() < until) {
      const up = await fetch(`${site}build.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (up?.id === mine.build) { mine.live = 'yes'; return; }
      await wait(5000);
    }
    mine.live = 'late';
  }

  function publish(mine) {
    return new Promise((done) => {
      // This server runs in dev mode, and the build shouldn't
      const { NODE_ENV, CX_ADMIN, ...env } = process.env;
      const child = spawn(process.execPath, [path.join(root, 'scripts', 'publish.mjs')], { cwd: root, env, windowsHide: true });
      let errors = '', rest = '';
      const read = (chunk, bad) => {
        const s = String(chunk);
        mine.log = (mine.log + s).slice(-60_000);
        if (bad) { errors += s; return; }
        const lines = (rest + s).split(/\r?\n/);
        rest = lines.pop();
        for (const l of lines) {
          if (l.startsWith('> ')) mine.step = l.slice(2);
          else if (l.startsWith('! ')) mine.warnings.push(l.slice(2));
          else if (l.startsWith('build ')) mine.build = l.slice(6);
        }
      };
      child.stdout.on('data', (c) => read(c, false));
      child.stderr.on('data', (c) => read(c, true));
      child.on('error', (e) => done(explain(e)));
      child.on('close', (code) => done(code === 0 ? '' : `${mine.step}: ${explain(errors.trim() || mine.log)}`));
    });
  }

  return {
    get state() { return job; },
    get busy() { return job?.state === 'running'; },
    /** before saves the file. If it throws, nothing gets published */
    async start(before) {
      const mine = job = { state: 'running', step: 'Saving', commit: '', pushError: '', publishError: '', warnings: [], log: '', build: '', live: '' };
      try {
        await before();
        mine.commit = await git(root, 'rev-parse', '--short', 'HEAD');
      } catch (e) {
        job = null;
        throw e;
      }
      (async () => {
        mine.step = 'Sending your save to GitHub';
        mine.pushError = await git(root, 'push').then(() => '', (e) => { mine.log += `${e.stderr || e.message}\n`; return explain(e); });
        mine.publishError = await publish(mine);
        mine.state = mine.publishError ? 'failed' : 'done';
        if (!mine.publishError && mine.build) { mine.live = 'waiting'; watchLive(mine); }
      })().catch((e) => { mine.publishError = explain(e); mine.state = 'failed'; });
      return mine;
    }
  };
}
