const FLAKES = 190;
const POWDER = 260;
/** Snow height is kept per this many pixels */
const COL = 3;
/** Room under the edge for the overhang and its shadow */
const LIP = 9;
const BRUSH = 26;

// Deepest snow each thing can hold. Tight lists stay low so it doesn't bury the row above
const LEDGES: [selector: string, depth: number][] = [
  ['.card.cut', 14],
  ['.hero__banner, .band__banner', 13],
  ['h1, .plate', 9],
  ['.hero__stripe, .band__stripe', 9],
  ['.hero__readout, .msg, .group, .guide, .verdict, .stuck, .out__empty', 9],
  ['.btn, .scanbtn, .search, .seg', 6],
  ['.step, .clash, .qs, .fw__list a', 5],
  ['.foot', 24]
];
const ANY = LEDGES.map(([s]) => s).join();
// Sticky, so its snow would stay behind when the page scrolls
const SKIP = '.detail';

// Contact shadow, drawn wide then tight. Only the Blackwall titles are white enough to lose the snow without it
const SHADE = [3.6, 2.4, 1.2];
const WHITE = '.band--wall *, .hero--wall *';

const mouse = matchMedia('(hover: hover) and (pointer: fine)');
const still = matchMedia('(prefers-reduced-motion: reduce)');

// 1 drops half the flakes, 2 all the motion. Kept for the tab, or a slow PC would stutter again on every page
const SLOW = 'cx-snow-slow';
let slow = 0;
try { slow = Number(sessionStorage.getItem(SLOW)); } catch {}

interface Box { x: number; y: number; w: number; h: number }

interface Form {
  /** How much of the depth to use, u along the edge (0 to 1) and x pixels in */
  deep: (u: number, x: number) => number;
  drip: (x: number) => number;
}

interface Ledge extends Box {
  el: Element;
  form: Form;
  depth: number;
  /** The lowest its surface dips below y */
  low: number;
  shaded: boolean;
  /** Drops everything on hover instead of only what the mouse brushes */
  sheds: boolean;
  cols: number;
  /** Per column: how far the surface sits below y, how much snow fits, how much is there */
  dip: Float32Array;
  room: Float32Array;
  pile: Float32Array;
  lip: Float32Array;
  canvas: HTMLCanvasElement;
  pen: CanvasRenderingContext2D;
  dirty: boolean;
  /** How far the slide has spread from where the mouse came in, -1 when nothing's sliding */
  slide: number;
  from: number;
}

interface Ground {
  ledges: Map<Element, Ledge>;
  /** Tops every drift up, for when nothing's going to fall on them */
  settle: () => void;
  stop: () => void;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wave = (length: number) => {
  const phase = Math.random() * 7;
  return (x: number) => Math.sin((x / length) * 6.283 + phase);
};

let kind = Math.floor(Math.random() * 5);

/** Which way a drift leans. The kinds take turns, so neighbours never share one */
function lean(): (u: number) => number {
  kind = (kind + 2) % 5;
  const p = rand(0.25, 0.75), wide = rand(0.16, 0.3), gap = rand(0.04, 0.08), k = rand(0.7, 1.6);
  const mound = (u: number, at: number, w: number) => Math.exp(-(((u - at) / w) ** 2));
  if (kind === 0) return (u) => 1 - 0.85 * u ** k;
  if (kind === 1) return (u) => 1 - 0.85 * (1 - u) ** k;
  if (kind === 2) return (u) => 0.25 + 0.75 * mound(u, p, wide);
  if (kind === 3) return (u) => 0.15 + 0.85 * mound(u, p / 2, wide * 0.7) + 0.6 * mound(u, (1 + p) / 2, wide * 0.6);
  return (u) => 0.85 - mound(u, p, gap);
}

function form(title: boolean): Form {
  const shape = title ? () => 0.9 : lean();
  const long = wave(rand(90, 180)), mid = wave(rand(34, 62)), fine = wave(rand(11, 19)), drip = wave(rand(22, 55)), drop = wave(rand(9, 14));
  return {
    deep: (u, x) => shape(u) * (0.78 + 0.2 * long(x) + 0.13 * mid(x) + 0.05 * fine(x)),
    drip: (x) => Math.max(0.6, 1.8 + 1.7 * drip(x) + 0.9 * drop(x))
  };
}

function shape(l: Ledge) {
  for (let i = 0; i < l.cols; i++) {
    const x = i * COL;
    const slope = Math.abs(l.dip[Math.min(i + 1, l.cols - 1)] - l.dip[Math.max(i - 1, 0)]) / (2 * COL);
    const grip = Number.isFinite(slope) ? Math.max(0, 1 - slope * 0.85) : 0;
    const ends = Math.min(1, (i + 1) / 4, (l.cols - i) / 4);
    l.room[i] = Math.min(l.depth, Math.max(0, l.depth * l.form.deep(i / l.cols, x))) * grip * ends;
    l.lip[i] = l.form.drip(x) * Math.min(1, l.depth / 9);
  }
}

/** Offsets ignore transforms, so a card that's mid tilt or still sliding in measures right */
function place(el: Element): Box {
  if (!(el instanceof HTMLElement)) {
    const r = el.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  }
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
    x += e.offsetLeft;
    y += e.offsetTop;
    if (e !== el) { x += e.clientLeft; y += e.clientTop; }
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** Draws a title and reads back where each letter's top edge is, so snow follows the letters */
function letters(el: HTMLElement, w: number, h: number): Float32Array {
  const dip = new Float32Array(Math.ceil(w / COL)).fill(NaN);
  const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!text || !pen) return dip;
  const style = getComputedStyle(el);
  pen.canvas.width = Math.ceil(w);
  pen.canvas.height = Math.ceil(h);
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  if ('letterSpacing' in pen) pen.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
  const word = style.textTransform === 'uppercase' ? text.textContent!.trim().toUpperCase() : text.textContent!.trim();
  const m = pen.measureText(word);
  pen.fillText(word, 0, (h - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent);
  const { data, width, height } = pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height);
  for (let i = 0; i < dip.length; i++) {
    const x = Math.min(width - 1, i * COL + 1);
    for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 3] > 128) { dip[i] = y; break; }
  }
  return dip;
}

function surface(el: Element, w: number, h: number): Float32Array {
  if (el instanceof HTMLHeadingElement) return letters(el, w, h);
  const cut = el.matches('.cut') ? parseFloat(getComputedStyle(el).getPropertyValue('--cut')) || 20 : el.matches('.plate') ? h * 0.17 : 0;
  return Float32Array.from({ length: Math.ceil(w / COL) }, (_, i) => Math.max(0, i * COL - (w - cut)));
}

function build(el: Element, box: Box, dip: Float32Array, full: number): Ledge {
  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  const none = new Float32Array();
  const l: Ledge = {
    el, ...box, dip, canvas, pen: canvas.getContext('2d')!,
    form: form(el instanceof HTMLHeadingElement),
    shaded: el.matches(WHITE), sheds: el.matches('.card'),
    depth: 0, low: 0, cols: 0, room: none, pile: none, lip: none,
    dirty: true, slide: -1, from: 0
  };
  resize(l, box, dip, full);
  return l;
}

/** Keeps the drift's shape and whatever snow it had. Columns that had no room start at full */
function resize(l: Ledge, box: Box, dip: Float32Array, full: number) {
  const { cols: had, room, pile } = l;
  const cols = dip.length;
  const depth = LEDGES.find(([s]) => l.el.matches(s))![1];
  Object.assign(l, box, {
    dip, cols, low: 0,
    depth: l.el instanceof HTMLHeadingElement ? Math.min(depth, box.h * 0.1) : depth,
    room: new Float32Array(cols), pile: new Float32Array(cols), lip: new Float32Array(cols)
  });
  shape(l);
  for (let i = 0; i < cols; i++) {
    const j = Math.floor((i * had) / cols);
    l.pile[i] = l.room[i] * (room[j] ? pile[j] / room[j] : full);
    if (l.room[i] > 0) l.low = Math.max(l.low, dip[i]);
  }
  const scale = Math.min(2, devicePixelRatio);
  const height = Math.ceil(l.depth + l.low + LIP + 2);
  l.canvas.width = Math.ceil(box.w * scale);
  l.canvas.height = height * scale;
  l.canvas.style.width = `${box.w}px`;
  l.canvas.style.height = `${height}px`;
  l.pen.setTransform(scale, 0, 0, scale, 0, 0);
}

function paint(l: Ledge) {
  const { pen, pile, dip, lip, cols } = l;
  const base = l.depth + 1;
  for (let i = 1; i < cols; i++) {
    const step = pile[i] - pile[i - 1];
    if (Math.abs(step) > 1.4 && l.room[i] && l.room[i - 1]) { pile[i] -= step / 4; pile[i - 1] += step / 4; }
  }
  pen.clearRect(0, 0, l.canvas.width, l.canvas.height);
  pen.strokeStyle = 'rgba(96, 122, 160, 0.6)';
  pen.lineWidth = 0.8;
  const under = (i: number) => base + dip[i] + lip[i] * Math.min(1, pile[i] / 3);
  for (let a = 0; a < cols; a++) {
    if (!(pile[a] > 0.3)) continue;
    let b = a;
    while (b + 1 < cols && pile[b + 1] > 0.3) b++;
    if (l.shaded) for (const reach of SHADE) {
      pen.fillStyle = 'rgba(16, 20, 44, 0.08)';
      pen.beginPath();
      for (let i = a; i <= b; i++) pen.lineTo(i * COL + COL / 2, base + dip[i]);
      for (let i = b; i >= a; i--) pen.lineTo(i * COL + COL / 2, under(i) + reach * Math.min(1, pile[i] / 4));
      pen.fill();
    }
    pen.fillStyle = '#f2f7ff';
    pen.beginPath();
    for (let i = a; i <= b; i++) pen.lineTo(i * COL + COL / 2, base + dip[i] - pile[i]);
    for (let i = b; i >= a; i--) pen.lineTo(i * COL + COL / 2, under(i));
    pen.closePath();
    pen.fill();
    pen.stroke();
    a = b;
  }
  l.dirty = false;
}

function dot(radius: number, alpha: number) {
  const size = Math.ceil(radius * 2 + 3);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const pen = canvas.getContext('2d')!;
  // The rim only shows on yellow, where plain white disappears
  const fade = pen.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  fade.addColorStop(0.38, 'rgba(255, 255, 255, 0.75)');
  fade.addColorStop(0.68, 'rgba(92, 112, 145, 0.26)');
  fade.addColorStop(1, 'rgba(92, 112, 145, 0)');
  pen.globalAlpha = alpha;
  pen.fillStyle = fade;
  pen.fillRect(0, 0, size, size);
  return canvas;
}

/** The snow lying on things. Follows the page as it moves around, and does nothing in between */
function drifts(full: number): Ground {
  const ledges = new Map<Element, Ledge>();
  const layer = document.createElement('div');
  // In the page, so drifts scroll with what they're on. Inside a card its clip-path would cut them off
  // Offsets round up, so a drift can end a pixel past the page. The clip keeps that from adding a scroll bar
  layer.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; overflow-x: clip; z-index: 20; pointer-events: none';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  if (!still.matches) layer.animate({ opacity: [0, 1] }, 900);

  function measure() {
    // Every read comes before the first write, or each drift costs its own layout
    const found = new Map<Element, { box: Box; dip: Float32Array | null }>();
    for (const el of document.querySelectorAll(ANY)) {
      if (el.closest(SKIP)) continue;
      const box = place(el);
      if (box.w < 40 || !box.h) continue;
      const l = ledges.get(el);
      found.set(el, { box, dip: l && Math.abs(l.w - box.w) < 1 ? null : surface(el, box.w, box.h) });
    }
    for (const [el, l] of ledges) if (!found.has(el)) { l.canvas.remove(); ledges.delete(el); }
    const fresh = document.createDocumentFragment();
    for (const [el, { box, dip }] of found) {
      let l = ledges.get(el);
      if (!l) {
        l = build(el, box, dip!, full);
        ledges.set(el, l);
        fresh.append(l.canvas);
      } else if (dip) resize(l, box, dip, full);
      else Object.assign(l, box);
      if (dip) paint(l);
      l.canvas.style.left = `${l.x}px`;
      l.canvas.style.top = `${l.y - l.depth - 1}px`;
    }
    layer.append(fresh);
  }

  let frame = 0;
  const remeasure = () => { frame ||= requestAnimationFrame(() => { frame = 0; measure(); }); };
  const sizes = new ResizeObserver(remeasure);
  sizes.observe(document.body);
  // Sorting the grid or opening an answer can move things without the page changing size
  const moves = new MutationObserver(remeasure);
  moves.observe(document.getElementById('main')!, { subtree: true, childList: true, attributeFilter: ['hidden', 'data-view', 'open'] });

  return {
    ledges,
    settle() {
      full = 1;
      for (const l of ledges.values()) { l.pile.set(l.room); paint(l); }
    },
    stop() {
      sizes.disconnect();
      moves.disconnect();
      cancelAnimationFrame(frame);
      layer.remove();
    }
  };
}

/** Falling flakes, and the powder the mouse knocks off the drifts. Returns what stops it */
function flurry({ ledges, settle }: Ground) {
  const quit = new AbortController();
  const { signal } = quit;
  const flakes = { x: new Float32Array(FLAKES), y: new Float32Array(FLAKES), sway: new Float32Array(FLAKES), vy: new Float32Array(FLAKES), size: new Uint8Array(FLAKES) };
  const powder = { x: new Float32Array(POWDER), y: new Float32Array(POWDER), vx: new Float32Array(POWDER), vy: new Float32Array(POWDER), size: new Uint8Array(POWDER), live: new Uint8Array(POWDER) };
  const dots = [dot(1.1, 0.6), dot(1.8, 0.8), dot(2.9, 0.9), dot(3.6, 1)];
  const near: Ledge[] = [];
  const air = document.createElement('canvas');
  const pen = air.getContext('2d')!;
  let W = 0, H = 0, sx = scrollX, sy = scrollY;
  let frame = 0, rest = 0, last = 0, beat = Infinity, probe = 0;
  let pace = 16, eased = performance.now();
  let spare = 0, turn = 0;
  let over: Ledge | null = null, px = 0, py = 0, push = 0, moved = false;

  function cover() {
    W = air.width = innerWidth;
    H = air.height = innerHeight;
    // Might be on another screen now
    beat = Infinity;
    probe = 12;
  }

  function drop(i: number, y: number) {
    const s = Math.random();
    flakes.size[i] = s < 0.5 ? 0 : s < 0.85 ? 1 : 2;
    flakes.x[i] = rand(-60, W + 20);
    flakes.y[i] = y;
    flakes.sway[i] = rand(0, 6.28);
    flakes.vy[i] = 30 + flakes.size[i] * 20 + rand(0, 20);
  }

  function shake(l: Ledge, c: number) {
    const deep = l.pile[c];
    if (!deep) return;
    l.pile[c] = 0;
    l.dirty = true;
    if (deep < 0.8 || (c & 1 && deep < 6)) return;
    const i = spare;
    spare = (spare + 1) % POWDER;
    powder.x[i] = l.x - sx + c * COL;
    powder.y[i] = l.y - sy + l.dip[c] - deep / 2;
    powder.vx[i] = push * rand(10, 75) + rand(-26, 26);
    powder.vy[i] = rand(-70, 10);
    powder.size[i] = deep > 5 ? 3 : 2;
    powder.live[i] = 1;
  }

  function brush(l: Ledge, dt: number) {
    const at = px + sx - l.x;
    if (l.sheds) {
      if (l.slide < 0) { l.slide = 0; l.from = at; }
      if (l.slide > l.w) return;
      l.slide += 1500 * dt;
      for (let c = 0; c < l.cols; c++) if (Math.abs(c * COL - l.from) < l.slide) shake(l, c);
    } else if (moved && (l.h < 90 || py + sy - l.y < 40)) {
      for (let c = Math.max(0, Math.floor((at - BRUSH) / COL)); c < Math.min(l.cols, (at + BRUSH) / COL); c++) shake(l, c);
    }
  }

  function leave() {
    if (over && over.slide >= 0) {
      over.slide = -1;
      over.form = form(false);
      shape(over);
    }
    over = null;
  }

  function lands(x: number, from: number, y: number, size: number): boolean {
    for (const l of near) {
      if (l === over && l.sheds) continue;
      const edge = l.y - sy;
      if (y < edge - l.depth || from > edge + l.low) continue;
      const c = Math.floor((x + sx - l.x) / COL);
      if (c < 0 || c >= l.cols || !l.room[c]) continue;
      const top = edge + l.dip[c] - l.pile[c];
      // Some drift past in front, or the top row would catch everything
      if (from >= top || y < top || Math.random() < 0.55) continue;
      // Bare spots fill in faster
      const add = (1.2 + size * 0.6) * (3.5 - (2.5 * l.pile[c]) / l.room[c]);
      for (let n = Math.max(0, c - 3); n <= Math.min(l.cols - 1, c + 3); n++) {
        if (l.pile[n] >= l.room[n]) continue;
        l.pile[n] = Math.min(l.room[n], l.pile[n] + add * (1 - Math.abs(n - c) * 0.25));
        l.dirty = true;
      }
      return true;
    }
    return false;
  }

  function keepUp(gap: number, now: number) {
    // Coming back from another tab
    if (gap > 250) return;
    pace += (gap - pace) * 0.02;
    if (pace < 26 || now - eased < 3000) return;
    pace = 16;
    eased = now;
    slow++;
    try { sessionStorage.setItem(SLOW, String(slow)); } catch {}
    if (slow > 1) { stop(); settle(); }
  }

  // Fast screens sit out whole frames to stay near 60 fps. Waiting in a timer, because even an empty frame costs half a millisecond
  function next(now: number) {
    const frames = probe ? 1 : Math.floor(16.9 / beat);
    if (frames < 2) frame = requestAnimationFrame(tick);
    else rest = window.setTimeout(() => { frame = requestAnimationFrame(tick); }, (frames - 0.5) * beat + now - performance.now());
  }

  function tick(now: number) {
    const gap = now - last;
    last = now;
    if (probe) { probe--; beat = Math.min(beat, gap); }
    next(now);
    keepUp(gap, now);
    if (signal.aborted) return;
    const dt = Math.min(0.05, gap / 1000), jump = scrollY - sy;
    sx = scrollX;
    sy += jump;
    near.length = 0;
    for (const l of ledges.values()) if (l.y - sy > -40 && l.y - sy < H + 40) near.push(l);
    if (over) brush(over, dt);
    moved = false;

    pen.clearRect(0, 0, W, H);
    for (let i = slow ? FLAKES >> 1 : 0; i < FLAKES; i++) {
      flakes.sway[i] += dt * 1.1;
      const x = flakes.x[i] += (Math.sin(flakes.sway[i]) * 16 + 10) * dt;
      // Half the scroll, so they read as closer than the page
      const from = jump ? (((flakes.y[i] - jump / 2) % H) + H) % H : flakes.y[i];
      const y = flakes.y[i] = from + flakes.vy[i] * dt;
      if (y > H + 8 || lands(x, from, y, flakes.size[i])) { drop(i, -6); continue; }
      const d = dots[flakes.size[i]];
      pen.drawImage(d, x - d.width / 2, y - d.height / 2);
    }
    for (let i = 0; i < POWDER; i++) {
      if (!powder.live[i]) continue;
      const vy = powder.vy[i] += 560 * dt;
      const x = powder.x[i] += powder.vx[i] * dt;
      const from = powder.y[i] - jump;
      const y = powder.y[i] = from + vy * dt;
      if (y > H + 8 || (vy > 0 && lands(x, from, y, powder.size[i]))) { powder.live[i] = 0; continue; }
      const d = dots[powder.size[i]];
      pen.drawImage(d, x - d.width / 2, y - d.height / 2);
    }

    // One drift a frame, the one being knocked off first
    if (over?.dirty) paint(over);
    else for (let k = 0; k < near.length; k++) {
      const l = near[(turn + k) % near.length];
      if (!l.dirty) continue;
      paint(l);
      turn = (turn + k + 1) % near.length;
      break;
    }
  }

  function stop() {
    quit.abort();
    clearTimeout(rest);
    cancelAnimationFrame(frame);
    air.remove();
  }

  air.style.cssText = 'position: fixed; inset: 0; z-index: 60; width: 100%; height: 100%; pointer-events: none';
  air.setAttribute('aria-hidden', 'true');
  document.body.append(air);
  air.animate({ opacity: [0, 1] }, 1600);
  cover();
  for (let i = 0; i < FLAKES; i++) drop(i, rand(0, H));
  addEventListener('resize', cover, { signal });
  document.addEventListener('pointermove', (e) => {
    const el = e.target instanceof Element ? e.target.closest(ANY) : null;
    const l = (el && ledges.get(el)) || null;
    if (l !== over) { leave(); over = l; }
    push = Math.max(-1, Math.min(1, (e.clientX - px) / 8));
    px = e.clientX;
    py = e.clientY;
    moved = true;
  }, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', leave, { signal });
  frame = requestAnimationFrame(tick);
  return stop;
}

function begin() {
  const moving = mouse.matches && !still.matches && slow < 2;
  const ground = drifts(moving ? 0.65 : 0.9);
  const calm = moving ? flurry(ground) : null;
  return () => { calm?.(); ground.stop(); };
}

/** Starts the snow and returns what stops it */
export function snow() {
  const quit = new AbortController();
  let stop = begin();
  for (const query of [mouse, still]) query.addEventListener('change', () => { stop(); stop = begin(); }, { signal: quit.signal });
  return () => { quit.abort(); stop(); };
}
