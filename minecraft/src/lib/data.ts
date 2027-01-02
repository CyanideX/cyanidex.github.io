import type { ImageMetadata } from 'astro';
import { getImage } from 'astro:assets';
import rawMods from '../../data/mods.json';
import site from '../../data/site.json';

export { site };

interface Entry {
  id: string;
  name: string;
  place: 'showcase' | 'listed' | 'upcoming' | 'off';
  type: string;
  loader: string;
  minecraft: string[];
  line: string;
  needs?: string;
  version?: string;
  released?: string;
  updated?: string;
  curseforge?: string;
  modrinth?: string;
}
interface Stats { downloads: number; updated: string; version?: string }

export type State = 'new' | 'updated' | 'soon' | '';
export const LABEL: Record<Exclude<State, ''>, string> = { new: 'NEW', updated: 'UPDATED', soon: 'UPCOMING' };

export interface Mod extends Entry {
  pack: boolean;
  state: State;
  downloads: number;
  art: ImageMetadata;
  shots: ImageMetadata[];
}

const art = import.meta.glob<{ default: ImageMetadata }>('../assets/art/*.webp', { eager: true });
const shots = import.meta.glob<{ default: ImageMetadata }>('../assets/shots/*/*.jpg', { eager: true });
// A glob, so the site still builds before the first fetch
const fetched = Object.values(import.meta.glob<{ default: Record<string, Stats> }>('../data/gen/stats.json', { eager: true }))[0]?.default ?? {};

const NEW_DAYS = 30;
const UPDATED_DAYS = 14;
const age = (iso?: string) => (iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity);

function toMod(e: Entry): Mod {
  const picture = art[`../assets/art/${e.id}.webp`];
  if (!picture) throw new Error(`data/mods.json: ${e.id} has no src/assets/art/${e.id}.webp`);
  const stats = fetched[e.id];
  const updated = stats?.updated ?? e.updated;
  const live = e.place !== 'upcoming';
  return {
    ...e,
    version: stats?.version ?? e.version,
    updated,
    pack: e.type === 'Packs',
    state: !live ? 'soon' : age(e.released) < NEW_DAYS ? 'new' : age(updated) < UPDATED_DAYS ? 'updated' : '',
    downloads: stats?.downloads ?? 0,
    art: picture.default,
    shots: Object.keys(shots)
      .filter((p) => p.startsWith(`../assets/shots/${e.id}/`))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map((p) => shots[p].default)
  };
}

export const all = (rawMods as Entry[]).filter((e) => e.place !== 'off').map(toMod);
export const live = all.filter((m) => m.state !== 'soon');
export const upcoming = all.filter((m) => m.state === 'soon');
export const showcase = all.filter((m) => m.place === 'showcase');
export const mods = live.filter((m) => !m.pack);
export const packs = live.filter((m) => m.pack);

const byUpdate = (a: Mod, b: Mod) => (b.updated ?? '').localeCompare(a.updated ?? '');
const recent = live.filter((m) => m.state).sort(byUpdate);
// Showcased ones only fill the gaps, they're already further up the page
export const fresh = [...recent.filter((m) => m.place !== 'showcase'), ...recent.filter((m) => m.place === 'showcase')].slice(0, 3);

export const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const downloads = live.reduce((n, m) => n + m.downloads, 0);
export const tally = [
  mods.length && plural(mods.length, 'mod'),
  packs.length && plural(packs.length, 'pack'),
  upcoming.length && `${upcoming.length} upcoming`,
  downloads && `${compact(downloads)} downloads`
].filter(Boolean).join(' // ').toUpperCase();

export const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(age(iso) > 300 && { year: 'numeric' }) });

const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');
export const href = (p = '') => BASE + p;

export const PAGES = [
  { key: 'mods', label: 'Mods' },
  { key: 'packs', label: 'Packs' },
  { key: 'upcoming', label: 'Upcoming' }
].filter((p) => p.key === 'mods' || (p.key === 'packs' ? packs : upcoming).length) as { key: 'mods' | 'packs' | 'upcoming'; label: string }[];
export type PageKey = 'mods' | 'packs' | 'upcoming';

export const pageOf = (m: Mod): PageKey => (m.state === 'soon' ? 'upcoming' : m.pack ? 'packs' : 'mods');

export async function pictures(m: Mod) {
  const list = [m.art, ...m.shots];
  const size = async (src: ImageMetadata, width: number) => (await getImage({ src, width: Math.min(width, src.width), format: 'webp', quality: 82 })).src;
  return Promise.all(list.map(async (src) => ({
    small: await size(src, 184),
    panel: await size(src, 860),
    full: await size(src, 1920),
    wide: src.width / src.height > 2.5
  })));
}
