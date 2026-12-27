import { ballot, keep, type Vote } from './ballot';
import { h } from './dom';

type Boot = { id: string; api: string; open: boolean; versions: { key: string; label: string }[]; targets: string[]; mods: Record<string, string> };
type Tally = { total: number; versions: Record<string, number>; backports: Record<string, Record<string, number>> };
type Bar = { label: string; n: number; text: string };

const data: Boot = JSON.parse(document.getElementById('poll-data')!.textContent!);

function start() {
  const $ = (id: string) => document.getElementById(id)!;
  const form = $('form');
  const again = $('again');
  const versions = form.querySelectorAll<HTMLElement>('[data-version]');
  const targets = form.querySelectorAll<HTMLElement>('[data-target]');
  const chips = form.querySelectorAll<HTMLElement>('[data-mod]');
  const more = form.querySelectorAll<HTMLElement>('[data-find]');
  const find = $('find') as HTMLInputElement;

  const mine = ballot(data.id);
  const asked = new URLSearchParams(location.search).get('v');
  const picked = new Set(mine.vote?.mods);
  let version = mine.vote?.version ?? '';
  let target = mine.vote?.target ?? '';

  function pickVersion(v: string) {
    version = v;
    if (!picked.size && data.targets.includes(v)) target = v;
  }

  function paint() {
    for (const b of versions) b.setAttribute('aria-pressed', String(b.dataset.version === version));
    for (const b of targets) b.setAttribute('aria-pressed', String(b.dataset.target === target));
    for (const b of chips) b.setAttribute('aria-pressed', String(picked.has(Number(b.dataset.mod))));
    const q = find.value.trim().toLowerCase();
    let hits = 0;
    for (const b of more) {
      const hit = !!q && b.dataset.find!.includes(q);
      if (hit) hits++;
      b.hidden = !hit && !picked.has(Number(b.dataset.mod));
    }
    $('none').hidden = !q || hits > 0;
  }

  function say(text: string, bad = false) {
    $('say').textContent = text;
    $('say').toggleAttribute('data-bad', bad);
  }

  function bars(title: string, list: Bar[], max: number) {
    return h('section', {}, h('h2', { class: 'h2' }, title), list.length
      ? h('ul', { class: 'bars' }, ...list.map((b) => h('li', {},
          h('div', { class: 'bars__row' }, h('span', {}, b.label), h('span', { class: 'bars__n' }, b.text)),
          h('div', { class: 'bars__track', 'aria-hidden': 'true' }, h('span', { style: `width: ${(100 * b.n) / max}%` })))))
      : h('p', { class: 'bars__none' }, 'No votes yet.'));
  }

  function showForm() {
    form.hidden = false;
    $('results').hidden = again.hidden = true;
    say('');
    paint();
  }

  function showResults(t: Tally) {
    const wanted = data.targets.map((key) => ({
      key,
      list: Object.entries(t.backports[key] ?? {}).filter(([id]) => data.mods[id]).map(([id, n]) => ({ label: data.mods[id], n, text: String(n) })).sort((a, b) => b.n - a.n)
    }));
    // One scale for every target, so their bars compare
    const most = Math.max(1, ...wanted.flatMap((w) => w.list.map((b) => b.n)));
    const running = data.versions.map(({ key, label }) => {
      const n = t.versions[key] ?? 0;
      return { label, n, text: `${n} (${Math.round((100 * n) / (t.total || 1))}%)` };
    });
    $('results').replaceChildren(
      bars(`${t.total} ${t.total === 1 ? 'vote' : 'votes'} by version`, running, t.total || 1),
      ...wanted.map((w) => bars(`Backport to ${w.key}`, w.list, most))
    );
    form.hidden = true;
    $('results').hidden = false;
    again.hidden = !data.open;
    again.textContent = mine.vote ? 'Change my vote' : 'Back to the poll';
  }

  async function ask(vote?: Vote): Promise<Tally | 'voted'> {
    // Sent as plain text on purpose. JSON would cost a second request to ask permission first
    const res = await (vote
      ? fetch(data.api, { method: 'POST', body: JSON.stringify({ poll: data.id, browser: mine.browser, ...vote }) })
      : fetch(`${data.api}?poll=${data.id}`));
    if (res.status === 409) return 'voted';
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  async function results(text: string) {
    try {
      showResults((await ask()) as Tally);
      say(text);
    } catch {
      if (data.open) showForm();
      say('Couldn\u2019t load the results. Try again in a bit.', true);
    }
  }

  async function send() {
    if (!version) return say('Pick the version you\u2019re on first.', true);
    if (picked.size && !target) return say(`Pick ${data.targets.join(' or ')} for those mods.`, true);
    const vote: Vote = { version, target: picked.size ? target : '', mods: [...picked] };
    const button = $('send') as HTMLButtonElement;
    button.disabled = true;
    say('Sending...');
    try {
      const got = await ask(vote);
      if (got === 'voted') {
        keep({ ...mine, hide: true });
        return await results('Someone already voted from this connection, so this one didn\u2019t count.');
      }
      mine.vote = vote;
      keep(mine);
      showResults(got);
      say('Got it, thanks.');
    } catch {
      say('That didn\u2019t go through. Try again in a bit.', true);
    } finally {
      button.disabled = false;
    }
  }

  for (const b of versions) b.addEventListener('click', () => { pickVersion(b.dataset.version!); paint(); });
  for (const b of targets) b.addEventListener('click', () => { target = b.dataset.target!; paint(); });
  for (const b of chips) b.addEventListener('click', () => {
    const id = Number(b.dataset.mod);
    if (!picked.delete(id)) picked.add(id);
    paint();
  });
  find.addEventListener('input', paint);
  // Enter in the search would send the vote
  find.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  $('peek').addEventListener('click', () => results(''));
  again.addEventListener('click', showForm);

  if (!data.open) results('This poll is closed.');
  else if (mine.vote) results('You\u2019ve voted.');
  else {
    if (data.versions.some((v) => v.key === asked)) pickVersion(asked!);
    showForm();
  }
}

if (data.api) start();
