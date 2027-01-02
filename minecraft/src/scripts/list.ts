const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const grid = $('grid');
const details = $('details');
const viewer = $<HTMLDialogElement>('viewer');
const search = $<HTMLInputElement>('search');
const selects = ['type', 'minecraft', 'loader'].map((id) => $<HTMLSelectElement>(id));
const cards = [...grid.querySelectorAll<HTMLElement>('.mod')];
const text = new Map(cards.map((c) => [c, `${c.dataset.name} ${c.querySelector('.sm')!.textContent}`.toLowerCase()]));
const pressed = (attr: string) => document.querySelector<HTMLElement>(`[data-${attr}][aria-pressed=true]`)!.dataset[attr]!;

const SORT: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
  downloads: (a, b) => +b.dataset.downloads! - +a.dataset.downloads!,
  updated: (a, b) => b.dataset.updated!.localeCompare(a.dataset.updated!),
  name: (a, b) => a.dataset.name!.localeCompare(b.dataset.name!)
};

function filter() {
  const words = search.value.trim().toLowerCase();
  const [type, minecraft, loader] = selects.map((s) => s.value);
  const state = pressed('state');
  for (const c of cards) {
    const d = c.dataset;
    c.hidden = !((!type || d.type === type) && (!minecraft || d.minecraft!.split(' ').includes(minecraft)) &&
      (!loader || d.loader === loader) && (!state || d.s === state) && text.get(c)!.includes(words));
  }
  const empty = cards.every((c) => c.hidden);
  grid.hidden = empty;
  $('none').hidden = !empty;
}

function press(button: HTMLElement) {
  for (const b of button.parentElement!.children) b.setAttribute('aria-pressed', String(b === button));
}

let shown = '';
const cardOf = (id: string) => cards.find((c) => c.dataset.id === id);
const shots = () => [...details.querySelectorAll<HTMLElement>('.gal button')];
const current = () => shots().findIndex((s) => s.getAttribute('aria-current'));

function show(id: string) {
  const template = id && document.querySelector<HTMLTemplateElement>(`template[data-details="${CSS.escape(id)}"]`);
  shown = template ? id : '';
  details.replaceChildren(...(template ? [template.content.cloneNode(true)] : []));
  details.hidden = !template;
  details.scrollTop = 0;
  $('browser').classList.toggle('open', !!template);
  for (const c of cards) c.setAttribute('aria-pressed', String(c.dataset.id === shown));
}

function choose(id: string) {
  // The grid gets narrower next to the panel, and the browser would scroll to make up for it
  const y = scrollY;
  history.replaceState(null, '', id ? `#${id}` : location.pathname);
  show(id);
  scrollTo({ top: y, behavior: 'instant' });
}

function picture(i: number) {
  const list = shots();
  const next = list[(i + list.length) % list.length];
  for (const s of list) s.toggleAttribute('aria-current', false);
  next.setAttribute('aria-current', 'true');
  const img = details.querySelector<HTMLImageElement>('.shot img')!;
  img.src = next.dataset.panel!;
  img.classList.toggle('w', next.dataset.wide !== undefined);
}

function view() {
  const list = shots();
  const name = cardOf(shown)!.dataset.name!;
  const img = viewer.querySelector('img')!;
  img.src = list[current()].dataset.full!;
  img.alt = name;
  viewer.querySelector('p')!.textContent = `${name}, ${current() + 1} of ${list.length}`;
  for (const b of viewer.querySelectorAll<HTMLElement>('[data-step]')) b.hidden = list.length < 2;
}

search.addEventListener('input', filter);
for (const s of selects) s.addEventListener('change', filter);

document.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('button');
  if (!button) return;
  const d = button.dataset;
  if (button.matches('.mod')) choose(d.id === shown ? '' : d.id!);
  else if (d.state !== undefined) { press(button); filter(); }
  else if (d.sort) { press(button); grid.append(...cards.sort(SORT[d.sort])); }
  else if (d.close !== undefined) { const last = shown; choose(''); cardOf(last)?.focus({ preventScroll: true }); }
  else if (d.panel) picture(shots().indexOf(button));
  else if (d.view !== undefined) { view(); viewer.showModal(); }
  else if (d.step) { picture(current() + Number(d.step)); view(); }
  else if (d.done !== undefined) viewer.close();
});
viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });

function fromLink() {
  const id = decodeURIComponent(location.hash.slice(1));
  show(id);
  if (!shown) return;
  const card = cardOf(id)!;
  (card.hidden ? $('browser') : card).scrollIntoView({ block: 'center' });
}
addEventListener('hashchange', fromLink);
// Firefox keeps old filter values across a reload
filter();
if (location.hash) fromLink();

export {};
