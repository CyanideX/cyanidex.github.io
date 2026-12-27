import { alertOn, baseline, liveCall, resolve, STATES, unchecked, VERSION, withCurrent, type AlertMode, type Build, type Call, type Kind, type ReportsFile, type State, type StatusFile } from '../lib/status';

type Mod = { id: number; name: string; updated: string; autoKind: Kind };
type Boot = { builds: Build[]; status: StatusFile; reports: ReportsFile; mods: Mod[] };

const boot: Boot = JSON.parse(document.getElementById('admin-data')!.textContent!);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// Set across the reload after a publish, so the page knows to show that it worked
const RESULT = 'cx-publish';

type Job = { state: 'running' | 'done' | 'failed'; step: string; commit: string; pushError: string; publishError: string; warnings: string[]; log: string; live: '' | 'waiting' | 'yes' | 'late' };
type Check = { level: 'ok' | 'warn' | 'bad'; label: string };
let branch = 'main';
let running = false;

let ready = false;
let saved = clone(boot.status);
let draft = clone(saved);
let tab: 'look' | 'script' | 'all' = 'look';
let find = '';
let commitTouched = false;
const commits = new Map<number, { folder: string; commits: number }>();
let commitsLoaded = false;

const rows = new Map([...document.querySelectorAll<HTMLTableRowElement>('#rows tr')].map((tr) => [Number(tr.dataset.id), tr]));
const mods = boot.mods;

const buildsOf = (file: StatusFile) => withCurrent(boot.builds, file.game);
const latestOf = (file: StatusFile) => buildsOf(file)[0];
const base = (file: StatusFile) => baseline(buildsOf(file), file.breaking, file.game);
const kindOf = (m: Mod, file: StatusFile) => file.kind[m.id] ?? m.autoKind;

type Resolved = ReturnType<typeof resolve>;
type Snap = Map<number, Resolved>;
function snapshot(file: StatusFile): Snap {
  const b = base(file);
  return new Map(mods.map((m) => [m.id, resolve(m.updated, kindOf(m, file), file.mods[m.id], b, boot.reports.mods[m.id])]));
}
const confirmed = (snap: Snap) => [...snap.values()].filter((r) => r.call === 'needs').length;
const needsLook = (r: Resolved) => (r.state !== 'updated' && r.state !== 'asset') || !!r.call;

async function api(path: string, body?: unknown) {
  const res = await fetch(`/__admin/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-cx-admin': '1', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Local server said ${res.status}`);
  return json;
}

function setCall(m: Mod, call: Call | 'auto') {
  const entry = { ...draft.mods[m.id] };
  if (call === 'auto') {
    delete entry.call; delete entry.patch; delete entry.set; delete entry.note;
  } else {
    // A note about what broke makes no sense once it works
    if (call === 'works' && entry.call && entry.call !== 'works') delete entry.note;
    Object.assign(entry, { call, patch: base(draft).name, set: new Date().toISOString() });
  }
  if (Object.keys(entry).length) draft.mods[m.id] = entry;
  else delete draft.mods[m.id];
}

function setText(m: Mod, value: string) {
  const entry = { ...draft.mods[m.id] };
  const key = liveCall(draft.mods[m.id], m.updated, base(draft)) === 'progress' ? 'next' : 'note';
  if (value.trim()) entry[key] = value.trim();
  else delete entry[key];
  draft.mods[m.id] = entry;
}

function changes(now: Snap, was: Snap) {
  const out: string[] = [];
  const latest = latestOf(draft);
  if (draft.game.version !== saved.game.version) out.push(`Game version ${draft.game.version}`);
  if (draft.game.checked !== saved.game.checked) out.push(draft.game.checked ? `Mark ${latest.version} as checked` : `${latest.version} back to unconfirmed`);
  if (draft.breaking.includes(latest.name) !== saved.breaking.includes(latest.name))
    out.push(draft.breaking.includes(latest.name) ? `Treat ${latest.version} as a breaking patch` : `Treat ${latest.version} as a hotfix`);
  if (draft.alert.mode !== saved.alert.mode) out.push(`Patch alert ${draft.alert.mode}`);
  if (draft.alert.home !== saved.alert.home) out.push(`${draft.alert.home === 'blackwall' ? 'Blackwall' : 'Yellow'} home page during alerts`);
  if (draft.alert.threshold !== saved.alert.threshold) out.push(`Alert at ${draft.alert.threshold} broken mods`);
  if (draft.alert.head !== saved.alert.head || draft.alert.body !== saved.alert.body) out.push('Update the patch alert message');
  const WORD: Record<string, string> = { works: 'as working', progress: 'as work in progress', needs: 'as needs update' };
  for (const m of mods) {
    const call = now.get(m.id)!.call;
    if (call !== was.get(m.id)!.call) out.push(`Mark ${m.name} ${call ? WORD[call] : 'back to auto'}`);
    else if (draft.mods[m.id]?.note !== saved.mods[m.id]?.note || draft.mods[m.id]?.next !== saved.mods[m.id]?.next) out.push(`Note on ${m.name}`);
    if (kindOf(m, draft) !== kindOf(m, saved)) out.push(`${m.name} counts as ${kindOf(m, draft) === 'script' ? 'a script mod' : 'asset only'}`);
  }
  return out;
}

function counts(snap: Snap) {
  const c: Record<State, number> = { updated: 0, progress: 0, unknown: 0, needs: 0, asset: 0 };
  for (const r of snap.values()) c[r.state]++;
  return c;
}

function paintRow(m: Mod, r: Resolved, b: Build) {
  const tr = rows.get(m.id);
  if (!tr) return;
  const kind = kindOf(m, draft);
  const { call, state, auto, reported } = r;
  const report = boot.reports.mods[m.id];
  tr.dataset.state = state;
  tr.dataset.call = call ?? 'auto';
  tr.classList.toggle('is-edited', JSON.stringify(draft.mods[m.id] ?? null) !== JSON.stringify(saved.mods[m.id] ?? null) || kind !== kindOf(m, saved));
  for (const btn of tr.querySelectorAll<HTMLElement>('[data-call]')) btn.setAttribute('aria-pressed', String(btn.dataset.call === (call ?? 'auto')));
  tr.querySelector('.shows__label')!.textContent = STATES[state].tag;
  tr.querySelector('.why')!.textContent = call ? 'Your call' : reported && report ? `Spyglass: ${report.people} people, ${report.bugReports} bug reports` : auto === 'asset' ? 'Auto, asset only, rarely breaks' : auto === 'updated' ? 'Auto, Nexus update after the patch' : 'Auto, no update since the patch';
  tr.querySelector('.kind')!.textContent = kind === 'script' ? 'SCRIPT MOD' : 'ASSET ONLY';
  const after = m.updated.slice(0, 10) >= b.date;
  const rel = tr.querySelector<HTMLElement>('.rel')!;
  rel.textContent = kind === 'asset' ? 'RARELY BREAKS' : `${after ? 'AFTER' : 'BEFORE'} ${b.version}`;
  rel.classList.toggle('is-after', kind !== 'asset' && after);
  const git = tr.querySelector<HTMLElement>('.git')!;
  const local = commits.get(m.id);
  git.textContent = local ? `${local.commits} ${local.commits === 1 ? 'commit' : 'commits'}` : commitsLoaded ? 'No local repo' : '...';
  tr.querySelector('.repo')!.textContent = local ? `since ${b.version} // ${local.folder}` : '';
  git.classList.toggle('is-work', !after && /^[1-9]/.test(git.textContent));
  const note = tr.querySelector<HTMLInputElement>('.note')!;
  const value = (call === 'progress' ? draft.mods[m.id]?.next : draft.mods[m.id]?.note) ?? '';
  if (note.value !== value && document.activeElement !== note) note.value = value;
  note.disabled = !call;
  note.placeholder = !call ? 'Pick a call first' : call === 'progress' ? 'Version on the way, like 2.0 RC' : call === 'needs' ? 'What broke, when a fix lands' : 'Optional';
  const q = find.trim().toLowerCase();
  const inTab = tab === 'all' || (tab === 'script' ? kind === 'script' : needsLook(r));
  tr.hidden = !inTab || (!!q && !m.name.toLowerCase().includes(q));
}

function paint() {
  const now = snapshot(draft), was = snapshot(saved);
  const b = base(draft);
  for (const m of mods) paintRow(m, now.get(m.id)!, b);
  const c = counts(now);
  for (const s of ['updated', 'progress', 'unknown', 'needs'] as const) $(`n-${s}`).textContent = String(c[s]);
  $('t-look').textContent = String([...now.values()].filter(needsLook).length);
  $('t-script').textContent = String(mods.filter((m) => kindOf(m, draft) === 'script').length);
  $('t-all').textContent = String(mods.length);
  for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));

  const latest = latestOf(draft);
  const gv = $<HTMLInputElement>('game-version');
  if (document.activeElement !== gv) gv.value = draft.game.version;
  gv.classList.toggle('is-bad', !VERSION.test(gv.value.trim()));
  const onGog = boot.builds.find((b) => b.version === draft.game.version);
  $('game-src').textContent = latest.version !== draft.game.version ? `GOG already has ${latest.version}` : onGog ? `On GOG since ${onGog.date}` : `Not on GOG yet, counts from ${draft.game.date}`;
  const chk = $('checked');
  const isChecked = !unchecked(buildsOf(draft), draft.game);
  chk.setAttribute('aria-checked', String(isChecked));
  $('checked-label').textContent = `Checked my mods on ${latest.version}`;
  $('checked-text').textContent = isChecked ? 'Statuses show your calls as normal.' : 'Off. The site is in Blackwall and every script mod shows as unconfirmed.';

  const brk = $('breaking');
  brk.hidden = latest.kind !== 'hotfix';
  $('breaking-label').textContent = `Treat ${latest.version} as a breaking patch`;
  const on = draft.breaking.includes(latest.name);
  brk.setAttribute('aria-checked', String(on));
  if (on && !brk.hidden) {
    const asHotfix = snapshot({ ...draft, breaking: draft.breaking.filter((n) => n !== latest.name) });
    const lost = mods.filter((m) => asHotfix.get(m.id)!.state === 'updated' && now.get(m.id)!.state === 'unknown').length;
    $('breaking-text').textContent = `${lost} updated mods drop to Unconfirmed until they update again.`;
  } else {
    $('breaking-text').textContent = 'Off. Hotfixes keep statuses. A new patch resets them by itself.';
  }

  for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === draft.alert.mode));
  const showing = alertOn(draft.alert.mode, confirmed(now), draft.alert.threshold);
  const st = $('alert-state');
  const live = alertOn(saved.alert.mode, confirmed(was), saved.alert.threshold);
  for (const b of document.querySelectorAll<HTMLElement>('[data-home]')) b.setAttribute('aria-pressed', String(b.dataset.home === draft.alert.home));
  const th = $<HTMLInputElement>('alert-threshold');
  if (document.activeElement !== th) th.value = String(draft.alert.threshold);
  st.textContent = showing ? (live ? 'SHOWING NOW' : 'SHOWING AFTER PUSH') : live ? 'OFF AFTER PUSH' : 'NOT SHOWING';
  st.classList.toggle('is-on', showing);
  $('alert-help').textContent = {
    auto: `Auto turns the alert on once ${draft.alert.threshold} or more mods are marked as needing an update. Spyglass flags don\u2019t count until you confirm them.`,
    on: 'The home page stays on the alert until you switch it back.',
    off: 'The normal home page shows, whatever the statuses say.'
  }[draft.alert.mode];
  const head = $<HTMLInputElement>('alert-head'), body = $<HTMLTextAreaElement>('alert-body');
  if (document.activeElement !== head) head.value = draft.alert.head;
  if (document.activeElement !== body) body.value = draft.alert.body;

  const list = changes(now, was);
  $('pend-n').textContent = String(list.length);
  $('pend-n').parentElement!.classList.toggle('is-dirty', list.length > 0);
  $('pend-word').textContent = list.length === 1 ? 'CHANGE' : 'CHANGES';
  const todo = unconfirmed(now);
  $('bulk').hidden = !todo.length;
  $('bulk-n').textContent = `MARK ${todo.length === 1 ? 'THE 1' : `ALL ${todo.length}`} UNCONFIRMED BELOW AS`;
  const commit = $<HTMLInputElement>('commit');
  if (!commitTouched) commit.value = list.length === 0 ? '' : list.length === 1 ? list[0] : `${list[0]} and ${list.length - 1} more`;
  const go = $<HTMLButtonElement>('push');
  go.disabled = !ready || running;
  go.textContent = list.length ? 'Save and publish' : 'Publish';
  $<HTMLButtonElement>('discard').disabled = !list.length;
  if (!$('push-status').dataset.sticky) status(list.length ? list.join(' // ').toUpperCase() : 'NOTHING TO SAVE. PUBLISH STILL PICKS UP NEW NEXUS VERSIONS.');
}

/** Script mods in the rows on screen that nobody has checked yet. Marks you've already made stay as they are */
const unconfirmed = (snap: Snap) => mods.filter((m) => !rows.get(m.id)?.hidden && snap.get(m.id)!.state === 'unknown');

function status(text: string, tone: '' | 'ok' | 'bad' = '', sticky = false) {
  const el = $('push-status');
  el.textContent = text;
  el.className = `push__status hud${tone ? ` is-${tone}` : ''}`;
  if (sticky) el.dataset.sticky = '1';
  else delete el.dataset.sticky;
}

function connected(ok: boolean, text: string) {
  $('conn').style.setProperty('--st', ok ? 'var(--cyan)' : 'var(--red)');
  $('conn').classList.toggle('ping', ok);
  $('conn-text').textContent = text;
}

async function load() {
  try {
    const json = await api('status');
    saved = json.status;
    draft = clone(saved);
    commitTouched = false;
    branch = json.branch;
    ready = true;
    connected(branch === 'main', `LOCAL // ${branch.toUpperCase()}`);
  } catch {
    connected(false, 'LOCAL SERVER NOT RUNNING');
    status('START THIS PAGE WITH NPM RUN ADMIN IN THE CYANIDEX FOLDER.', 'bad', true);
  }
  const back = sessionStorage.getItem(RESULT);
  sessionStorage.removeItem(RESULT);
  paint();
  if (!ready) return;
  const { job } = (await api('job').catch(() => ({ job: null }))) as { job: Job | null };
  if (job?.state === 'running') follow();
  else {
    if (job && back) showResult(job);
    loadHealth();
  }
  loadHistory();
  loadCommits();
}

async function loadCommits() {
  // Only fills in the GitHub column, so the page works without it
  const { counts: found } = await api(`commits?since=${base(saved).date}`).catch(() => ({ counts: {} }));
  for (const [id, local] of Object.entries(found as Record<string, { folder: string; commits: number }>)) commits.set(Number(id), local);
  commitsLoaded = true;
  paint();
}

function item(text: string, level = '') {
  const li = document.createElement('li');
  li.textContent = text;
  if (level) li.dataset.level = level;
  return li;
}

async function loadHealth() {
  const list = $('health');
  list.replaceChildren(item('Checking...'));
  try {
    const { checks, published } = (await api('health')) as { checks: Check[]; published: string | null };
    const rank = { bad: 0, warn: 1, ok: 2 };
    list.replaceChildren(...checks.sort((a, b) => rank[a.level] - rank[b.level]).map((c) => item(c.label, c.level)));
    $('published').textContent = published ? `PUBLISHED ${when(published)}` : '';
  } catch (e) {
    list.replaceChildren(item(`Couldn\u2019t check: ${(e as Error).message}`, 'bad'));
  }
}

const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase();

async function loadHistory() {
  const { saves } = (await api('history').catch(() => ({ saves: [] }))) as { saves: { rev: string; at: string; subject: string }[] };
  $('saves').replaceChildren(...saves.map((v, i) => {
    const li = item('');
    const text = document.createElement('span');
    text.textContent = v.subject;
    const time = document.createElement('small');
    time.textContent = when(v.at);
    text.append(time);
    li.append(text);
    if (i) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'link';
      b.textContent = 'Bring back';
      b.addEventListener('click', () => bringBack(v.rev));
      li.append(b);
    }
    return li;
  }));
}

/** Loads an old save as unsaved changes. Nothing goes out until it's published */
async function bringBack(rev: string) {
  if (changes(snapshot(draft), snapshot(saved)).length && !confirm('This replaces your unsaved changes. Bring back the old save?')) return;
  try {
    draft = (await api(`version?rev=${rev}`)).status;
    commitTouched = false;
    status('', '', false);
    paint();
  } catch (e) {
    status(`COULDN\u2019T BRING IT BACK: ${(e as Error).message}`, 'bad', true);
  }
}

function showResult(job: Job) {
  if (job.state === 'failed') status(`${job.commit ? `Saved ${job.commit}, but it isn\u2019t live. ` : ''}${job.publishError}`, 'bad', true);
  else {
    const live = { '': 'Published', waiting: 'Published. Waiting for the live site to update', yes: 'Live now', late: 'Published, but the live site hasn\u2019t updated after 10 minutes. Check Pages in the repo\u2019s settings on GitHub' }[job.live];
    const push = job.pushError ? [`Your save isn\u2019t on GitHub: ${job.pushError}`] : [];
    status([live, ...push, ...job.warnings].join(' // '), job.pushError || job.live === 'late' ? 'bad' : 'ok', true);
  }
  $('log').textContent = job.log.trim();
  $('log-box').hidden = !job.log.trim();
  if (job.live === 'waiting') setTimeout(async () => {
    const next = await api('job').catch(() => null);
    if (next?.job && !running) showResult(next.job);
  }, 3000);
}

function setRunning(on: boolean) {
  running = on;
  $('pushing').hidden = !on;
  // Edits made now would be lost in the reload
  for (const el of document.querySelectorAll<HTMLElement>('.cards, .mods, .push__msg, .push__btns')) el.inert = on;
  $<HTMLButtonElement>('push').disabled = on || !ready;
}

/** Shows each step until it's done, then reloads for the versions the publish just fetched */
async function follow() {
  setRunning(true);
  $('log-box').hidden = true;
  for (let misses = 0; ;) {
    try {
      const { job } = (await api('job')) as { job: Job | null };
      misses = 0;
      if (job?.state === 'failed') {
        // No reload: whatever broke the build can break this page too, and take the reason with it
        setRunning(false);
        paint();
        showResult(job);
        loadHealth();
        loadHistory();
        return;
      }
      if (job?.state !== 'running') break;
      status(`${job.step}...`, '', true);
    } catch {
      if (++misses > 10) {
        setRunning(false);
        connected(false, 'LOCAL SERVER NOT RUNNING');
        status('Lost the admin. If its window closed, start Admin.cmd again. Live site below will say if the publish went out.', 'bad', true);
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  sessionStorage.setItem(RESULT, '1');
  location.reload();
}

function serialize() {
  const out = clone(draft);
  const snap = snapshot(out);
  for (const [id, entry] of Object.entries(out.mods)) {
    const r = snap.get(Number(id));
    if (r && entry.call && !r.call) { delete entry.call; delete entry.patch; delete entry.set; delete entry.note; }
    if (!Object.keys(entry).length) delete out.mods[id];
  }
  if (out.alert.head !== saved.alert.head || out.alert.body !== saved.alert.body) out.alert.updated = new Date().toISOString().slice(0, 10);
  return out;
}

async function push() {
  if (branch !== 'main' && !confirm(`The site folder is on the ${branch} branch, not main. Publishing puts that version live. Go ahead?`)) return;
  const next = serialize();
  const listed = changes(snapshot(draft), snapshot(saved)).length;
  // Old marks get dropped on save even when you changed nothing
  const message = $<HTMLInputElement>('commit').value.trim() || (listed ? 'Update mod statuses' : 'Clear marks that ran out');
  setRunning(true);
  status('Saving...', '', true);
  try {
    await api('save', { status: next, was: saved, message });
    saved = next;
    draft = clone(saved);
  } catch (e) {
    setRunning(false);
    status(`Not saved: ${(e as Error).message}`, 'bad', true);
    return;
  }
  follow();
}

$('rows').addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const tr = target.closest<HTMLTableRowElement>('tr');
  const m = tr && mods.find((x) => x.id === Number(tr.dataset.id));
  if (!m) return;
  const call = target.closest<HTMLElement>('button[data-call]')?.dataset.call;
  if (call) setCall(m, call as Call | 'auto');
  else if (target.closest('.kind')) {
    const flip: Kind = kindOf(m, draft) === 'script' ? 'asset' : 'script';
    if (flip === m.autoKind) delete draft.kind[m.id];
    else draft.kind[m.id] = flip;
  } else return;
  status('', '', false);
  paint();
});
$('rows').addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  const m = mods.find((x) => x.id === Number(input.closest('tr')?.dataset.id));
  if (!m || !input.classList.contains('note')) return;
  setText(m, input.value);
  paint();
});
for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.addEventListener('click', () => { tab = b.dataset.tab as typeof tab; paint(); });
for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) b.addEventListener('click', () => { draft.alert.mode = b.dataset.mode as AlertMode; paint(); });
$('find').addEventListener('input', (e) => { find = (e.target as HTMLInputElement).value; paint(); });
for (const b of document.querySelectorAll<HTMLElement>('[data-home]')) b.addEventListener('click', () => { draft.alert.home = b.dataset.home as 'yellow' | 'blackwall'; paint(); });
$('alert-threshold').addEventListener('input', (e) => { const n = Math.round(Number((e.target as HTMLInputElement).value)); if (n >= 1) { draft.alert.threshold = n; paint(); } });
$('alert-head').addEventListener('input', (e) => { draft.alert.head = (e.target as HTMLInputElement).value; paint(); });
$('alert-body').addEventListener('input', (e) => { draft.alert.body = (e.target as HTMLTextAreaElement).value; paint(); });
$('game-version').addEventListener('input', (e) => {
  const version = (e.target as HTMLInputElement).value.trim();
  if (!VERSION.test(version)) { paint(); return; }
  draft.game = version === saved.game.version ? clone(saved.game) : { version, date: new Date().toISOString().slice(0, 10), checked: false };
  paint();
});
$('checked').addEventListener('click', () => { draft.game.checked = !draft.game.checked; paint(); });
$('breaking').addEventListener('click', () => {
  const latest = latestOf(draft);
  draft.breaking = draft.breaking.includes(latest.name) ? draft.breaking.filter((n) => n !== latest.name) : [...draft.breaking, latest.name];
  paint();
});
for (const b of document.querySelectorAll<HTMLElement>('[data-bulk]')) b.addEventListener('click', () => {
  for (const m of unconfirmed(snapshot(draft))) setCall(m, b.dataset.bulk as Call);
  status('', '', false);
  paint();
});
$('recheck').addEventListener('click', loadHealth);
$('commit').addEventListener('input', () => { commitTouched = true; });
$('discard').addEventListener('click', () => { draft = clone(saved); commitTouched = false; status('', '', false); paint(); });
$('push').addEventListener('click', push);
addEventListener('beforeunload', (e) => { if (changes(snapshot(draft), snapshot(saved)).length) e.preventDefault(); });

paint();
load();
