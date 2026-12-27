const $ = (id: string) => document.getElementById(id)!;
const pages = [...document.querySelectorAll<HTMLElement>('.page')];
const rail = document.querySelector<HTMLElement>('.rail')!;
const links = [...document.querySelectorAll<HTMLAnchorElement>('.rail a')];
const every = [...document.querySelectorAll<HTMLDetailsElement>('.q')];
// The FAQs are copies without an id, so search doesn't find things twice
const qs = every.filter((d) => d.id);
const topics = [...document.querySelectorAll<HTMLButtonElement>('[data-topic]')];
const search = $('q') as HTMLInputElement;
let page = pages[0];
let text: string[] | undefined;

function show() {
  const q = search.value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  for (const t of topics) t.setAttribute('aria-pressed', String(t.dataset.topic === q));
  for (const a of links) {
    const current = !q && a.dataset.key === page.dataset.key;
    a.setAttribute('aria-current', String(current));
    // The list is a sideways strip on phones
    if (current) rail.scrollLeft = a.offsetLeft - rail.offsetLeft - 16;
  }
  if (!words.length) {
    for (const d of qs) d.hidden = false;
    for (const p of pages) p.hidden = p !== page;
    $('none').hidden = true;
    return;
  }
  // With the mod's name in, so "uninstall torrent" finds something
  text ??= qs.map((d) => `${d.closest('.page')!.querySelector('h2')!.textContent} ${d.textContent}`.toLowerCase());
  let hits = 0;
  for (const [i, d] of qs.entries()) {
    const hit = words.every((w) => text![i].includes(w));
    d.hidden = !hit;
    d.open = hit;
    if (hit) hits++;
  }
  for (const p of pages) p.hidden = !p.querySelector('.q[id]:not([hidden])');
  $('none').hidden = hits > 0;
}

/** #nova-city is a mod, #nova-city/uninstall one answer and #uninstall a topic. Mod ids work too, older links use them */
function go() {
  const hash = location.hash.slice(1);
  const [key] = hash.split('/');
  const topic = topics.find((t) => t.dataset.slug === hash);
  const found = pages.find((p) => p.dataset.key === key || p.dataset.mod === key);
  // Not ours, like the skip link's #main
  if (hash && !topic && !found) return;
  page = found ?? pages[0];
  search.value = topic?.dataset.topic ?? '';
  show();
  if (!found) return;
  const answer = qs.find((d) => d.id === hash);
  if (answer) answer.open = true;
  const { top } = page.getBoundingClientRect();
  if (answer || top < 0 || top > innerHeight / 2) (answer ?? page).scrollIntoView();
}

search.addEventListener('input', show);
for (const t of topics) t.addEventListener('click', () => {
  const on = t.getAttribute('aria-pressed') === 'true';
  history.pushState(null, '', on ? location.pathname + location.search : `#${t.dataset.slug}`);
  go();
});
// Clicking the link you're already on doesn't fire hashchange, but it still has to clear the search
for (const a of links) a.addEventListener('click', () => { if (a.hash === location.hash) go(); });
// Opening an answer puts its link in the address bar, ready to copy
for (const d of every) d.querySelector('summary')!.addEventListener('click', () => {
  if (!d.open) history.replaceState(null, '', `#${d.dataset.link}`);
});
addEventListener('hashchange', go);
show();
go();
