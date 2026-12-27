import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const GEN = path.join(ROOT, 'src/data/gen');
const IMAGES = path.join(ROOT, 'src/assets/mods');
const site = JSON.parse(await readFile(path.join(ROOT, 'data/site.json'), 'utf8'));

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; mod-site-build)' };
const GOG_CYBERPUNK = 1423049311;
const PAGE = 25;
const get = (url, options = {}) => fetch(url, { ...options, headers: { ...UA, ...options.headers }, signal: AbortSignal.timeout(30_000) });
const last = async (file) => { try { return JSON.parse(await readFile(path.join(GEN, file), 'utf8')); } catch { return null; } };

// Renamed into place, so closing the window halfway can't leave half a file behind. One at a time, they share the .part
async function save(file, data) {
  const part = path.join(GEN, '.part');
  await writeFile(part, data);
  await rename(part, file);
}

// Patch days are when Nexus falls over, and when my calls matter most. The last good copy goes out instead
async function orLast(name, read, copy) {
  try {
    return await read();
  } catch (e) {
    if (!copy) throw e;
    console.log(`! ${name} couldn't be read, so its last copy went out (${e.message})`);
    return copy;
  }
}

const FIELDS = `modId name summary version status createdAt updatedAt downloads endorsements pictureUrl
      game { domainName }
      modCategory { name }
      modRequirements { nexusRequirements { nodes { modId modName url externalRequirement } } }`;

const QUERY = `query($off: Int) {
  mods(filter: { uploaderId: [{ value: "${site.nexusUploaderId}", op: EQUALS }] }, sort: [{ downloads: { direction: DESC } }], offset: $off, count: ${PAGE}) {
    totalCount
    nodes { ${FIELDS} }
  }
}`;

const toMod = (m) => ({
  id: m.modId,
  fullName: m.name,
  summary: (m.summary || '').trim(),
  version: m.version,
  category: m.modCategory?.name || 'Other',
  downloads: m.downloads,
  endorsements: m.endorsements,
  created: m.createdAt,
  updated: m.updatedAt,
  picture: m.pictureUrl,
  reqs: m.modRequirements.nexusRequirements.nodes.map((r) => ({
    id: r.modId ? Number(r.modId) : null,
    name: r.modName || (r.url ? new URL(r.url).hostname.replace(/^www\./, '') : 'External'),
    url: r.url || null
  }))
});

async function nexus(query, variables) {
  const res = await get('https://api.nexusmods.com/v2/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) throw new Error(`Nexus ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(`Nexus: ${json.errors.map((e) => e.message).join('; ')}`);
  return json.data;
}

async function nexusMods(before) {
  const all = [];
  for (let off = 0; ; off += PAGE) {
    const { nodes, totalCount } = (await nexus(QUERY, { off })).mods;
    all.push(...nodes);
    if (nodes.length < PAGE || all.length >= totalCount) break;
  }
  const mods = new Map(all.filter((m) => m.game.domainName === 'cyberpunk2077' && m.status === 'published').map((m) => [m.modId, toMod(m)]));
  // The list leaves out mods I've hidden while I update them, and sometimes comes back short. Nexus still answers for both by id
  const hidden = new Map(site.hidden.map((h) => [h.id, h]));
  const missing = new Set([...before.map((m) => m.id), ...hidden.keys()].filter((id) => !mods.has(id)));
  for (const m of await byIds([...missing])) {
    const h = hidden.get(m.modId);
    // A version in site.json beats Nexus's
    if (h || m.status === 'published') mods.set(m.modId, { ...toMod(m), version: h?.version ?? m.version });
  }
  for (const id of hidden.keys()) if (!mods.has(id)) console.log(`  hidden mod ${id} not found on Nexus`);
  return [...mods.values()];
}

// Version names look like 2.5, 2.51, 2.31a, 2.5_RedModFix. Every new number is a patch, a letter or _Fix on the same number is a hotfix
async function gameBuilds() {
  const res = await get(`https://content-system.gog.com/products/${GOG_CYBERPUNK}/os/windows/builds?generation=2`);
  if (!res.ok) throw new Error(`GOG ${res.status}`);
  const items = (await res.json()).items.filter((b) => !b.branch && b.version_name);
  const builds = items
    .map((b) => {
      const patch = /^\d+\.\d+/.exec(b.version_name)?.[0];
      return patch && { name: b.version_name, version: b.version_name.split('_')[0], date: b.date_published.slice(0, 10), patch };
    })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!builds.length) throw new Error('GOG listed no builds');
  const first = new Map();
  for (const b of builds) first.set(b.patch, b);
  for (const b of builds) b.kind = first.get(b.patch) === b ? 'patch' : 'hotfix';
  return builds.slice(0, 12);
}

// Nexus answers 20 of these at most and drops the rest without saying so
async function byIds(ids) {
  const query = `query($ids: [CompositeIdInput!]!) { legacyMods(ids: $ids) { nodes { ${FIELDS} } } }`;
  const nodes = [];
  for (let i = 0; i < ids.length; i += 20) {
    nodes.push(...(await nexus(query, { ids: ids.slice(i, i + 20).map((modId) => ({ gameId: 3333, modId })) })).legacyMods.nodes);
  }
  return nodes;
}

// Requirements checked against each mod's code, for Nexus pages that haven't caught up yet
function fixReqs(mods, fresh) {
  const names = new Map(mods.flatMap((m) => [[m.id, m.fullName], ...m.reqs.filter((r) => r.id).map((r) => [r.id, r.name])]));
  for (const [id, want] of Object.entries(site.reqs)) {
    const mod = mods.find((m) => m.id === Number(id));
    if (!mod) continue;
    if (fresh && mod.reqs.map((r) => r.id).sort().join() === [...want].sort().join()) console.log(`  Nexus now matches site.json reqs for ${mod.fullName}, drop it`);
    mod.reqs = want.map((rid) => ({ id: rid, name: names.get(rid) ?? String(rid) }));
  }
}

async function frameworks() {
  const nodes = await byIds(site.frameworks.map((f) => f.id));
  return site.frameworks.map((f) => {
    const n = nodes.find((x) => x.modId === f.id);
    return { id: f.id, name: f.short ?? f.name, version: n?.version ?? '', updated: n?.updatedAt ?? '' };
  });
}

// Conflict Begone's list, so the site and the in-game warning never disagree
async function conflicts() {
  const file = path.resolve(ROOT, site.conflicts.file);
  const text = await readFile(file, 'utf8').catch((e) => { throw e.code === 'ENOENT' ? new Error(`No Conflict Begone list at ${file}`) : e; });
  const raw = JSON.parse(text);
  const entries = Object.entries(raw.mods).map(([name, v]) => ({ name, tags: [v].flat().filter((x) => !x.includes('.')) }));
  return { entries, pairs: raw.conflicts ?? [], exceptions: raw.exceptions ?? [] };
}

async function syncImages(mods, old) {
  await mkdir(IMAGES, { recursive: true });
  const have = new Set(await readdir(IMAGES));
  const keep = new Set();
  for (const m of mods) {
    if (!m.picture) continue;
    const file = path.basename(new URL(m.picture).pathname);
    try {
      if (!have.has(file)) {
        const res = await get(m.picture);
        if (!res.ok) throw new Error(res.status);
        await save(path.join(IMAGES, file), Buffer.from(await res.arrayBuffer()));
        console.log(`  image ${file}`);
      }
      m.image = file;
    } catch (e) {
      m.image = have.has(old.get(m.id)) ? old.get(m.id) : undefined;
      console.log(`! ${m.fullName}'s new thumbnail didn't load, so ${m.image ? 'the old one stays' : 'it has none'} (${e.message})`);
    }
    if (m.image) keep.add(m.image);
  }
  for (const file of have) if (!keep.has(file)) await rm(path.join(IMAGES, file));
}

await mkdir(GEN, { recursive: true });
const [oldMods, oldGame, oldConflicts] = await Promise.all(['mods.json', 'game.json', 'conflicts.json'].map(last));
const oldImages = new Map((oldMods ?? []).map((m) => [m.id, m.image]));
const [mods, builds, fw, cb] = await Promise.all([
  orLast('Nexus', () => nexusMods(oldMods ?? []), oldMods),
  orLast('GOG', gameBuilds, oldGame?.builds),
  orLast('Nexus frameworks', frameworks, oldGame?.frameworks),
  orLast('Conflict Begone', conflicts, oldConflicts)
]);
fixReqs(mods, mods !== oldMods);
await syncImages(mods, oldImages);
await save(path.join(GEN, 'mods.json'), JSON.stringify(mods, null, 1));
await save(path.join(GEN, 'game.json'), JSON.stringify({ builds, frameworks: fw }, null, 1));
await save(path.join(GEN, 'conflicts.json'), JSON.stringify(cb, null, 1));
console.log(`${mods.length} mods (${site.hidden.length} hidden on Nexus), game ${builds[0].version} (${builds[0].date})`);
