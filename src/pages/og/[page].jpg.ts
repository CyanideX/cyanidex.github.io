import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { APIRoute } from 'astro';
import satori, { type SatoriOptions } from 'satori';
import sharp from 'sharp';
import { CATEGORIES, counts, date, game, helpSections, loadouts, scripted, stats, type PageKey } from '../../lib/data';
import { COLORS, STATES, type State } from '../../lib/status';

const W = 1200;
const H = 630;
const { yellow: YELLOW, ink: INK } = COLORS;

// satori reads woff but not woff2, hence the static Montserrat next to the variable one the site uses
const file = (p: string) => readFileSync(path.join(process.cwd(), p));
const fonts: SatoriOptions['fonts'] = [
  { name: 'Montserrat', weight: 600, data: file('node_modules/@fontsource/montserrat/files/montserrat-latin-600-normal.woff') },
  { name: 'Montserrat', weight: 800, data: file('node_modules/@fontsource/montserrat/files/montserrat-latin-800-normal.woff') },
  { name: 'Rajdhani', weight: 700, data: file('node_modules/@fontsource/rajdhani/files/rajdhani-latin-700-normal.woff') }
];
const hero = await sharp(file('src/assets/hero-street.jpg')).resize(W, H, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();
const heroUri = `data:image/jpeg;base64,${hero.toString('base64')}`;

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (Node | string | false)[]): Node =>
  ({ type, props: { style: { display: 'flex', ...style }, children: children.filter((c) => c !== false) } });

interface Stat { n: string | number; label: string; color?: string }
interface Card { kicker: string; title: string; plate?: string; sub: string; stats: Stat[]; meter?: boolean }

const stat = (s: State): Stat => ({ n: counts[s], label: STATES[s].tag, color: STATES[s].color });
const tally = (['updated', 'progress', 'unknown', 'needs'] as State[]).map(stat);
const loadoutMods = new Set(loadouts.flatMap((l) => l.mods.map((m) => m.mod.id))).size;
const loadoutExt = new Set(loadouts.flatMap((l) => l.ext)).size;

const CARDS: Record<PageKey, Card> = {
  home: {
    kicker: 'MODS BY CYANIDEX',
    title: 'CYBERPUNK 2077',
    sub: 'Versions, patch status, requirements and setups',
    stats: [{ n: stats.count, label: 'MODS' }, { n: stats.downloads, label: 'DOWNLOADS' }, { n: stats.endorsements, label: 'ENDORSEMENTS' }, { n: `${counts.updated}/${scripted}`, label: `READY FOR ${game.version}` }]
  },
  patch: {
    kicker: `CYBERPUNK 2077 // OUT ${date(game.built).toUpperCase()}`,
    title: 'PATCH',
    plate: game.version,
    sub: game.unchecked ? 'Not checked yet' : `${counts.updated} of ${scripted} script mods updated`,
    stats: tally,
    meter: true
  },
  mods: {
    kicker: 'EVERY CYANIDEX MOD',
    title: 'MODS',
    sub: 'Versions, patch status and what each one needs',
    stats: [{ n: stats.count, label: 'MODS' }, { n: CATEGORIES.length, label: 'CATEGORIES' }, { n: stats.downloads, label: 'DOWNLOADS' }, { n: stats.endorsements, label: 'ENDORSEMENTS' }]
  },
  loadouts: {
    kicker: 'READY-MADE SETUPS',
    title: 'LOADOUTS',
    sub: loadouts.map((l) => l.title).join(', '),
    stats: [{ n: loadouts.length, label: 'LOADOUTS' }, { n: loadoutMods, label: 'MODS' }, { n: loadoutExt, label: 'FRAMEWORKS' }]
  },
  stack: {
    kicker: 'PICK WHAT YOU RUN',
    title: 'MY STACK',
    sub: 'Conflicts, install order and patch status for your mods',
    stats: [{ n: stats.count, label: 'MODS TO PICK' }, stat('needs'), { n: game.version, label: 'CURRENT PATCH' }]
  },
  help: {
    kicker: 'ANSWERS AND A LOG READER',
    title: 'HELP',
    sub: 'The questions people ask most, and which mod broke',
    stats: [{ n: helpSections.length, label: 'TOPICS' }, { n: helpSections.reduce((n, s) => n + s.qs.length, 0), label: 'ANSWERS' }, { n: game.version, label: 'CURRENT PATCH' }]
  }
};

const statBox = (s: Stat) =>
  h('div', { flexDirection: 'column', flex: 1, padding: '12px 18px', background: 'rgba(10,6,18,0.72)', borderLeft: `6px solid ${s.color ?? YELLOW}` },
    h('div', { fontFamily: 'Rajdhani', fontSize: 60, lineHeight: 1, color: s.color ?? '#fff' }, String(s.n)),
    h('div', { fontFamily: 'Rajdhani', fontSize: 22, color: '#d8d8d8', marginTop: 4 }, s.label));

const meter = () =>
  h('div', { height: 14, marginBottom: 14 },
    ...tally.filter((s) => Number(s.n) > 0).map((s) => h('div', { flexGrow: Number(s.n), background: s.color })));

function card(c: Card): Node {
  return h('div', { width: W, height: H, position: 'relative', background: INK, color: '#fff', fontFamily: 'Montserrat' },
    { type: 'img', props: { src: heroUri, width: W, height: H, style: { position: 'absolute', top: 0, left: 0 } } },
    h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, backgroundImage: 'linear-gradient(90deg, rgba(10,6,18,0.94) 0%, rgba(10,6,18,0.6) 55%, rgba(10,6,18,0.1) 100%)' }),
    h('div', { position: 'absolute', top: 0, left: 0, right: 0, bottom: 26, flexDirection: 'column', padding: '48px 64px 36px' },
      h('div', { alignItems: 'center', justifyContent: 'space-between' },
        h('div', { alignItems: 'center', fontWeight: 800, fontSize: 34, letterSpacing: 1 }, h('div', { width: 14, height: 34, background: YELLOW, marginRight: 14 }), 'CYANIDEX'),
        h('div', { fontFamily: 'Rajdhani', fontSize: 26, background: YELLOW, color: INK, padding: '4px 14px' }, c.kicker)),
      h('div', { alignItems: 'center', marginTop: 'auto' },
        h('div', { fontFamily: 'Rajdhani', fontSize: 120, lineHeight: 1 }, c.title),
        !!c.plate && h('div', { fontFamily: 'Rajdhani', fontSize: 100, lineHeight: 1, background: YELLOW, color: INK, padding: '6px 20px 0', marginLeft: 24 }, c.plate)),
      h('div', { fontWeight: 600, fontSize: 30, color: '#ececec', marginTop: 6, marginBottom: 26 }, c.sub),
      !!c.meter && meter(),
      h('div', { gap: 14 }, ...c.stats.map(statBox))),
    h('div', { position: 'absolute', left: 0, bottom: 0, width: W, height: 26, backgroundImage: `repeating-linear-gradient(-45deg, ${YELLOW} 0 13px, ${INK} 13px 26px)` }));
}

export function getStaticPaths() {
  return Object.keys(CARDS).map((page) => ({ params: { page } }));
}

export const GET: APIRoute = async ({ params }) => {
  const svg = await satori(card(CARDS[params.page as PageKey]) as never, { width: W, height: H, fonts });
  const jpg = await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
  return new Response(new Uint8Array(jpg), { headers: { 'Content-Type': 'image/jpeg' } });
};
