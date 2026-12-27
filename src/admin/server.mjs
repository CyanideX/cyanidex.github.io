import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { explain, git, health, history, problem, publisher, readStatus, saveStatus, versionAt } from './repo.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Saving and publishing rewrite these
const DATA = ['data/status.json', 'data/reports.json', 'src/data/gen/mods.json', 'src/data/gen/game.json', 'src/data/gen/conflicts.json'];

// The real admin and its save endpoint only exist under npm run admin. Everywhere else, /admin/ is a page that links to it
export default function localAdmin() {
  let root = '';
  let site = '';
  let jobs;
  return {
    name: 'local-admin',
    hooks: {
      'astro:config:setup': ({ command, config, injectRoute, updateConfig }) => {
        const local = command === 'dev' && !!process.env.CX_ADMIN;
        if (local) {
          root = fileURLToPath(config.root);
          site = new URL(config.base.replace(/\/?$/, '/'), config.site).href;
          jobs = publisher(root, site);
          // Vite's reload would wipe unsaved changes, and Windows can't clear out a folder that's being watched
          updateConfig({ vite: { server: { watch: { ignored: [...DATA.map((f) => `**/${f}`), '**/data/*.part', '**/src/data/gen/.part', '**/src/assets/mods/**', '**/dist/**', '**/.publish/**'] } } } });
        }
        injectRoute({ pattern: '/admin', entrypoint: fileURLToPath(new URL(local ? './Admin.astro' : './Launch.astro', import.meta.url)) });
      },
      'astro:server:setup': ({ server }) => {
        if (!root) return;
        // Nothing watches those files, so every visit to the admin reads them again. data.ts too, it lists the thumbnails
        const stale = [...DATA, 'src/lib/data.ts'].map((f) => path.join(root, f).replaceAll('\\', '/'));
        server.middlewares.use('/admin', (_req, _res, next) => {
          for (const { moduleGraph } of Object.values(server.environments)) {
            for (const file of stale) for (const mod of moduleGraph.getModulesByFile(file) ?? []) moduleGraph.invalidateModule(mod);
          }
          next();
        });
        server.middlewares.use('/__admin', (req, res) => {
          handle(root, jobs, req, res).catch((e) => send(res, 500, { error: explain(e) }));
        });
      }
    }
  };
}

// Any open site can fire requests at localhost, but not with this header: that needs a preflight nothing here answers.
// The host check stops DNS rebinding.
function trusted(req) {
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false;
  if (req.headers['x-cx-admin'] !== '1') return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`;
}

function send(res, code, body) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

async function body(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 1e6) throw new Error('Too big');
  }
  return JSON.parse(text);
}

// Matched by folder name, so the list of private repos never ships
async function localRepos(root) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const parent = path.join(root, '..');
  const folders = (await readdir(parent, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && existsSync(path.join(parent, d.name, '.git')))
    .map((d) => [norm(d.name), d.name]);
  const mods = JSON.parse(await readFile(path.join(root, 'src', 'data', 'gen', 'mods.json'), 'utf8'));
  const found = new Map();
  for (const m of mods) {
    const name = norm(m.fullName.split(' (')[0]);
    let hits = folders.filter(([f]) => f === name);
    if (!hits.length) hits = folders.filter(([f]) => f.length > 4 && name.startsWith(f));
    if (hits.length > 1) hits = [await newest(parent, hits)];
    if (hits.length) found.set(m.id, hits[0][1]);
  }
  return found;
}

// Two folders can share a name once you drop the dashes (an old repo next to the live one)
async function newest(parent, hits) {
  const dated = await Promise.all(hits.map(async (h) => [Number(await git(path.join(parent, h[1]), 'log', '-1', '--format=%ct').catch(() => 0)), h]));
  return dated.sort((a, b) => b[0] - a[0])[0][1];
}

async function handle(root, jobs, req, res) {
  if (!trusted(req)) return send(res, 403, { error: 'Local admin only' });
  const url = new URL(req.url, 'http://local');
  const at = `${req.method} ${url.pathname}`;

  if (at === 'GET /status') return send(res, 200, { status: await readStatus(root), branch: await git(root, 'rev-parse', '--abbrev-ref', 'HEAD') });
  if (at === 'GET /job') return send(res, 200, { job: jobs.state });
  // It fetches, and two git commands at once can trip over each other
  if (at === 'GET /health') return jobs.busy ? send(res, 409, { error: 'Busy publishing' }) : send(res, 200, await health(root));
  if (at === 'GET /history') return send(res, 200, { saves: await history(root) });
  if (at === 'GET /version') return send(res, 200, { status: await versionAt(root, url.searchParams.get('rev') ?? '') });

  if (at === 'GET /commits') {
    const since = url.searchParams.get('since') ?? '';
    if (!DATE.test(since)) return send(res, 400, { error: 'Bad date' });
    const counts = {};
    for (const [id, folder] of await localRepos(root)) {
      const commits = await git(path.join(root, '..', folder), 'rev-list', '--count', `--since=${since}`, 'HEAD').then(Number, () => null);
      if (commits !== null) counts[id] = { folder, commits };
    }
    return send(res, 200, { counts });
  }

  if (at === 'POST /save') {
    const { status, was, message } = await body(req);
    const wrong = problem(status);
    if (wrong) return send(res, 400, { error: wrong });
    if (jobs.busy) return send(res, 409, { error: 'A publish is already running' });
    const job = await jobs.start(async () => {
      // Another tab, a git pull or a hand edit. Saving over it would quietly undo it
      if (JSON.stringify(await readStatus(root)) !== JSON.stringify(was)) throw new Error('status.json changed since this page opened. Reload the page, then make your changes again');
      await saveStatus(root, status, message);
    });
    return send(res, 200, { job });
  }

  send(res, 404, { error: 'Not found' });
}
