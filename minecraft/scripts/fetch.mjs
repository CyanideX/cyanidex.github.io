// cfwidget, because CurseForge's own API needs a key
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const gen = path.join(root, 'src/data/gen');
const file = path.join(gen, 'stats.json');
const mods = JSON.parse(await readFile(path.join(root, 'data/mods.json'), 'utf8')).filter((m) => m.curseforge && m.place !== 'off');
const before = await readFile(file, 'utf8').then(JSON.parse, () => ({}));

async function read(slug) {
  for (let tries = 0; ; tries++) {
    const res = await fetch(`https://api.cfwidget.com/minecraft/${slug}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; mod-site-build)' }, signal: AbortSignal.timeout(20_000) });
    // 202 means it's only now looking the page up
    if (res.status === 202 && tries < 4) { await new Promise((r) => setTimeout(r, 4000)); continue; }
    if (res.status !== 200) throw new Error(`cfwidget ${res.status}`);
    return res.json();
  }
}

const entries = await Promise.all(mods.map(async ({ id, curseforge }) => {
  try {
    const page = await read(curseforge);
    const latest = page.files.reduce((a, b) => (a && a.uploaded_at > b.uploaded_at ? a : b), null);
    if (!latest || !(page.downloads?.total > 0)) throw new Error('came back empty');
    const version = /-(\d+\.\d+\.\d+)\.(?:zip|jar)$/.exec(latest.name)?.[1];
    return [id, { downloads: page.downloads.total, updated: latest.uploaded_at.slice(0, 10), ...(version && { version }) }];
  } catch (e) {
    console.log(`! ${id}: ${e.message}, ${before[id] ? 'kept its last numbers' : 'so it goes out without downloads'}`);
    return before[id] && [id, before[id]];
  }
}));
const stats = Object.fromEntries(entries.filter(Boolean));
await mkdir(gen, { recursive: true });
await writeFile(`${file}.part`, JSON.stringify(stats, null, 1));
await rename(`${file}.part`, file);
console.log(`${Object.keys(stats).length} of ${mods.length} from CurseForge`);
