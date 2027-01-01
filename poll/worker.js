// Keeps the poll's votes, since GitHub Pages can't. Runs on Cloudflare's free plan, npm run poll:deploy sends it up.
// It doesn't know the questions, so a new poll only needs a new id in data/poll.json
import { DurableObject } from 'cloudflare:workers';

// Households and dorms share an IP. Past this many it's one person switching browsers
const PER_NETWORK = 5;
const POLL = /^[a-z0-9-]{1,40}$/;
const BROWSER = /^[0-9a-f-]{36}$/;
const VERSION = /^(\d\.\d{1,3}|older)$/;
const TARGET = /^\d\.\d{1,3}$/;

function parse(text) {
  if (text.length > 2000) return null;
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  const ok = v && POLL.test(v.poll) && BROWSER.test(v.browser) && VERSION.test(v.version)
    && Array.isArray(v.mods) && v.mods.length <= 60 && v.mods.every((m) => Number.isInteger(m) && m > 0)
    && (v.mods.length ? TARGET.test(v.target) : v.target === '');
  return ok ? { ...v, mods: [...new Set(v.mods)] } : null;
}

// Home IPv6 changes address all the time, only the first half stays put
function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map((s) => s.split(':').filter(Boolean));
  const full = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return full.slice(0, 4).join(':');
}

export class Votes extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS votes (
        poll TEXT, browser TEXT, network TEXT, device TEXT, version TEXT, target TEXT, mods TEXT,
        PRIMARY KEY (poll, browser)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS by_network ON votes (poll, network);
      CREATE TABLE IF NOT EXISTS salt (value TEXT);
    `);
    this.salt = this.sql.exec('SELECT value FROM salt').toArray()[0]?.value;
    if (!this.salt) {
      this.salt = crypto.randomUUID();
      this.sql.exec('INSERT INTO salt VALUES (?)', this.salt);
    }
  }

  async scramble(...parts) {
    const bytes = new TextEncoder().encode([this.salt, ...parts].join('|'));
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
  }

  /** False when this connection already voted */
  async vote({ poll, browser, version, target, mods }, ip, agent) {
    const net = network(ip);
    // The poll's in the hash too, so nobody can be followed from one poll to the next
    const [here, device] = await Promise.all([this.scramble(poll, net), this.scramble(poll, net, agent)]);
    // No awaits from here on, or two votes at once could both get past the check
    const answers = [version, target, JSON.stringify(mods)];
    const mine = this.sql.exec('SELECT 1 FROM votes WHERE poll = ? AND browser = ?', poll, browser).toArray().length > 0;
    if (mine) {
      this.sql.exec('UPDATE votes SET version = ?, target = ?, mods = ? WHERE poll = ? AND browser = ?', ...answers, poll, browser);
    } else {
      // Same IP and same browser version is someone in a private window
      const others = this.sql.exec('SELECT device FROM votes WHERE poll = ? AND network = ?', poll, here).toArray();
      if (others.length >= PER_NETWORK || others.some((o) => o.device === device)) return false;
      this.sql.exec('INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?)', poll, browser, here, device, ...answers);
    }
    this.last = null;
    return true;
  }

  tally(poll) {
    // Counting reads every vote, and the free plan caps reads per day
    if (this.last?.poll === poll) return this.last.counts;
    const counts = { total: 0, versions: {}, backports: {} };
    for (const { version, n } of this.sql.exec('SELECT version, COUNT(*) AS n FROM votes WHERE poll = ? GROUP BY version', poll)) {
      counts.versions[version] = n;
      counts.total += n;
    }
    // json_each has its own id column, the spot in the list, so GROUP BY id counts the wrong thing
    const wanted = this.sql.exec('SELECT target, m.value AS mod_id, COUNT(*) AS n FROM votes, json_each(votes.mods) AS m WHERE poll = ? GROUP BY target, mod_id', poll);
    for (const { target, mod_id, n } of wanted) (counts.backports[target] ??= {})[mod_id] = n;
    this.last = { poll, counts };
    return counts;
  }
}

export default {
  async fetch(req, env) {
    const send = (status, body) => Response.json(body, { status, headers: { 'access-control-allow-origin': env.SITE, 'cache-control': 'no-store' } });
    const votes = env.VOTES.get(env.VOTES.idFromName('votes'));

    if (req.method === 'GET') {
      const poll = new URL(req.url).searchParams.get('poll') ?? '';
      return POLL.test(poll) ? send(200, await votes.tally(poll)) : send(400, { error: 'No such poll' });
    }
    if (req.method !== 'POST') return send(405, { error: 'GET or POST only' });
    if (req.headers.get('origin') !== env.SITE) return send(403, { error: 'Votes only come from the site' });
    const vote = parse(await req.text());
    if (!vote) return send(400, { error: 'Bad vote' });
    const counted = await votes.vote(vote, req.headers.get('cf-connecting-ip') ?? '', req.headers.get('user-agent') ?? '');
    return counted ? send(200, await votes.tally(vote.poll)) : send(409, { error: 'Already voted' });
  }
};
