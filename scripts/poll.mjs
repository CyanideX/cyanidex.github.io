// Puts the poll's vote counter on Cloudflare and saves its address in data/poll.json. Safe to run again, votes stay
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'data', 'poll.json');
const temp = mkdtempSync(path.join(tmpdir(), 'cx-poll-'));
const report = path.join(temp, 'deploy.ndjson');

function stop(text) {
  console.error(`\n${text}`);
  process.exit(1);
}

let failed, address;
try {
  // Needs the real terminal. The first run asks questions and opens the browser to sign in
  const { status } = spawnSync('npx --yes wrangler@4 deploy --config poll/wrangler.jsonc', { cwd: root, shell: true, stdio: 'inherit', env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: report } });
  failed = status !== 0;
  const lines = failed ? [] : readFileSync(report, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  address = lines.find((l) => l.type === 'deploy')?.targets?.find((t) => /^https?:/.test(t));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
if (failed) stop('Cloudflare didn\u2019t take it, the reason is above. Fix that and run this again, nothing was saved.');
if (!address) stop('It\u2019s up, but Cloudflare didn\u2019t say where. Copy the workers.dev address from above into "api" in data/poll.json.');

const text = readFileSync(file, 'utf8');
writeFileSync(file, text.replace(/"api": "[^"]*"/, () => `"api": ${JSON.stringify(address)}`));
console.log(`\nSaved ${address} in data/poll.json. Checking that it answers...`);

// A brand new address takes a minute or so to start working
const { id } = JSON.parse(text);
let tally = null;
for (const until = Date.now() + 90_000; !tally && Date.now() < until;) {
  tally = await fetch(`${address}?poll=${id}`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!tally) await new Promise((r) => setTimeout(r, 3000));
}
console.log(tally
  ? `It works, ${tally.total} ${tally.total === 1 ? 'vote' : 'votes'} so far. Commit data/poll.json and publish, and the poll is live.`
  : `No answer yet. New addresses can take a few minutes, so open ${address}?poll=${id} in a bit. Once it shows a total, commit data/poll.json and publish.`);
